import assert from "node:assert/strict";
import test from "node:test";
import { blend, features } from "../lib/hybrid/predict";
import { align, pixels } from "../lib/hybrid/encoder";
import { rankAgreement } from "./ranking";
import { POST } from "../app/api/analyze/route";
import { adjustRanking, geometryAdjustment } from "../lib/front-ranking";
import { getTopPriorities } from "../lib/advice-library";
import { computeComposite, displayScore } from "../lib/calibration";
import { InvalidAnalysis, scoreAllTraits } from "../lib/llm-scoring";
import {
  computeFrontMeasurements,
  measurementsToPromptText,
  sanitizeMeasurements,
} from "../lib/measurements";
import {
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

test("the full raw scale survives without a display adjustment", () => {
  for (let i = 10; i <= 100; i++) {
    const score = i / 10;
    assert.equal(computeComposite(ratings(score), score), score);
  }
  assert.throws(() => displayScore(NaN));
  assert.equal(displayScore(4.35), 4.4);
  process.env.FACESCAN_DISPLAY_OFFSET = "invalid";
  assert.throws(() => displayScore(6));
});

test("the front estimate uses both endpoints with no central clamp", () => {
  for (const mean of [1, 2, 3, 4, 5]) {
    const score = 1 + (mean - 1) * (9 / 4);
    assert.ok(Math.abs(adjustRanking(score, { frontMean: mean }, true) - score) < 1e-9);
  }
  assert.equal(adjustRanking(6, { frontMean: 0 }, true), 6);
});

test("blend raw scores once, reduce partial influence, exclude missing views", () => {
  const traits = ratings(6);
  assert.equal(computeComposite(traits, 8), displayScore(7.1));
  traits.jawline.score = 2;
  const full = rawComposite(traits, 8);
  assert.ok(Math.abs(full - (0.55 * 8 + 0.45 * (6 - 4 * 0.14))) < 1e-9);
  traits.jawline.confidence = 0.5;
  const partial = rawComposite(traits, 8);
  assert.ok(partial > full && partial < 7.1);
  traits.jawline.confidence = 0.1;
  assert.equal(computeComposite(traits, 8), displayScore(7.1));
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
    traits: traits as Record<TraitKey, (typeof traits)[string]>,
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
    FACESCAN_RANKING: "off",
    FACESCAN_OPENAI_MODEL: "",
    FACESCAN_DISPLAY_OFFSET: "",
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
  assert.equal((await scoreAllTraits("front", "side")).composite, 5.5);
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
  assert.equal(result.composite, 5.5);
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

test("server applies the display adjustment once, after scoring, to visible numbers only", async () => {
  process.env.FACESCAN_DISPLAY_OFFSET = "0.3";
  delete process.env.FACESCAN_RANKING;
  const review = validReview();
  Object.assign(review.traits.skin, { bucket: "severely_weak", score: 1.2 });
  Object.assign(review.traits.hair, { score: null, bucket: null, confidence: 0 });
  Object.assign(review.traits.cheekbone, { bucket: "exceptional", score: 9.9 });
  const requests = mockReviews([review, { mean: 3 }]);
  const response = await POST(new Request("http://localhost/api/analyze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      frontImage: "/9j/AA==", sideImage: "/9j/AQ==", displayOffset: 1,
    }),
  }));
  assert.equal(response.status, 200);
  const result = await response.json();
  const raw = rawComposite(review.traits, 5.5, { frontMean: 3 });
  assert.equal(result.composite, Math.round((raw + 0.3) * 10) / 10);
  assert.equal(result.overallImpression, 5.8);
  assert.equal(result.traits.skin.score, 1.5);
  assert.equal(result.traits.hair.score, null);
  assert.equal(result.traits.cheekbone.score, 10);
  assert.deepEqual(Object.keys(result).sort(), [
    "composite", "overallImpression", "overallImpressionEvidence", "summary", "traits",
  ]);
  assert.doesNotMatch(requests.join(""), /FACESCAN_DISPLAY_OFFSET|displayOffset/);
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
  assert.equal((await response.json()).composite, 5.5);
});

const typical = {
  eyeOpening: 0.15925,
  jawToCheek: 0.79425,
  midToLower: 0.71248,
  eyeToFace: 0.19906,
};

