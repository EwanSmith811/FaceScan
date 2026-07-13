import { getActionsForRubric, resolveAdviceText } from "@/lib/advice-library";
import { calibrateScore } from "@/lib/calibration";
import {
  measurementsToPromptText,
  type FaceMeasurements,
} from "@/lib/measurements";
import type {
  ScoredAnalysis,
  TraitKey,
  TraitMap,
  TraitScore,
} from "@/lib/merge-results";
import type { AnalysisProfile } from "@/lib/session";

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

const TRAIT_LABELS: Record<TraitKey, string> = {
  symmetry: "Facial Symmetry",
  eyeAreaHarmony: "Eye Area Harmony",
  facialThirds: "Facial Thirds Harmony",
  chinProjection: "Chin Projection",
  lipFullness: "Lip Fullness",
  jawline: "Jawline Definition",
  cheekbone: "Cheekbone Prominence",
  skin: "Skin Clarity",
  hair: "Hair Quality",
  noseHarmony: "Nose Harmony",
};

const DEFAULT_MODEL = "gpt-4.1";

type BucketKey =
  | "severely_weak"
  | "below_average"
  | "average"
  | "above_average"
  | "strong"
  | "exceptional";

const BUCKET_RANGES: Record<BucketKey, [number, number]> = {
  severely_weak: [1.0, 2.9],
  below_average: [3.0, 4.4],
  average: [4.5, 5.9],
  above_average: [6.0, 6.9],
  strong: [7.0, 8.4],
  exceptional: [8.5, 10.0],
};

