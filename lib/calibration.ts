import calibration from "@/lib/calibration-anchors.json";

const { anchors } = calibration;

// The app has a gentle lower end. Increasing the underlying rating can never
// decrease the displayed score. Round only at the display boundary.
export function calibrateScore(raw: number): number {
  if (!Number.isFinite(raw)) throw new Error("Missing score");
  const bounded = Math.max(1, Math.min(10, raw));
  for (let i = 1; i < anchors.length; i++) {
    const [upper, high] = anchors[i];
    if (bounded <= upper) {
      const [lower, low] = anchors[i - 1];
      const value = low + (high - low) * ((bounded - lower) / (upper - lower));
      return Math.round((value + 1e-10) * 10) / 10;
    }
  }
  throw new Error("Incomplete score scale");
}
