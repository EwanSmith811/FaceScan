/**
 * FaceScan eval harness (Phase 0 of HANDOFF.md).
 *
 * Runs the scoring pipeline against a local calibration set and reports
 * spread, rank correlation vs ground truth, and stability. Can refit the
 * calibration anchors used in production.
 *
 * Setup:
 *   1. Create eval/manifest.json (see EXAMPLE_MANIFEST below).
 *   2. Put photo pairs under eval/ (any relative paths work).
 *   3. Ensure OPENAI_API_KEY is set in .env.local or the environment.
 *
 * Usage:
 *   npx tsx scripts/eval.ts                     # report on calibrated pipeline
 *   npx tsx scripts/eval.ts --repeats 3         # add stability check
 *   npx tsx scripts/eval.ts --emit-calibration  # refit lib/calibration-anchors.json from raw scores
 *
 * Ground-truth sources: your own rank ordering, or normed datasets such as the
 * Chicago Face Database / SCUT-FBP5500 (research licenses — fine for local
 * calibration, do not ship their images in the product).
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(fileName: string): void {
  const filePath = join(projectRoot, fileName);

  if (!existsSync(filePath)) {
    return;
  }

  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);

    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

import { calibrateScore, CALIBRATION_TARGET } from "../lib/calibration";
import { scoreTraitsRaw } from "../lib/llm-scoring";
import {
  computeComposite,
  type TraitKey,
  type TraitMap,
} from "../lib/merge-results";
import type { AnalysisProfile } from "../lib/session";

const TRAIT_KEYS: TraitKey[] = [
  "symmetry",
  "eyeAreaHarmony",
  "facialThirds",
  "chinProjection",
  "lipFullness",
  "jawline",
  "cheekbone",
  "skin",
  "hair",
  "noseHarmony",
];

const EXAMPLE_MANIFEST = `{
  "cases": [
    {
      "id": "case-01",
      "front": "photos/case-01-front.jpg",
      "side": "photos/case-01-side.jpg",
      "groundTruth": 7.5,
      "profile": { "rubric": "male", "ageBand": "25-34" }
    }
  ]
}`;

interface EvalCase {
  id: string;
  front: string;
  side: string;
  groundTruth?: number;
  profile?: AnalysisProfile | null;
}

interface CaseResult {
  id: string;
  groundTruth: number | null;
  rawScores: number[][];
  calibratedComposites: number[];
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function stddev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(
    values.reduce((sum, v) => sum + (v - m) ** 2, 0) / (values.length - 1),
  );
}

function ranks(values: number[]): number[] {
  const indexed = values.map((value, index) => ({ value, index }));
  indexed.sort((a, b) => a.value - b.value);
  const result = new Array<number>(values.length);
  let i = 0;

  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].value === indexed[i].value) {
      j += 1;
    }
    const averageRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) {
      result[indexed[k].index] = averageRank;
    }
    i = j + 1;
  }

  return result;
}

function spearman(a: number[], b: number[]): number {
  const ra = ranks(a);
  const rb = ranks(b);
  const ma = mean(ra);
  const mb = mean(rb);
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;

  for (let i = 0; i < ra.length; i += 1) {
    numerator += (ra[i] - ma) * (rb[i] - mb);
    denomA += (ra[i] - ma) ** 2;
    denomB += (rb[i] - mb) ** 2;
  }

  const denominator = Math.sqrt(denomA * denomB);
  return denominator === 0 ? 0 : numerator / denominator;
}

function quantile(sorted: number[], p: number): number {
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function traitMapFromCalibrated(scores: number[]): TraitMap {
  return Object.fromEntries(
    TRAIT_KEYS.map((key, index) => [
      key,
      {
        score: scores[index],
        tip: "",
        label: key,
        method: "llm" as const,
      },
    ]),
  ) as TraitMap;
}

async function runCase(
  evalCase: EvalCase,
  evalDir: string,
  repeats: number,
): Promise<CaseResult> {
  const frontBase64 = readFileSync(join(evalDir, evalCase.front)).toString(
    "base64",
  );
  const sideBase64 = readFileSync(join(evalDir, evalCase.side)).toString(
    "base64",
  );
  const rawScores: number[][] = [];
  const calibratedComposites: number[] = [];

  for (let repeat = 0; repeat < repeats; repeat += 1) {
    const raw = await scoreTraitsRaw(
      frontBase64,
      sideBase64,
      evalCase.profile ?? null,
    );
    const rawVector = TRAIT_KEYS.map((key) => raw.traits[key].score);
    rawScores.push([...rawVector, raw.overallImpression]);
    calibratedComposites.push(
      computeComposite(
        traitMapFromCalibrated(rawVector.map(calibrateScore)),
        calibrateScore(raw.overallImpression),
      ),
    );
  }

  return {
    id: evalCase.id,
    groundTruth:
      typeof evalCase.groundTruth === "number" ? evalCase.groundTruth : null,
    rawScores,
    calibratedComposites,
  };
}

// Target-distribution quantiles at fixed probabilities (z-values hardcoded to
// avoid an inverse-CDF dependency).
const ANCHOR_GRID: Array<{ p: number; z: number }> = [
  { p: 0.02, z: -2.054 },
  { p: 0.1, z: -1.282 },
  { p: 0.25, z: -0.674 },
  { p: 0.5, z: 0 },
  { p: 0.75, z: 0.674 },
  { p: 0.9, z: 1.282 },
  { p: 0.98, z: 2.054 },
];

function emitCalibration(allRawScores: number[]): void {
  const sorted = allRawScores.slice().sort((a, b) => a - b);
  const anchors: Array<[number, number]> = [[1, 1]];
  let previousRaw = 1;

  for (const { p, z } of ANCHOR_GRID) {
    const raw = Math.round(quantile(sorted, p) * 100) / 100;
    const calibrated =
      Math.round(
        Math.max(
          1,
          Math.min(10, CALIBRATION_TARGET.mean + z * CALIBRATION_TARGET.sd),
        ) * 100,
      ) / 100;

    if (raw > previousRaw + 0.01) {
      anchors.push([raw, calibrated]);
      previousRaw = raw;
    }
  }

  anchors.push([10, 10]);

  const outPath = join(projectRoot, "lib", "calibration-anchors.json");
  writeFileSync(
    outPath,
    `${JSON.stringify(
      {
        note: `Fit from ${allRawScores.length} raw trait scores on ${new Date().toISOString().slice(0, 10)} via scripts/eval.ts --emit-calibration`,
        target: CALIBRATION_TARGET,
        anchors,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`\nWrote refit anchors to ${outPath}`);

  if (allRawScores.length < 200) {
    console.log(
      "Warning: fewer than 20 cases (200 trait scores) — quantiles will be noisy. Grow the calibration set.",
    );
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const repeatsIndex = args.indexOf("--repeats");
  const repeats =
    repeatsIndex >= 0 ? Math.max(1, Number(args[repeatsIndex + 1]) || 1) : 1;
  const shouldEmitCalibration = args.includes("--emit-calibration");
  const evalDir = join(projectRoot, "eval");
  const manifestPath = join(evalDir, "manifest.json");

  if (!existsSync(manifestPath)) {
    console.log(`No manifest found at ${manifestPath}.`);
    console.log(`Create it with this shape:\n${EXAMPLE_MANIFEST}`);
    process.exitCode = 1;
    return;
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    cases: EvalCase[];
  };

  if (!Array.isArray(manifest.cases) || manifest.cases.length === 0) {
    console.log("Manifest has no cases.");
    process.exitCode = 1;
    return;
  }

  console.log(
    `Running ${manifest.cases.length} case(s), ${repeats} repeat(s) each...\n`,
  );

  const results: CaseResult[] = [];

  for (const evalCase of manifest.cases) {
    try {
      const result = await runCase(evalCase, evalDir, repeats);
      results.push(result);
      console.log(
        `${result.id}: composite ${result.calibratedComposites
          .map((c) => c.toFixed(1))
          .join(" / ")}${result.groundTruth !== null ? ` (truth ${result.groundTruth})` : ""}`,
      );
    } catch (error) {
      console.log(
        `${evalCase.id}: FAILED — ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`,
      );
    }
  }

  if (results.length === 0) {
    process.exitCode = 1;
    return;
  }

  const composites = results.map((r) => mean(r.calibratedComposites));

  console.log("\n=== Spread (calibrated composites) ===");
  console.log(`min ${Math.min(...composites).toFixed(2)}  max ${Math.max(...composites).toFixed(2)}  mean ${mean(composites).toFixed(2)}  sd ${stddev(composites).toFixed(2)}`);

  const withTruth = results.filter((r) => r.groundTruth !== null);

  if (withTruth.length >= 5) {
    const rho = spearman(
      withTruth.map((r) => mean(r.calibratedComposites)),
      withTruth.map((r) => r.groundTruth as number),
    );
    console.log(`\n=== Rank correlation vs ground truth (n=${withTruth.length}) ===`);
    console.log(`Spearman rho: ${rho.toFixed(3)}  (target >= 0.8)`);
  } else {
    console.log("\n(Fewer than 5 cases with groundTruth — skipping rank correlation.)");
  }

  console.log("\n=== Per-trait raw score spread across cases ===");
  TRAIT_KEYS.forEach((key, index) => {
    const perTrait = results.map((r) => mean(r.rawScores.map((v) => v[index])));
    console.log(`${key.padEnd(16)} mean ${mean(perTrait).toFixed(2)}  sd ${stddev(perTrait).toFixed(2)}`);
  });
  const holistic = results.map((r) =>
    mean(r.rawScores.map((v) => v[TRAIT_KEYS.length])),
  );
  console.log(`${"overallImpr.".padEnd(16)} mean ${mean(holistic).toFixed(2)}  sd ${stddev(holistic).toFixed(2)}`);

  if (repeats > 1) {
    console.log("\n=== Stability (same photo, repeated runs) ===");
    const maxDrift = Math.max(
      ...results.map(
        (r) =>
          Math.max(...r.calibratedComposites) -
          Math.min(...r.calibratedComposites),
      ),
    );
    console.log(`max composite drift across repeats: ${maxDrift.toFixed(2)} (target < 0.4)`);
  }

  if (shouldEmitCalibration) {
    emitCalibration(results.flatMap((r) => r.rawScores.flat()));
  }
}

void main();
