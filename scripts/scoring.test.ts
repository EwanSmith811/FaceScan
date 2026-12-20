import assert from "node:assert/strict";
import test from "node:test";
import { rankAgreement } from "./ranking";
import { POST } from "../app/api/analyze/route";
import { getTopPriorities } from "../lib/advice-library";
import { anchors } from "../lib/calibration-anchors.json";
import { calibrateScore } from "../lib/calibration";
import { InvalidAnalysis, scoreAllTraits } from "../lib/llm-scoring";
import {
  computeFrontMeasurements,
  measurementsToPromptText,
  sanitizeMeasurements,
} from "../lib/measurements";
import {
  computeComposite,
  rawComposite,
  RetakeRequired,
  TRAIT_KEYS,
  type Rating,
  type TraitKey,
} from "../lib/merge-results";

test("rank agreement skips panel ties and counts app ties separately", () => {
  const result = rankAgreement([1, 2, 2, 3], [6, 7, 8, 7]);
  assert.equal(result.total, 5);
  assert.equal(result.agreed, 3);
  assert.equal(result.tied, 1);
  assert.equal(result.reversed, 1);
  assert.equal(result.rho, 0.5);
  assert.equal(rankAgreement([1, 2], [7, 7]).rho, null);
});

function landmarks(width: number, height: number, degrees = 0, noseOffset = 0) {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  for (const [i, x, y] of [
    [33, -150, -10],
    [133, -50, 0],
    [362, 50, 0],
    [263, 150, -10],
    [1, noseOffset, 70],
    [234, -200, 70],
    [454, 200, 70],
    [129, -55, 80],
    [358, 55, 80],
  ]) {
    points[i] = {
      x: 0.5 + (x * cos - y * sin) / width,
      y: 0.5 + (x * sin + y * cos) / height,
    };
  }
  return points;
}

test("padding, aspect ratio and small rolls preserve tilt and width without changing overlay coordinates", () => {
  for (const [w, h] of [
    [800, 800],
    [800, 1600],
    [1600, 800],
  ]) {
    for (const roll of [-10, 0, 10]) {
      const points = landmarks(w, h, roll);
      const original = structuredClone(points);
      const m = computeFrontMeasurements(points, w, h);
      assert.equal(m?.canthalTiltDegrees, 5.7);
      assert.equal(m.noseWidthRatio, 0.55);
      assert.equal(m.rollDegrees, roll);
      assert.deepEqual(points, original);
    }
  }
});

test("suppress unreliable or degenerate geometry", () => {
  const good = landmarks(800, 800);
  assert.equal(computeFrontMeasurements(good, 0, 800), null);
  assert.equal(computeFrontMeasurements([], 800, 800), null);
  assert.equal(
    computeFrontMeasurements(landmarks(800, 800, 21), 800, 800),
    null,
  );
  assert.equal(
    computeFrontMeasurements(landmarks(800, 800, 0, 60), 800, 800),
    null,
  );
  good[33] = good[133];
  assert.equal(computeFrontMeasurements(good, 800, 800), null);
  good[33].x = NaN;
  assert.equal(computeFrontMeasurements(good, 800, 800), null);
});

test("only versioned, finite numeric hints enter the prompt", () => {
  const hints = computeFrontMeasurements(landmarks(800, 800), 800, 800);
  assert.ok(hints);
  for (const bad of [
    { version: 1 },
    { yawImbalance: 0.4 },
    { rollDegrees: 18 },
    { noseWidthRatio: "0.55" },
    { canthalTiltDegrees: null },
  ]) {
    assert.equal(sanitizeMeasurements({ ...hints, ...bad }), null);
  }
  const clean = sanitizeMeasurements({
    ...hints,
    items: [{ label: "client text" }],
  });
  assert.deepEqual(clean, hints);
  assert.doesNotMatch(measurementsToPromptText(clean), /client text/);
});

function ratings(score: number) {
  return Object.fromEntries(
    TRAIT_KEYS.map((k) => [k, { score, confidence: 1 }]),
  ) as Record<TraitKey, Rating>;
}

test("friendly scale has a middle band, two tails and no rank reversals", () => {
  assert.deepEqual(
    [1, 4.5, 5.5, 6, 6.5, 7.5, 10].map(calibrateScore),
    [4, 5.2, 6, 7, 8, 8.8, 10],
  );
  assert.ok(
    anchors.every(
      ([x, y], i) => !i || (x > anchors[i - 1][0] && y > anchors[i - 1][1]),
    ),
  );
  let previous = 0;
  for (let i = 10; i <= 100; i++) {
    const score = i / 10;
    const displayed = computeComposite(ratings(score), score);
    assert.equal(displayed, calibrateScore(score));
    assert.ok(displayed >= previous);
    previous = displayed;
  }
  assert.throws(() => calibrateScore(NaN));
});

test("blend raw scores once, reduce partial influence, exclude missing views", () => {
  const traits = ratings(6);
  assert.equal(computeComposite(traits, 8), calibrateScore(7.1));
  traits.jawline.score = 2;
  const full = rawComposite(traits, 8);
  assert.ok(Math.abs(full - (0.55 * 8 + 0.45 * (6 - 4 * 0.14))) < 1e-9);
  traits.jawline.confidence = 0.5;
  const partial = rawComposite(traits, 8);
  assert.ok(partial > full && partial < 7.1);
  traits.jawline.confidence = 0.1;
  assert.equal(computeComposite(traits, 8), calibrateScore(7.1));
  for (const key of TRAIT_KEYS.slice(0, 5)) traits[key].score = null;
  assert.throws(() => computeComposite(traits, 8), RetakeRequired);
});

