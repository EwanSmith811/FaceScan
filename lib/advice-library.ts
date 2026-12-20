import { CLEAR_VIEW, type TraitKey, type TraitMap } from "@/lib/merge-results";
import type { AnalysisRubric } from "@/lib/session";

export type Changeability = "changeable" | "partially-changeable" | "fixed";

export interface AdviceAction {
  id: string;
  rubrics: AnalysisRubric[] | "all";
  text: string;
}

interface TraitAdvice {
  changeability: Changeability;
  actions: AdviceAction[];
}

// Curated action library. The LLM selects an action id per trait and
// personalizes it; it never invents advice from scratch. Fixed traits get
// complement/styling actions, not "improvement" promises.
export const TRAIT_ADVICE: Record<TraitKey, TraitAdvice> = {
  symmetry: {
    changeability: "fixed",
    actions: [
      {
        id: "sym-normal",
        rubrics: "all",
        text: "Minor asymmetry is universal and reads as normal in person; front-camera photos exaggerate it.",
      },
      {
        id: "sym-part",
        rubrics: "all",
        text: "An off-center hair part or asymmetric styling can visually balance uneven sides.",
      },
      {
        id: "sym-photo",
        rubrics: "all",
        text: "Slightly angled photos flatter asymmetric features more than dead-on frontal shots.",
      },
    ],
  },
  eyeAreaHarmony: {
    changeability: "partially-changeable",
    actions: [
      {
        id: "eye-brows",
        rubrics: "all",
        text: "Ask a brow professional for a shape that follows your natural brow line and opens the eye area.",
      },
      {
        id: "eye-puffiness",
        rubrics: "all",
        text: "If temporary puffiness is visible, try consistent sleep and a cool compress; seek clinical advice if it persists.",
      },
      {
        id: "eye-skincare",
        rubrics: "all",
        text: "Use moisturizer and SPF around the eyes as directed; topical products cannot change structural hollowness.",
      },
      {
        id: "eye-makeup",
        rubrics: ["female", "universal"],
        text: "Liner and mascara techniques that lift the outer corners enhance perceived eye tilt and openness.",
      },
    ],
  },
  facialThirds: {
    changeability: "fixed",
    actions: [
      {
        id: "thirds-hair",
        rubrics: "all",
        text: "Hairstyle is the main lever: fringe or forward styling shortens a long forehead; volume on top lengthens a short one.",
      },
      {
        id: "thirds-beard",
        rubrics: ["male", "universal"],
        text: "Beard length adjusts the visual weight of the lower third; keep it shorter if the lower face is already long.",
      },
      {
        id: "thirds-normal",
        rubrics: "all",
        text: "Facial thirds are bone-structure proportions; styling that balances them matters more than the ratio itself.",
      },
    ],
  },
  chinProjection: {
    changeability: "fixed",
    actions: [
      {
        id: "chin-beard",
        rubrics: ["male", "universal"],
        text: "A shaped beard with fullness at the chin adds visible forward projection.",
      },
      {
        id: "chin-fat",
        rubrics: "all",
        text: "For photos, extend the neck gently and use a camera at eye level so existing chin projection stays visible.",
      },
      {
        id: "chin-posture",
        rubrics: "all",
        text: "A neutral head position can present existing chin projection more clearly, but it cannot change the underlying bone structure.",
      },
    ],
  },
  lipFullness: {
    changeability: "partially-changeable",
    actions: [
      {
        id: "lip-care",
        rubrics: "all",
        text: "Daily balm with SPF and gentle exfoliation keep lips smooth and at their natural fullest.",
      },
      {
        id: "lip-hydration",
        rubrics: "all",
        text: "Use a plain moisturizer when lips feel dry; hydration improves their surface appearance, not their structural volume.",
      },
      {
        id: "lip-makeup",
        rubrics: ["female", "universal"],
        text: "Subtle overlining and gradient lip color add apparent volume without looking overdone.",
      },
      {
        id: "lip-beard",
        rubrics: ["male", "universal"],
        text: "Keeping mustache and beard lines clean around the mouth makes lips read fuller and more defined.",
      },
    ],
  },
  jawline: {
    changeability: "partially-changeable",
    actions: [
      {
        id: "jaw-bodyfat",
        rubrics: "all",
        text: "If facial fullness is a concern, discuss healthy body-composition goals with a qualified clinician; spot-reducing the jaw is not possible.",
      },
      {
        id: "jaw-beard",
        rubrics: ["male", "universal"],
        text: "A beard faded tight along the jaw and neckline creates strong visual jaw definition.",
      },
      {
        id: "jaw-bloat",
        rubrics: "all",
        text: "For a clearer photo, use soft side lighting and avoid a low camera angle that hides the jaw-neck boundary.",
      },
      {
        id: "jaw-posture",
        rubrics: "all",
        text: "Use a neutral head position to present the existing jaw-neck boundary clearly; posture does not reshape the jaw.",
      },
    ],
  },
  cheekbone: {
    changeability: "partially-changeable",
    actions: [
      {
        id: "cheek-bodyfat",
        rubrics: "all",
        text: "Soft light from above and to the side can show existing cheekbone contours without implying the bone structure can change.",
      },
      {
        id: "cheek-contour",
        rubrics: ["female", "universal"],
        text: "Contouring just under the cheekbone with highlight on top convincingly boosts apparent projection.",
      },
      {
        id: "cheek-normal",
        rubrics: "all",
        text: "Cheekbone shape is skeletal; lighting from above and slightly to the side shows it at its best.",
      },
    ],
  },
  skin: {
    changeability: "changeable",
    actions: [
      {
        id: "skin-spf",
        rubrics: "all",
        text: "Daily broad-spectrum SPF is the single highest-impact skin habit for clarity and long-term evenness.",
      },
      {
        id: "skin-routine",
        rubrics: "all",
        text: "A simple consistent routine — gentle cleanser, moisturizer, SPF — outperforms complicated regimens.",
      },
      {
        id: "skin-retinoid",
        rubrics: "all",
        text: "Ask a pharmacist or dermatologist whether a retinoid suits your skin before adding one gradually to your routine.",
      },
      {
        id: "skin-derm",
        rubrics: "all",
        text: "Persistent acne or scarring responds far better to a dermatologist visit than to store-bought products.",
      },
    ],
  },
  hair: {
    changeability: "changeable",
    actions: [
      {
        id: "hair-stylist",
        rubrics: "all",
        text: "Ask a good barber or stylist for a cut matched to your face shape; it is the fastest visible upgrade available.",
      },
      {
        id: "hair-care",
        rubrics: "all",
        text: "Regular conditioning and not overwashing keep hair thicker-looking and healthier in texture.",
      },
      {
        id: "hair-thinning",
        rubrics: "all",
        text: "If you notice ongoing thinning, a dermatologist can identify the cause and discuss appropriate evidence-based options.",
      },
      {
        id: "hair-buzz",
        rubrics: ["male", "universal"],
        text: "If recession is advanced, a deliberate short buzz or clean shave reads far stronger than holding on.",
      },
    ],
  },
  noseHarmony: {
    changeability: "fixed",
    actions: [
      {
        id: "nose-selfie",
        rubrics: "all",
        text: "Avoid close-range selfies; a longer camera distance reduces perspective distortion and presents nose proportions more faithfully.",
      },
      {
        id: "nose-balance",
        rubrics: "all",
        text: "Fuller brows and hairstyle volume shift visual balance so the nose reads more proportionate.",
      },
      {
        id: "nose-normal",
        rubrics: "all",
        text: "Nose shape is structural; in person it reads as character far more than photos suggest.",
      },
    ],
  },
};

