import { calibrateScore } from "@/lib/calibration";
import { adjustRanking, type RankingSignals } from "@/lib/front-ranking";
import type { AnalysisProfile } from "@/lib/session";

const TRAIT_WEIGHTS = {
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

export type TraitKey = keyof typeof TRAIT_WEIGHTS;
export const TRAIT_KEYS = Object.keys(TRAIT_WEIGHTS) as TraitKey[];

export interface Rating {
  score: number | null;
  confidence: number;
}

export interface TraitScore extends Rating {
  tip: string;
  label: string;
  method: "llm" | "llm+geometry";
  evidence: string;
}

export type TraitMap = Record<TraitKey, TraitScore>;

export interface ScoredAnalysis {
  composite: number;
  traits: TraitMap;
  overallImpression: number;
  overallImpressionEvidence: string;
  summary: string;
}

export interface AnalysisResult extends ScoredAnalysis {
  timestamp: number;
  profile: AnalysisProfile | null;
  images: {
    frontBase64: string;
    sideBase64: string;
  };
}

export const MIN_CONFIDENCE = 0.4;
export const CLEAR_VIEW = 0.75;
const HOLISTIC_WEIGHT = 0.55;

export class RetakeRequired extends Error {
  constructor() {
    super(
      "Use two clear photos of one person, one facing forward and one from the side.",
    );
  }
}

// Work entirely on the raw scale. Never substitute an average for a hidden
// trait. Renormalizing keeps a poor view from counting as a low rating.
export function rawComposite(
  traits: Record<TraitKey, Rating>,
  overallImpression: number,
  ranking?: RankingSignals,
): number {
  let weighted = 0;
  let totalWeight = 0;
  let visible = 0;
  for (const key of TRAIT_KEYS) {
    const { score, confidence } = traits[key];
    if (score === null || confidence < MIN_CONFIDENCE) continue;
    const weight = TRAIT_WEIGHTS[key] * Math.min(1, confidence / CLEAR_VIEW);
    weighted += score * weight;
    totalWeight += weight;
    visible++;
  }
  if (visible < 6) throw new RetakeRequired();

  const features = weighted / totalWeight;
  const base =
    HOLISTIC_WEIGHT * overallImpression + (1 - HOLISTIC_WEIGHT) * features;
  if (!ranking) return base;
  const clear = [
    traits.eyeAreaHarmony,
    traits.jawline,
    traits.cheekbone,
    traits.facialThirds,
  ].every(
    ({ score, confidence }) => score !== null && confidence >= CLEAR_VIEW,
  );
  return adjustRanking(base, ranking, clear);
}

export function computeComposite(
  traits: Record<TraitKey, Rating>,
  overallImpression: number,
  ranking?: RankingSignals,
): number {
  return calibrateScore(rawComposite(traits, overallImpression, ranking));
}

export function mergeResults(
  scored: ScoredAnalysis,
  images: AnalysisResult["images"],
  profile: AnalysisProfile | null,
): AnalysisResult {
  return { ...scored, timestamp: Date.now(), profile, images };
}
