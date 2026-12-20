// The overlay uses normalized coordinates. Only measurements use image pixels.
// Version 2 excludes old clients whose angles depended on the canvas aspect ratio.
export interface FaceMeasurements {
  version: 2;
  rollDegrees: number;
  yawImbalance: number;
  canthalTiltDegrees: number;
  noseWidthRatio: number;
  proportions?: FrontProportions;
}

export interface FrontProportions {
  eyeOpening: number;
  jawToCheek: number;
  midToLower: number;
  eyeToFace: number;
}

type Point = { x: number; y: number };

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function sanitizeProportions(input: unknown): FrontProportions | undefined {
  if (!input || typeof input !== "object") return;
  const { eyeOpening, jawToCheek, midToLower, eyeToFace } =
    input as FrontProportions;
  const values = [eyeOpening, jawToCheek, midToLower, eyeToFace];
  if (!values.every((x) => Number.isFinite(x) && x > 0 && x < 2)) return;
  return { eyeOpening, jawToCheek, midToLower, eyeToFace };
}

// Only accept well-aligned front views. A rejected measurement still allows
// a visual review. Never include client-supplied prose or population estimates.
export function sanitizeMeasurements(input: unknown): FaceMeasurements | null {
  if (!input || typeof input !== "object") return null;
  const m = input as Partial<FaceMeasurements>;
  const { rollDegrees, yawImbalance, canthalTiltDegrees, noseWidthRatio } = m;
  if (
    m.version !== 2 ||
    typeof rollDegrees !== "number" ||
    !Number.isFinite(rollDegrees) ||
    typeof yawImbalance !== "number" ||
    !Number.isFinite(yawImbalance) ||
    typeof canthalTiltDegrees !== "number" ||
    !Number.isFinite(canthalTiltDegrees) ||
    typeof noseWidthRatio !== "number" ||
    !Number.isFinite(noseWidthRatio) ||
    Math.abs(rollDegrees) > 12 ||
    yawImbalance < 0 ||
    yawImbalance > 0.18 ||
    Math.abs(canthalTiltDegrees) > 30 ||
    noseWidthRatio < 0.2 ||
    noseWidthRatio > 1
  ) {
    return null;
  }

  const proportions = sanitizeProportions(m.proportions);
  return {
    ...(proportions && { proportions }),
    version: 2,
    rollDegrees: Number(rollDegrees.toFixed(1)),
    yawImbalance: Number(yawImbalance.toFixed(3)),
    canthalTiltDegrees: Number(canthalTiltDegrees.toFixed(1)),
    noseWidthRatio: Number(noseWidthRatio.toFixed(3)),
  };
}

export function computeFrontMeasurements(
  landmarks: readonly Point[],
  width: number,
  height: number,
): FaceMeasurements | null {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !Array.isArray(landmarks) ||
    landmarks.length < 468
  )
    return null;

  const indices = [33, 133, 263, 362, 1, 234, 454, 129, 358];
  for (const index of indices) {
    const point = landmarks[index];
    if (
      !point ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0 ||
      point.x > 1 ||
      point.y < 0 ||
      point.y > 1
    )
      return null;
  }

  const [outerR, innerR, outerL, innerL, tip, edgeR, edgeL, alaR, alaL] =
    indices.map((index) => ({
      x: landmarks[index].x * width,
      y: landmarks[index].y * height,
    }));

  const right = midpoint(outerR, innerR);
  const left = midpoint(outerL, innerL);
  const eyeSpacing = distance(right, left);
  const rightSpan = distance(tip, edgeR);
  const leftSpan = distance(tip, edgeL);
  if (eyeSpacing < 1 || rightSpan < 1 || leftSpan < 1) return null;

  // Project each eye into a frame with the interocular axis horizontal.
  // The image y-axis points down, so a higher outer corner has positive tilt.
  const cos = (left.x - right.x) / eyeSpacing;
  const sin = (left.y - right.y) / eyeSpacing;
  function tilt(outer: Point, inner: Point): number {
    const dx = inner.x - outer.x;
    const dy = inner.y - outer.y;
    const span = Math.abs(dx * cos + dy * sin);
    if (span < 1) return NaN;
    return (Math.atan2(dy * cos - dx * sin, span) * 180) / Math.PI;
  }

  // A missing extra landmark disables only the optional ranking correction.
  function span(i: number, j: number) {
    const a = landmarks[i];
    const b = landmarks[j];
    if (
      !a ||
      !b ||
      ![a.x, a.y, b.x, b.y].every((v) => v >= 0 && v <= 1 && Number.isFinite(v))
    ) {
      return NaN;
    }
    return Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
  }
  const cheekWidth = span(234, 454);
  const proportions = {
    eyeOpening: (span(159, 145) + span(386, 374)) / (2 * eyeSpacing),
    jawToCheek: span(172, 397) / cheekWidth,
    midToLower: span(168, 2) / span(2, 152),
    eyeToFace: (span(33, 133) + span(263, 362)) / (2 * cheekWidth),
  };

  return sanitizeMeasurements({
    proportions,
    version: 2,
    rollDegrees: (Math.atan2(sin, cos) * 180) / Math.PI,
    yawImbalance: Math.abs(Math.log(rightSpan / leftSpan)),
    canthalTiltDegrees: (tilt(outerR, innerR) + tilt(outerL, innerL)) / 2,
    noseWidthRatio: distance(alaR, alaL) / eyeSpacing,
  });
}

export function measurementsToPromptText(m: FaceMeasurements): string {
  return [
    "Optional estimates from the front view after correcting for roll:",
    `Mean outer eye corner tilt: ${m.canthalTiltDegrees} degrees (positive = higher outside).`,
    `Nose width divided by eye-center spacing: ${m.noseWidthRatio}.`,
    "Use only as context for the eye area and nose. Neither value has a preferred target. Ignore any estimate that conflicts with the photos. Never quote these numbers.",
  ].join("\n");
}
