import type { AnalysisProfile } from "@/lib/session";

export interface TraitScore {
  score: number;
  tip: string;
  label: string;
  method: "llm" | "llm+geometry";
  evidence?: string;
}

export type TraitKey =
  | "symmetry"
  | "eyeAreaHarmony"
  | "facialThirds"
  | "chinProjection"
  | "lipFullness"
  | "jawline"
  | "cheekbone"
  | "skin"
  | "hair"
  | "noseHarmony"
  ;

export type TraitMap = Record<TraitKey, TraitScore>;

// The model's direct holistic gestalt judgment of the whole face, plus the
// per-trait breakdown. Holistic is the strongest single predictor of rated
// attractiveness and cannot be reconstructed from a weighted feature sum, so
// it is carried alongside the traits and blended into the composite.
export interface ScoredAnalysis {
  traits: TraitMap;
  overallImpression: number;
  overallImpressionEvidence?: string;
  summary?: string;
}

export interface AnalysisResult {
  composite: number;
  traits: TraitMap;
  overallImpression: number;
  overallImpressionEvidence?: string;
  summary?: string;
  timestamp: number;
  profile: AnalysisProfile | null;
  images: {
    frontBase64: string;
    sideBase64: string;
  };
}

// Round 2 reweighting per the attractiveness-driver audit: symmetry and facial
// thirds carry the weakest evidence base and were overweighted; eye area was
// underweighted; skin and jawline are strong drivers. Sums to 1.0.
const TRAIT_WEIGHTS: Record<TraitKey, number> = {
  symmetry: 0.06,
  eyeAreaHarmony: 0.12,
  facialThirds: 0.05,
  chinProjection: 0.09,
  lipFullness: 0.09,
  jawline: 0.14,
  cheekbone: 0.11,
  skin: 0.14,
  hair: 0.11,
  noseHarmony: 0.09,
};

// Perceived attractiveness is not a linear average: a clearly weak trait drags
// the whole face down more than a strength lifts it. Traits below 5.0
// contribute an extra penalty of half their deficit, on top of the weighted mean.
const FLAW_PENALTY_THRESHOLD = 5.0;
const FLAW_PENALTY_FACTOR = 0.5;

// The composite leans on the model's holistic read, with the feature breakdown
// as support. This makes it structurally impossible for a feature-level
// artifact (e.g. a bad landmark hint) to halve an obviously strong face.
const HOLISTIC_WEIGHT = 0.55;

function featureComposite(traits: TraitMap): number {
  const keys = Object.keys(TRAIT_WEIGHTS) as TraitKey[];
  const weightedScore = keys.reduce(
    (sum, key) => sum + traits[key].score * TRAIT_WEIGHTS[key],
    0,
  );
  const flawPenalty = keys.reduce(
    (sum, key) =>
      sum +
      TRAIT_WEIGHTS[key] *
        Math.max(0, FLAW_PENALTY_THRESHOLD - traits[key].score) *
        FLAW_PENALTY_FACTOR,
    0,
  );

  return weightedScore - flawPenalty;
}

export function computeComposite(
  traits: TraitMap,
  overallImpression?: number,
): number {
  const features = featureComposite(traits);
  const blended =
    typeof overallImpression === "number" && Number.isFinite(overallImpression)
      ? HOLISTIC_WEIGHT * overallImpression + (1 - HOLISTIC_WEIGHT) * features
      : features;
  const composite = Math.max(1, Math.min(10, blended));

  return Math.round(composite * 10) / 10;
}

export function mergeResults(
  scored: ScoredAnalysis,
  images: AnalysisResult["images"],
  profile: AnalysisProfile | null,
): AnalysisResult {
  return {
    composite: computeComposite(scored.traits, scored.overallImpression),
    traits: scored.traits,
    overallImpression: scored.overallImpression,
    overallImpressionEvidence: scored.overallImpressionEvidence,
    summary: scored.summary,
    timestamp: Date.now(),
    profile,
    images,
  };
}