test("front ratios use pixels at any resolution and roll, and tolerate missing points", () => {
  for (const [w, h, angle] of [
    [800, 1600, 9],
    [1600, 800, -9],
    [800, 800, 0],
  ]) {
    const pts = landmarks(w, h, angle);
    const rad = (angle * Math.PI) / 180;
    for (const [i, x, y] of [
      [159, -100, -26],
      [145, -100, 6],
      [386, 100, -26],
      [374, 100, 6],
      [172, -160, 100],
      [397, 160, 100],
      [168, 0, 0],
      [2, 0, 105],
      [152, 0, 255],
    ]) {
      pts[i] = {
        x: 0.5 + (x * Math.cos(rad) - y * Math.sin(rad)) / w,
        y: 0.5 + (x * Math.sin(rad) + y * Math.cos(rad)) / h,
      };
    }
    const m = computeFrontMeasurements(pts, w, h);
    assert.ok(m?.proportions);
    assert.ok(Math.abs(m.proportions.eyeOpening - 0.16) < 1e-8);
    assert.ok(Math.abs(m.proportions.jawToCheek - 0.8) < 1e-8);
    assert.ok(Math.abs(m.proportions.midToLower - 0.7) < 1e-8);
    assert.ok(
      Math.abs(m.proportions.eyeToFace - Math.hypot(100, 10) / 400) < 1e-8,
    );
    pts[152].x = NaN;
    const partial = computeFrontMeasurements(pts, w, h);
    assert.equal(partial?.proportions, undefined);
    assert.equal(partial?.canthalTiltDegrees, 5.7);
    assert.equal(
      sanitizeMeasurements({
        ...m,
        proportions: { ...typical, eyeOpening: "0.3" },
      })?.proportions,
      undefined,
    );
  }
});

test("geometry is bounded, rejects outliers and requires clear traits", () => {
  assert.equal(geometryAdjustment(typical), 0);
  assert.equal(geometryAdjustment({ ...typical, eyeToFace: NaN }), 0);
  assert.equal(geometryAdjustment({ ...typical, midToLower: 1.9 }), 0);
  const proportions = {
    eyeOpening: 0.2,
    jawToCheek: 0.75,
    midToLower: 0.85,
    eyeToFace: 0.23,
  };
  assert.equal(geometryAdjustment(proportions), 0.25);
  const signals = { frontMean: null, proportions };
  const traits = ratings(6);
  assert.equal(computeComposite(traits, 6, signals), 6.3);
  traits.jawline.confidence = 0.7;
  assert.equal(computeComposite(traits, 6, signals), 6);
  assert.equal(adjustRanking(5.5, { frontMean: 3 }, true), 5.5);
  assert.equal(adjustRanking(6, { frontMean: Infinity }, true), 6);
});

test("front-only review runs once even if main review retries and never receives profile or side", async () => {
  delete process.env.FACESCAN_RANKING;
  const requests = mockReviews([{}, { mean: 3.86 }, validReview()]);
  const scored = await scoreAllTraits("front", "side", {
    rubric: "male",
    ageBand: "25-34",
  });
  assert.equal(requests.length, 3);
  const front = JSON.parse(requests[1]);
  assert.equal(front.store, false);
  assert.equal(front.model, "gpt-6-luna");
  assert.equal(front.messages.length, 2);
  assert.deepEqual(front.messages[1].content, [
    { type: "image_url", image_url: { url: "data:image/jpeg;base64,front" } },
  ]);
  assert.doesNotMatch(requests[1], /25-34|Calibration context|base64,side/);
  assert.equal(scored.composite, displayScore(0.55 * 5.5 + 0.45 * (1 + 2.86 * 2.25)));
  assert.equal(scored.traits.skin.score, 5.5);
  process.env.FACESCAN_OPENAI_MODEL = "gpt-4.1";
  const legacy = mockReviews([validReview()]);
  assert.equal((await scoreAllTraits("front", "side")).composite, 5.5);
  assert.equal(legacy.length, 1);
});

test("optional review fails soft and never overrides a retake", async () => {
  delete process.env.FACESCAN_RANKING;
  for (const value of ["{", {}, { mean: "4" }, { mean: null }, { mean: 5.1 }]) {
    const requests = mockReviews([validReview(), value]);
    assert.equal((await scoreAllTraits("front", "side")).composite, 5.5);
    assert.equal(requests.length, 2);
  }
  mockReviews([{ retake: true }, { mean: 4.2 }]);
  await assert.rejects(scoreAllTraits("front", "side"), RetakeRequired);
  const ok = validReview();
  globalThis.fetch = async (_, options) => {
    if (JSON.parse(String(options?.body)).max_completion_tokens === 64) {
      throw new Error("Network unavailable");
    }
    return Response.json({
      choices: [{ message: { content: JSON.stringify(ok) } }],
    });
  };
  assert.equal((await scoreAllTraits("front", "side")).composite, 5.5);
});

