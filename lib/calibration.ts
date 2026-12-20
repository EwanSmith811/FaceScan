import { rawComposite } from "@/lib/merge-results";

// Server output only. Never feed displayed scores back into the predictor.
export function displayScore(raw: number): number {
  if (!Number.isFinite(raw)) throw new Error("Missing score");
  const offset = Number(process.env.FACESCAN_DISPLAY_OFFSET ?? 0);
  if (!Number.isFinite(offset) || Math.abs(offset) > 1) {
    throw new Error("Invalid display configuration");
  }
  const score = Math.min(10, Math.max(1, raw + offset));
  return Math.round((score + 1e-10) * 10) / 10;
}

export function computeComposite(...args: Parameters<typeof rawComposite>): number {
  return displayScore(rawComposite(...args));
}