export function getActionsForRubric(
  traitKey: TraitKey,
  rubric: AnalysisRubric | null,
): AdviceAction[] {
  const effectiveRubric = rubric ?? "universal";

  return TRAIT_ADVICE[traitKey].actions.filter(
    (action) =>
      action.rubrics === "all" || action.rubrics.includes(effectiveRubric),
  );
}

export function resolveAdviceText(
  traitKey: TraitKey,
  tipId: unknown,
  rubric: AnalysisRubric | null,
): string {
  const actions = getActionsForRubric(traitKey, rubric);
  const matched =
    typeof tipId === "string"
      ? actions.find((action) => action.id === tipId)
      : undefined;
  if (matched) {
    return matched.text;
  }

  return actions[0].text;
}

export interface PriorityItem {
  traitKey: TraitKey;
  label: string;
  score: number;
  tip: string;
  changeability: Changeability;
}

// Up to 3 below-strong traits with a practical option. Fixed traits are
// excluded — their tips are complement/styling notes shown on the trait card.
export function getTopPriorities(traits: TraitMap, limit = 3): PriorityItem[] {
  const keys = Object.keys(TRAIT_ADVICE) as TraitKey[];

  return keys
    .filter((key) => TRAIT_ADVICE[key].changeability !== "fixed")
    .flatMap((key): PriorityItem[] => {
      const { score, confidence, label, tip } = traits[key];
      if (score === null || score >= 7 || confidence < CLEAR_VIEW) return [];
      return [{ traitKey: key, label, score, tip, changeability: TRAIT_ADVICE[key].changeability }];
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, limit);
}