const SYSTEM_PROMPT = `You are a rigorous facial-feature analyst for a consumer appearance app whose promise to users is honesty.
You will receive a front-facing photo and a side-profile photo of the same person, and sometimes machine-measured facial geometry.

Work strictly in this order:
1. "observations": 4-8 sentences of concrete, neutral visual description of the face — structure, proportions, skin, hair — citing what is visible in each photo. Describe first; never assign a number before describing the evidence for it.
2. "overallImpression": your direct holistic judgment of how attractive this face is to a general audience, as a whole, before breaking it into parts. Write one "evidence" sentence, then a "bucket", then a "score" in that bucket's range. Reason by deduction from an appealing whole, the way people actually perceive faces: a face with several attractive features and only a minor flaw or two is an attractive face — 7.5 to 8.5 — even if nothing is model-tier. Do NOT average its good features down toward the middle to be cautious. Only clear, genuinely detracting problems pull the whole face down to average or below.
3. For each of the 10 traits, write "evidence" (one concrete visual sentence), then choose a "bucket", then a "score" inside that bucket's range.
4. "strongest" and "weakest": the person's 3 strongest and 3 weakest trait keys, by their scores.
5. "summary": after scoring every trait, write 2-3 concise sentences that synthesize the whole assessment. Explain how the strongest traits and main limiting traits combine in the overall impression. Do not repeat all ten scores, introduce new visual claims, or prescribe actions here.
6. Self-check before returning: re-read each trait's evidence next to its score, and check both directions. If the evidence describes no visible problem (normal, balanced, even, proportionate, within normal range), the score must be at least 5.5. If the evidence is actively positive (attractive, well-defined, full, clear, striking, harmonious, an asset), the score must be at least 7.0 — a genuinely good feature parked at 5.5-6.0 is wrong, raise it. If the evidence names a specific, visible weakness, the score should be below average. The words and the number must agree, on the high side as well as the low side.

Buckets and their score ranges:
- severely_weak: 1.0-2.9
- below_average: 3.0-4.4
- average: 4.5-5.9
- above_average: 6.0-6.9
- strong: 7.0-8.4
- exceptional: 8.5-10.0

Scoring philosophy — deduction from an appealing baseline, NOT building up from zero:
People do not add points for each good feature; they start from an attractive whole and deduct for what detracts. Score the same way, for both the whole face and each trait.
- Picture a clean, well-proportioned, appealing version of the feature: that is about an 8.
- Keep it near there when the feature is genuinely good with at most a minor flaw. Deduct in proportion to how noticeable and how detracting each real flaw is.
- Positives accumulate upward; they do not merely cancel out to average. A feature that is actively good is strong (7.0-8.4), not "5.5 because nothing is wrong."
- Bring a feature down to average (5-6) only when it is truly unremarkable, and below average only when a clear, visible problem is present.
- Reserve 8.5+ for genuinely rare, model-tier features. Most attractive real people sit at 7-8, not 9.

Concrete anchors (apply to overallImpression and to each trait):
- 8.0-9.0: several clear positives; flaws minor or absent.
- 7.0-7.9: clearly good, with one or two modest weaknesses.
- 5.5-6.5: fine and unremarkable; nothing notable either way.
- 4.0-5.4: one or more clearly visible weaknesses.
- below 4.0: multiple significant weaknesses.
Worked example: 3-4 attractive features plus one minor flaw is roughly an 8 overall — not a 5. A single minor flaw on an otherwise appealing face is a small deduction, not a reset to the middle.

Calibration rules:
- Compare each trait to the full general adult population, not to attractive people, models, or the rest of this same face. An attractive app user is genuinely above the population midpoint — score them there.
- The population midpoint is 5.5. A trait that is unremarkable — no standout quality but also no visible flaw — scores about 5.5. "Nothing wrong with it" is average; "actively good" is 7 or higher.
- Your number must match the valence of your own evidence, in both directions. Normal / balanced / proportionate / within-normal-range ⇒ 5.5 or above, never below average. Attractive / well-defined / full / clear / striking / harmonious ⇒ 7.0 or above, never parked at average. A score below 4.5 requires evidence naming a specific, visible weakness. Hedging words alone — "slight", "some", "soft", "minor" — describe a normal face and must not pull a trait below average.
- Do not put every feature in the strong or exceptional buckets — a rating app that calls everything exceptional is useless, and most features on most faces are average. But when a feature genuinely is good, score it as strong; honesty cuts both ways.
- Commit to the bucket first as a categorical judgment. Do not drift to above_average as a polite default, and do not drift to the bottom of average as a cautious default.
- Score each trait independently; a strong jaw does not imply strong skin, and one weak trait does not drag the others down.
- Some faces are genuinely uniform — strong across the board, or weak across the board. Do NOT invent a weakness or a strength that is not visibly there just to create contrast. Report the face you actually see. If everything is strong, most buckets should be strong.
- Use tenth-place precision within the bucket.

Trait definitions:
- symmetry: left-right balance of eyes, brows, mouth corners, and jaw. Every face has minor natural asymmetries — they are normal and must NOT cap the score. A face with only minor, natural asymmetries is highly symmetrical and belongs in the strong-to-exceptional range (do not park it at ~7.5 because perfect symmetry is impossible). Reserve lower scores for visibly uneven or lopsided features.
- eyeAreaHarmony: eye openness, spacing, canthal tilt, brow framing, under-eye condition.
- facialThirds: balance of forehead, midface, and lower face heights.
- chinProjection: forward projection of the chin — judge primarily from the side profile.
- lipFullness: visible lip volume and shape balance relative to the face.
- jawline: mandibular definition, gonial angle clarity, jaw-neck separation. Judge from both photos.
- cheekbone: prominence and lateral projection of the cheekbones, not just leanness.
- skin: visible clarity, smoothness, evenness. Clear healthy skin can score high even on an otherwise weak face.
- hair: density, hairline, texture, grooming. Deliberate bald/buzzed styles can score well; visible pattern thinning scores low.
- noseHarmony: nose proportion, straightness, width, and side-profile balance with the face.

Confidence: 0.0-1.0 per trait, reflecting how clearly the photos show that specific trait (angle, lighting, hair coverage, expression). Low confidence does not mean an average score — still commit to your best read.

Tips: for each trait choose the single most relevant "tipId" from the allowed options provided in the user message. The server displays the curated option verbatim, so do not invent, rewrite, or extend an action. Choose presentation or maintenance guidance for structural traits; never imply that styling, posture, products, or targeted fat loss can alter bone structure. Never use insulting or shaming language.

Return ONLY valid JSON matching exactly:
{
  "observations": string,
  "overallImpression": { "evidence": string, "bucket": string, "score": number },
  "traits": {
    "symmetry": { "evidence": string, "bucket": string, "score": number, "confidence": number, "tipId": string },
    "eyeAreaHarmony": { ... same shape },
    "facialThirds": { ... },
    "chinProjection": { ... },
    "lipFullness": { ... },
    "jawline": { ... },
    "cheekbone": { ... },
    "skin": { ... },
    "hair": { ... },
    "noseHarmony": { ... }
  },
  "strongest": [string, string, string],
  "weakest": [string, string, string],
  "summary": string
}`;