test("visual features preserve the trained layout across aspect ratio and camera roll", () => {
  function vector(w: number, h: number, roll: number) {
    const pts = landmarks(w, h, roll);
    pts[61] = pts[133];
    pts[291] = pts[362];
    pts[2] = pts[1];
    const flat = pts.slice(0, 468).flatMap(({ x, y }) => [x, y]);
    const embedding = new Float32Array(1536).fill(0.2);
    return features(pixels(flat, w, h), embedding);
  }
  const original = vector(800, 800, 0);
  assert.equal(original.length, 2498);
  assert.equal(original[1536 + 2 * 33], -0.75);
  assert.equal(original[2498 - 26 + 8], 2);
  for (const other of [vector(800, 1600, 9), vector(1600, 800, -9)]) {
    assert.ok(other.every((v, i) => Math.abs(v - original[i]) < 1e-6));
  }
});

test("standard crop levels the eyes, reflects the borders and rejects degenerate inputs", () => {
  const points = pixels(landmarks(800, 650, 8).slice(0, 468).flatMap(({ x, y }) => [x, y]), 800, 650);
  const rgb = Buffer.alloc(800 * 650 * 3, 125);
  for (const i of [33, 263]) {
    const x = Math.round(points[2 * i]);
    const y = Math.round(points[2 * i + 1]);
    for (let j = y-6; j <= y+6; j++) rgb.fill(255, 3*(j*800+x-6), 3*(j*800+x+7));
  }
  const crop = align(rgb, 800, 650, points);
  assert.equal(crop.length, 350 * 350 * 3);
  assert.equal(crop[0], 125);
  for (const x of [106, 243]) assert.equal(crop[(152 * 350 + x) * 3], 255);
  assert.throws(() => pixels([], 800, 650));
  assert.throws(() => pixels(Array(936).fill(null), 800, 650));
  assert.throws(() => pixels(Array(936).fill(Infinity), 800, 650));
  assert.throws(() => align(rgb, 800, 650, new Float64Array(936)));
  assert.throws(() => features(new Float64Array(936), new Float32Array(1536)));
});

test("hybrid routing mixes unrounded estimates before display", () => {
  assert.ok(Math.abs(blend(4, 8, 6, 0) - 6.55) < 1e-9);
  assert.equal(blend(4, 8, 6, 1), 5);
  assert.ok(Math.abs(blend(4, 8, 6, 0.5) - 5.775) < 1e-9);
  assert.throws(() => blend(4, NaN, 6, 0));
});

test("a failed visual pass preserves the reviewed score, response shape and retake gate", async () => {
  process.env.FACESCAN_HYBRID_KEY = "unavailable";
  const requests = mockReviews([validReview(), validReview(), { retake: true }]);
  const mesh = Array(936).fill(0.123456789);
  const baseline = await scoreAllTraits("front", "side");
  const result = await scoreAllTraits("front", "side", null, null, mesh);
  assert.deepEqual(result, baseline);
  await assert.rejects(scoreAllTraits("front", "side", null, null, mesh), RetakeRequired);
  assert.doesNotMatch(requests.join(""), /0\.123456789|landmarks|FACESCAN_HYBRID_KEY/);
});

test("review outages return a temporary error without a score, a retake, or provider details", async () => {
  let calls = 0;
  for (const status of [429, 503, 0]) {
    globalThis.fetch = async () => {
      calls++;
      if (!status) throw new TypeError("connection failed");
      return Response.json(
        { error: { code: "credit_balance_exhausted", message: "private details" } },
        { status },
      );
    };
    const response = await POST(new Request("http://localhost/api/analyze", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "outage-test" },
      body: JSON.stringify({ frontImage: "/9j/AA==", sideImage: "/9j/AQ==" }),
    }));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), {
      error: "The review service is temporarily unavailable. Please try again later.",
    });
  }
  assert.equal(calls, 3);
  mockReviews([validReview()]);
  assert.equal((await scoreAllTraits("front", "side")).composite, 5.5);
});
