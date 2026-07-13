import calibrationData from "@/lib/calibration-anchors.json";

// Raw LLM scores cluster in a narrow band (~6.0-6.8 for most faces). This map
// stretches that band onto an honest population scale where 5.5 is average.
// The anchors ship with informed defaults and should be refit from real data
// via `npx tsx scripts/eval.ts --emit-calibration` once a calibration set exists.

export const CALIBRATION_TARGET = calibrationData.target;

const ANCHORS: Array<[number, number]> = (
  calibrationData.anchors as Array<[number, number]>
)
  .slice()
  .sort((a, b) => a[0] - b[0]);

function clamp(value: number, min = 1, max = 10): number {
  return Math.round(Math.max(min, Math.min(max, value)) * 10) / 10;
}

export function calibrateScore(raw: number): number {
  if (!Number.isFinite(raw) || ANCHORS.length === 0) {
    return clamp(raw);
  }

  const bounded = Math.max(ANCHORS[0][0], Math.min(ANCHORS[ANCHORS.length - 1][0], raw));

  for (let i = 1; i < ANCHORS.length; i += 1) {
    const [rawHigh, calHigh] = ANCHORS[i];

    if (bounded <= rawHigh) {
      const [rawLow, calLow] = ANCHORS[i - 1];
      const span = rawHigh - rawLow;
      const t = span === 0 ? 0 : (bounded - rawLow) / span;
      return clamp(calLow + t * (calHigh - calLow));
    }
  }

  return clamp(ANCHORS[ANCHORS.length - 1][1]);
}