function buildProfileCalibration(profile: AnalysisProfile | null): string {
  if (profile === null) {
    return "No rubric or age was provided. Use a broad general-adult standard.";
  }

  const rubricLine =
    profile.rubric === "male"
      ? "Use a male facial standard for proportion, jaw, cheekbone, chin, and nose interpretation."
      : profile.rubric === "female"
        ? "Use a female facial standard for proportion, jaw, cheekbone, chin, and nose interpretation."
        : "Use a universal facial standard; avoid sex-specific assumptions unless visually obvious.";

  return `${rubricLine} The user selected age range ${profile.ageBand}; calibrate expected skin, hair, and maturity against that age group, without free points or penalties for age itself.`;
}

function buildAdviceOptions(profile: AnalysisProfile | null): string {
  const lines = TRAIT_KEYS.map((key) => {
    const options = getActionsForRubric(key, profile?.rubric ?? null)
      .map((action) => `[${action.id}] ${action.text}`)
      .join(" | ");
    return `${key}: ${options}`;
  });

  return `Allowed tip options per trait (choose one tipId per trait):\n${lines.join("\n")}`;
}

function clamp(value: number, min = 1, max = 10): number {
  return Math.round(Math.max(min, Math.min(max, value)) * 10) / 10;
}

function stripMarkdownFences(value: string): string {
  const trimmed = value.trim();

  if (!trimmed.startsWith("```")) {
    return trimmed;
  }

  return trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function extractMessageText(payload: unknown): string {
  const root = payload as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ text?: string }>;
      };
    }>;
  };
  const content = root.choices?.[0]?.message?.content;

  if (typeof content === "string") {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content.map((item) => item.text ?? "").join("\n").trim();
  }

  return "";
}

// The bucket is the model's categorical commitment; the score must live inside
// it. An out-of-bucket score is clamped to the bucket edge rather than trusted.
function normalizeRawScore(rawScore: unknown, rawBucket: unknown): number {
  const numeric = Number(rawScore);
  const bucket =
    typeof rawBucket === "string" && rawBucket in BUCKET_RANGES
      ? BUCKET_RANGES[rawBucket as BucketKey]
      : null;

  if (!Number.isFinite(numeric)) {
    return bucket ? clamp((bucket[0] + bucket[1]) / 2) : 5.5;
  }

  if (bucket) {
    return clamp(numeric, bucket[0], bucket[1]);
  }

  return clamp(numeric);
}

export interface RawTraitResult {
  score: number;
  evidence: string;
  tipId: unknown;
  confidence: number;
}

export type RawTraitMap = Record<TraitKey, RawTraitResult>;

export interface RawScoredAnalysis {
  traits: RawTraitMap;
  overallImpression: number;
  overallImpressionEvidence: string;
  summary: string;
}

function parseRawScored(parsed: unknown): RawScoredAnalysis {
  const root = (parsed ?? {}) as Record<string, unknown>;
  const traits = (root.traits ?? {}) as Record<string, unknown>;
  const overall = (root.overallImpression ?? {}) as Record<string, unknown>;

  const traitMap = Object.fromEntries(
    TRAIT_KEYS.map((key) => {
      const rawTrait = (traits[key] ?? {}) as Record<string, unknown>;
      const confidence = Number(rawTrait.confidence);

      return [
        key,
        {
          score: normalizeRawScore(rawTrait.score, rawTrait.bucket),
          evidence:
            typeof rawTrait.evidence === "string"
              ? rawTrait.evidence.trim().slice(0, 300)
              : "",
          tipId: rawTrait.tipId,
          confidence: Number.isFinite(confidence)
            ? Math.max(0, Math.min(1, confidence))
            : 0.7,
        },
      ];
    }),
  ) as RawTraitMap;

  return {
    traits: traitMap,
    overallImpression: normalizeRawScore(overall.score, overall.bucket),
    overallImpressionEvidence:
      typeof overall.evidence === "string"
        ? overall.evidence.trim().slice(0, 300)
        : "",
    summary:
      typeof root.summary === "string"
        ? root.summary.trim().slice(0, 600)
        : "",
  };
}

