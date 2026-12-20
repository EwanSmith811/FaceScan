import type { FrontProportions } from "@/lib/measurements";

export interface RankingSignals {
  frontMean: number | null;
  proportions?: FrontProportions;
}

// Ridge fit on aligned London development portraits only. These are empirical
// sample statistics, never targets for trait scores or user-facing advice.
// Each entry gives [sample mean, standard deviation, raw points per SD].
const MODEL = {
  eyeOpening: [0.15925, 0.01569, 0.03701],
  jawToCheek: [0.79425, 0.01769, -0.05742],
  midToLower: [0.71248, 0.05451, 0.04645],
  eyeToFace: [0.19906, 0.01091, 0.02952],
} as const;

function limit(value: number, max: number) {
  return Math.max(-max, Math.min(max, value));
}

export function geometryAdjustment(proportions: FrontProportions): number {
  let change = 0;
  for (const name of Object.keys(MODEL) as (keyof FrontProportions)[]) {
    const [center, spread, weight] = MODEL[name];
    const value = proportions[name];
    if (!Number.isFinite(value)) return 0;
    const z = (value - center) / spread;
    if (Math.abs(z) >= 5) return 0;
    change += limit(z, 2.5) * weight;
  }
  return limit(change, 0.25);
}

export function adjustRanking(
  base: number,
  signals: RankingSignals,
  clearView: boolean,
): number {
  const { frontMean, proportions } = signals;
  let score = base;
  if (
    frontMean !== null &&
    Number.isFinite(frontMean) &&
    frontMean >= 1 &&
    frontMean <= 5
  ) {
    // Match the spread of the two estimates before mixing. The front estimate
    // is independent of the main review and has its own 1–5 scale.
    const front = 6 + limit((frontMean - 3.36) * 1.2, 0.9);
    score = 6 + 0.55 * (base - 6) + 0.45 * (front - 6);
  }
  if (proportions && clearView) score += geometryAdjustment(proportions);
  return Math.max(1, Math.min(10, score));
}