function validReview() {
  const traits = Object.fromEntries(
    TRAIT_KEYS.map((key) => [
      key,
      {
        bucket: "average",
        score: 5.5,
        confidence: 1,
        evidence: "Visible in front view.",
        tipId: null,
      },
    ]),
  );
  return {
    traits,
    overallImpression: { bucket: "average", score: 5.5, evidence: "Balanced." },
    summary: "Test assessment.",
  };
}

function mockReviews(responses: unknown[]) {
  const requests: string[] = [];
  globalThis.fetch = async (_url, options) => {
    requests.push(String(options?.body));
    const value = responses.shift();
    const content = typeof value === "string" ? value : JSON.stringify(value);
    return Response.json({ choices: [{ message: { content } }] });
  };
  return requests;
}

const originalFetch = globalThis.fetch;
const originalEnv = process.env;
test.beforeEach(() => {
  process.env = {
    ...originalEnv,
    OPENAI_API_KEY: "offline-test",
    FACESCAN_GEOMETRY: "on",
    FACESCAN_OPENAI_MODEL: "",
  };
});
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env = originalEnv;
});

test("Luna sends both views in order and the older model override still works", async () => {
  const requests = mockReviews([validReview(), validReview()]);
  await scoreAllTraits("front", "side");
  const luna = JSON.parse(requests[0]);
  assert.equal(luna.model, "gpt-6-luna");
  assert.equal(luna.reasoning_effort, "none");
  assert.equal(luna.temperature, undefined);
  assert.equal(luna.max_completion_tokens, 2600);
  assert.equal(luna.max_tokens, undefined);
  assert.equal(luna.response_format.type, "json_object");
  assert.deepEqual(luna.messages[1].content.slice(1), [
    { type: "image_url", image_url: { url: "data:image/jpeg;base64,front" } },
    { type: "image_url", image_url: { url: "data:image/jpeg;base64,side" } },
  ]);

  process.env.FACESCAN_OPENAI_MODEL = "gpt-4.1";
  await scoreAllTraits("front", "side");
  const legacy = JSON.parse(requests[1]);
  assert.equal(legacy.model, "gpt-4.1");
  assert.equal(legacy.temperature, 0);
  assert.equal(legacy.reasoning_effort, undefined);
});

test("malformed, missing, null, contradictory and mistyped ratings retry once, then fail", async () => {
  const review = validReview();
  const badHair = (fields: object) => ({
    ...review,
    traits: { ...review.traits, hair: { ...review.traits.hair, ...fields } },
  });
  for (const bad of [
    {},
    badHair({ score: null }),
    badHair({ score: "5.5" }),
    badHair({ bucket: "strong" }),
    badHair({ confidence: -1 }),
    badHair({ evidence: " " }),
    badHair({ bucket: "unknown" }),
  ]) {
    const requests = mockReviews([bad, bad]);
    await assert.rejects(scoreAllTraits("front", "side"), InvalidAnalysis);
    assert.equal(requests.length, 2);
  }
  const requests = mockReviews(["{", review]);
  assert.equal((await scoreAllTraits("front", "side")).composite, 6);
  assert.equal(requests.length, 2);
});

test("hidden traits have no score, advice or priority and geometry labels match actual hints", async () => {
  const review = validReview();
  Object.assign(review.traits.hair, {
    confidence: 0.1,
    bucket: null,
    score: null,
  });
  review.traits.skin.confidence = 0.6;
  const hints = computeFrontMeasurements(landmarks(800, 800), 800, 800);
  const requests = mockReviews([review, review]);
  const result = await scoreAllTraits("front", "side", null, hints);
  assert.equal(result.composite, 6);
  assert.equal(result.traits.hair.score, null);
  assert.equal(result.traits.hair.tip, "");
  assert.ok(
    getTopPriorities(result.traits).every(
      (p) => p.traitKey !== "hair" && p.traitKey !== "skin",
    ),
  );
  assert.equal(result.traits.eyeAreaHarmony.method, "llm+geometry");
  assert.equal(result.traits.jawline.method, "llm");
  assert.match(requests[0], /5.7 degrees/);
  process.env.FACESCAN_GEOMETRY = "off";
  assert.equal(
    (await scoreAllTraits("front", "side", null, hints)).traits.noseHarmony
      .method,
    "llm",
  );
  assert.doesNotMatch(requests[1], /5.7 degrees/);
});

test("route rejects malformed and duplicate uploads, requests a retake, and fails closed on invalid scores", async () => {
  const requests = mockReviews([{ retake: true }, {}, {}, validReview()]);
  async function post(frontImage: unknown, sideImage: unknown) {
    return POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ frontImage, sideImage }),
      }),
    );
  }
  assert.equal((await post(123, null)).status, 400);
  assert.equal((await post("/9j/AA==", "/9j/AA==")).status, 422);
  assert.equal(requests.length, 0);
  assert.equal((await post("/9j/AA==", "/9j/AQ==")).status, 422);
  assert.equal(requests.length, 1);
  assert.equal((await post("/9j/AA==", "/9j/AQ==")).status, 502);
  const response = await post("/9j/AA==", "/9j/AQ==");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).composite, 6);
});