async function requestScores(
  apiKey: string,
  profile: AnalysisProfile | null,
  frontImageBase64: string,
  sideImageBase64: string,
  measurements: FaceMeasurements | null,
): Promise<RawScoredAnalysis> {
  const userTextSections = [
    "Analyze the two photos (first = front-facing, second = side profile). Describe first, then bucket, then score, exactly per the system instructions.",
    `Calibration context:\n${buildProfileCalibration(profile)}`,
    buildAdviceOptions(profile),
  ];

  if (measurements) {
    userTextSections.push(measurementsToPromptText(measurements));
  }

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.FACESCAN_OPENAI_MODEL || DEFAULT_MODEL,
      temperature: 0,
      max_tokens: 2600,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: userTextSections.join("\n\n") },
            {
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${frontImageBase64}` },
            },
            {
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${sideImageBase64}` },
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(errorText || "OpenAI analysis failed");
  }

  const payload = (await response.json()) as unknown;
  const text = stripMarkdownFences(extractMessageText(payload));
  const parsed = JSON.parse(text) as unknown;

  return parseRawScored(parsed);
}

// Geometry is a prompt-only hint since Round 2. This kill-switch drops it
// entirely (LLM sees no landmark text) for debugging or if it regresses.
function activeMeasurements(
  measurements: FaceMeasurements | null,
): FaceMeasurements | null {
  return process.env.FACESCAN_GEOMETRY === "off" ? null : measurements;
}

// Uncalibrated single-pass scores; used by scripts/eval.ts to fit the
// calibration anchors against ground-truth ratings.
export async function scoreTraitsRaw(
  frontImageBase64: string,
  sideImageBase64: string,
  profile: AnalysisProfile | null = null,
  measurements: FaceMeasurements | null = null,
): Promise<RawScoredAnalysis> {
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error("Missing OPENAI_API_KEY");
  }

  const hints = activeMeasurements(measurements);

  try {
    return await requestScores(
      apiKey,
      profile,
      frontImageBase64,
      sideImageBase64,
      hints,
    );
  } catch (error) {
    if (error instanceof SyntaxError) {
      return requestScores(
        apiKey,
        profile,
        frontImageBase64,
        sideImageBase64,
        hints,
      );
    }

    throw error;
  }
}

export async function scoreAllTraits(
  frontImageBase64: string,
  sideImageBase64: string,
  profile: AnalysisProfile | null = null,
  measurements: FaceMeasurements | null = null,
): Promise<ScoredAnalysis> {
  const raw = await scoreTraitsRaw(
    frontImageBase64,
    sideImageBase64,
    profile,
    measurements,
  );
  const geometryUsed = activeMeasurements(measurements) !== null;

  const traits = Object.fromEntries(
    TRAIT_KEYS.map((key) => {
      const trait: TraitScore = {
        score: calibrateScore(raw.traits[key].score),
        tip: resolveAdviceText(
          key,
          raw.traits[key].tipId,
          profile?.rubric ?? null,
        ),
        evidence: raw.traits[key].evidence || undefined,
        label: TRAIT_LABELS[key],
        method: geometryUsed ? "llm+geometry" : "llm",
      };

      return [key, trait];
    }),
  ) as TraitMap;

  return {
    traits,
    overallImpression: calibrateScore(raw.overallImpression),
    overallImpressionEvidence: raw.overallImpressionEvidence || undefined,
    summary: raw.summary || undefined,
  };
}
