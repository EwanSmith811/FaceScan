// Run against local paired portraits only. See eval/README.md.
import { readFileSync, existsSync } from "node:fs";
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

import { displayScore } from "../lib/calibration";
import { scoreTraitsRaw } from "../lib/llm-scoring";
import { rawComposite, TRAIT_KEYS } from "../lib/merge-results";
import { sanitizeMeasurements, type FaceMeasurements } from "../lib/measurements";
import type { AnalysisProfile } from "../lib/session";
import { rankAgreement } from "./ranking";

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
  displayedComposites: number[];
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
  const displayedComposites: number[] = [];

  for (let repeat = 0; repeat < repeats; repeat += 1) {
    const raw = await scoreTraitsRaw(
      frontBase64,
      sideBase64,
      evalCase.profile ?? null,
      measurements,
    );
    const rawVector = TRAIT_KEYS.map((key) => raw.traits[key].score);
    rawScores.push([...rawVector, raw.overallImpression]);
    const blended = rawComposite(raw.traits, raw.overallImpression, raw.ranking);
    rawComposites.push(blended);
    displayedComposites.push(displayScore(blended));
  }

  return {
    id: evalCase.id,
    groundTruth:
      typeof evalCase.groundTruth === "number" ? evalCase.groundTruth : null,
    rawScores,
    rawComposites,
    displayedComposites,
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const repeatsIndex = args.indexOf("--repeats");
  const repeats =
    repeatsIndex >= 0 ? Math.max(1, Number(args[repeatsIndex + 1]) || 1) : 1;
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
        `${result.id}: composite ${result.displayedComposites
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

  const composites = results.map((r) => mean(r.displayedComposites));

  console.log("\n=== Spread (displayed composites) ===");
  console.log(`min ${Math.min(...composites).toFixed(2)}  max ${Math.max(...composites).toFixed(2)}  mean ${mean(composites).toFixed(2)}  sd ${stddev(composites).toFixed(2)}`);

  const inRange = composites.filter((score) => score >= 6 && score <= 8).length;
  const percent = ((100 * inRange) / composites.length).toFixed(1);
  console.log(`In the 6–8 band: ${inRange}/${composites.length} cases (${percent}%)`);

  const withTruth = results.filter((r) =>
    r.groundTruth !== null && r.groundTruth >= 1 && r.groundTruth <= 10,
  );

  if (withTruth.length >= 5) {
    const truth = withTruth.map((r) => r.groundTruth as number);
    for (const field of ["rawComposites", "displayedComposites"] as const) {
      const label = field === "rawComposites" ? "Raw" : "Displayed";
      // Keep equal means tied across repeated reviews.
      const values = withTruth.map((r) => Number(mean(r[field]).toFixed(10)));
      const { rho, agreed, tied, reversed, total } = rankAgreement(truth, values);
      const mae = mean(values.map((v, i) => Math.abs(v - truth[i])));
      console.log(`\n=== ${label} scores vs ground truth (n=${truth.length}) ===`);
      console.log(`Mean absolute error: ${mae.toFixed(3)}`);
      console.log(`Spearman rho: ${rho?.toFixed(3) ?? "undefined (constant ranks)"}`);
      if (total) {
        const rate = ((100 * agreed) / total).toFixed(1);
        console.log(`Pairs with distinct references: ${total} | ${agreed} agreed (${rate}%), ${tied} tied, ${reversed} reversed`);
      }
    }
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
          Math.max(...r.displayedComposites) -
          Math.min(...r.displayedComposites),
      ),
    );
    console.log(`max composite drift across repeats: ${maxDrift.toFixed(2)} (target < 0.4)`);
  }
}

void main();
