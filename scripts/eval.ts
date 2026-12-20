// Run against local paired portraits only. See eval/README.md.
// Calibration proposals go to eval/, never directly into the live scale.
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

import { calibrateScore } from "../lib/calibration";
import { scoreTraitsRaw } from "../lib/llm-scoring";
import { rawComposite, TRAIT_KEYS } from "../lib/merge-results";
import { sanitizeMeasurements, type FaceMeasurements } from "../lib/measurements";
import type { AnalysisProfile } from "../lib/session";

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
  measurements?: FaceMeasurements;
}

interface CaseResult {
  id: string;
  groundTruth: number | null;
  rawScores: (number | null)[][];
  rawComposites: number[];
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
  const rawScores: (number | null)[][] = [];
  const rawComposites: number[] = [];
  const measurements = sanitizeMeasurements(evalCase.measurements);
  if (evalCase.measurements && !measurements) throw new Error("Invalid landmark fixture");
  if (frontBase64 === sideBase64) throw new Error("Use a distinct side photo");
  const calibratedComposites: number[] = [];

  for (let repeat = 0; repeat < repeats; repeat += 1) {
    const raw = await scoreTraitsRaw(
      frontBase64,
      sideBase64,
      evalCase.profile ?? null,
      measurements,
    );
    const rawVector = TRAIT_KEYS.map((key) => raw.traits[key].score);
    rawScores.push([...rawVector, raw.overallImpression]);
    const blended = rawComposite(raw.traits, raw.overallImpression);
    rawComposites.push(blended);
    calibratedComposites.push(calibrateScore(blended));
  }

  return {
    id: evalCase.id,
    groundTruth:
      typeof evalCase.groundTruth === "number" ? evalCase.groundTruth : null,
    rawScores,
    rawComposites,
    calibratedComposites,
  };
}

// Pair quantiles of per-person raw composites with quantiles of reference
// ratings on the same raw scale. Repeats never give one person extra weight.
function emitCalibration(rated: CaseResult[]): void {
  if (rated.length < 20) {
    console.log("Skipping calibration proposal. Include at least 20 rated pairs.");
    return;
  }
  const raw = rated.map((r) => mean(r.rawComposites)).sort((a, b) => a - b);
  const references = rated.map((r) => r.groundTruth as number).sort((a, b) => a - b);
  const anchors = [[1, calibrateScore(1)]];
  for (const p of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const x = Number(quantile(raw, p).toFixed(2));
    const y = calibrateScore(quantile(references, p));
    const [prevX, prevY] = anchors[anchors.length - 1];
    if (x > prevX && y > prevY && x < 10 && y < 10) anchors.push([x, y]);
  }
  if (anchors.length === 1) throw new Error("Insufficient variation for calibration");
  anchors.push([10, 10]);
  const outPath = join(projectRoot, "eval", "candidate.json");
  writeFileSync(outPath, JSON.stringify({ anchors }, null, 2) + "\n");
  console.log(`Saved a proposal for offline review to ${outPath}`);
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
      process.exitCode = 1;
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

  const inRange = composites.filter((score) => score >= 6 && score <= 8).length;
  console.log(`In the 6–8 band: ${inRange}/${composites.length} cases`);

  const withTruth = results.filter((r) =>
    r.groundTruth !== null && r.groundTruth >= 1 && r.groundTruth <= 10,
  );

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
    const perTrait = results.flatMap((r) => {
      const visible = r.rawScores.map((v) => v[index]).filter((n): n is number => n !== null);
      return visible.length ? [mean(visible)] : [];
    });
    if (!perTrait.length) return;
    console.log(`${key.padEnd(16)} mean ${mean(perTrait).toFixed(2)}  sd ${stddev(perTrait).toFixed(2)}`);
  });
  const holistic = results.map((r) =>
    mean(r.rawScores.map((v) => v[TRAIT_KEYS.length]!)),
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

  if (shouldEmitCalibration && results.length === manifest.cases.length) {
    emitCalibration(withTruth);
  }
}

void main();
