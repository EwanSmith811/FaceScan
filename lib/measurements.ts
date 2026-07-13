// Pose-normalized facial measurements from MediaPipe FaceLandmarker landmarks
// (front photo only — landmark quality degrades badly past ~30° yaw, so the
// side profile is never measured geometrically).
//
// Round 2 posture: geometry is a *noisy hint for the LLM prompt only*. It no
// longer applies any numeric score adjustment. The first version double-counted
// a single bad signal (prompt + numeric) and included hair-occluded contour
// landmarks that misread a symmetric face as asymmetric. Rules now:
// - Only measure features MediaPipe tracks reliably: eye corners, brows, mouth
//   corners, nose tip/alae. No face-oval/jaw contour points (they land on hair).
// - Normalize by interocular distance and the face's own midline, never the frame.
// - Roll-correct first; gate on pose; cap |z| tightly.
// - Inject as evidence the model can overrule with its eyes — never as a verdict.

export type PoseQuality = "good" | "marginal" | "poor";

export interface MeasurementItem {
  key: string;
  label: string;
  value: number;
  unit: string;
  // Oriented so positive = better than the population norm for this measure.
  zScore: number;
  interpretation: string;
}

export interface FaceMeasurements {
  poseQuality: PoseQuality;
  rollDegrees: number;
  yawImbalance: number;
  items: MeasurementItem[];
}

export interface LandmarkPoint {
  x: number;
  y: number;
  z: number;
}

// Only well-tracked, hair-independent pairs. Face-oval and jaw contour pairs
// were removed in Round 2 — they sit on the hairline and produced false
// asymmetry on long-haired subjects.
const SYMMETRY_PAIRS: Array<[number, number]> = [
  [33, 263], // outer eye corners
  [133, 362], // inner eye corners
  [61, 291], // mouth corners
  [70, 300], // brow heads
];

// Midline reference from nasal-bridge / nose landmarks only. These stay on the
// true facial midline and are not shifted by hair, unlike forehead-top (10) or
// chin (152), which the previous version used.
const MIDLINE_INDICES = [168, 6, 4, 1, 2];

// Landmark-space population estimates, deliberately widened in Round 2 so
// ordinary landmark noise no longer saturates the cap. Refit from the eval set.
const NORMS = {
  symmetryDeviation: { mean: 0.02, sd: 0.025 },
  canthalTiltDegrees: { mean: 4, sd: 3 },
  // Alar width relative to inter-eye-center distance; two-sided deviation.
  noseWidth: { idealRatio: 0.55, deviationMean: 0.06, deviationSd: 0.05 },
};

// Tightened from 2.5: geometry is only a hint now, so it should never scream.
const Z_CAP = 1.5;

function capZ(z: number): number {
  return Math.max(-Z_CAP, Math.min(Z_CAP, z));
}

function distance(a: LandmarkPoint, b: LandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: LandmarkPoint, b: LandmarkPoint): LandmarkPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
}

function rotatePoint(
  point: LandmarkPoint,
  center: LandmarkPoint,
  radians: number,
): LandmarkPoint {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;

  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
    z: point.z,
  };
}

function describeZ(z: number, betterWord: string, worseWord: string): string {
  if (z >= 1) return `clearly ${betterWord} than average`;
  if (z >= 0.35) return `somewhat ${betterWord} than average`;
  if (z > -0.35) return "close to the population average";
  if (z > -1) return `somewhat ${worseWord} than average`;
  return `clearly ${worseWord} than average`;
}

export function computeFrontMeasurements(
  landmarks: LandmarkPoint[],
): FaceMeasurements | null {
  if (!Array.isArray(landmarks) || landmarks.length < 468) {
    return null;
  }

  const rightEyeCenter = midpoint(landmarks[33], landmarks[133]);
  const leftEyeCenter = midpoint(landmarks[263], landmarks[362]);
  const rollRadians = Math.atan2(
    leftEyeCenter.y - rightEyeCenter.y,
    leftEyeCenter.x - rightEyeCenter.x,
  );
  const rollDegrees = (rollRadians * 180) / Math.PI;
  const rotationCenter = midpoint(rightEyeCenter, leftEyeCenter);
  const aligned = landmarks.map((point) =>
    rotatePoint(point, rotationCenter, -rollRadians),
  );

  const interocular = distance(
    midpoint(aligned[33], aligned[133]),
    midpoint(aligned[263], aligned[362]),
  );

  if (interocular < 1e-6) {
    return null;
  }

  // Yaw proxy: nose tip should sit equidistant from both face edges head-on.
  const noseToRight = distance(aligned[1], aligned[234]);
  const noseToLeft = distance(aligned[1], aligned[454]);
  const yawImbalance =
    noseToLeft < 1e-6
      ? 1
      : Math.abs(Math.log(Math.max(noseToRight, 1e-6) / noseToLeft));

  let poseQuality: PoseQuality = "good";
  if (yawImbalance > 0.18 || Math.abs(rollDegrees) > 12) {
    poseQuality = "marginal";
  }
  if (yawImbalance > 0.35 || Math.abs(rollDegrees) > 20) {
    poseQuality = "poor";
  }

  const midlineX =
    MIDLINE_INDICES.reduce((sum, index) => sum + aligned[index].x, 0) /
    MIDLINE_INDICES.length;

  // Symmetry: mirrored pairs should straddle the midline (horizontal) and match
  // in height (vertical), normalized by interocular distance.
  const symmetryDeviation =
    SYMMETRY_PAIRS.reduce((sum, [rightIndex, leftIndex]) => {
      const horizontal = Math.abs(
        (aligned[rightIndex].x + aligned[leftIndex].x) / 2 - midlineX,
      );
      const vertical =
        Math.abs(aligned[rightIndex].y - aligned[leftIndex].y) * 0.5;
      return sum + (horizontal + vertical) / interocular;
    }, 0) / SYMMETRY_PAIRS.length;
  const symmetryZ = capZ(
    (NORMS.symmetryDeviation.mean - symmetryDeviation) /
      NORMS.symmetryDeviation.sd,
  );

  // Canthal tilt: positive when the outer corner sits above the inner corner.
  const tiltOf = (outer: LandmarkPoint, inner: LandmarkPoint): number =>
    (Math.atan2(inner.y - outer.y, Math.abs(outer.x - inner.x)) * 180) /
    Math.PI;
  const canthalTilt =
    (tiltOf(aligned[33], aligned[133]) + tiltOf(aligned[263], aligned[362])) /
    2;
  const canthalZ = capZ(
    (canthalTilt - NORMS.canthalTiltDegrees.mean) / NORMS.canthalTiltDegrees.sd,
  );

  // Nose width relative to inter-eye-center distance (hair-independent). Both
  // too-wide and too-narrow are penalized: score deviation from the norm ratio.
  const noseWidthRatio = distance(aligned[129], aligned[358]) / interocular;
  const noseDeviation = Math.abs(noseWidthRatio - NORMS.noseWidth.idealRatio);
  const noseZ = capZ(
    (NORMS.noseWidth.deviationMean - noseDeviation) / NORMS.noseWidth.deviationSd,
  );

  return {
    poseQuality,
    rollDegrees: Math.round(rollDegrees * 10) / 10,
    yawImbalance: Math.round(yawImbalance * 1000) / 1000,
    items: [
      {
        key: "symmetry",
        label: "Bilateral symmetry deviation (eyes, brows, mouth)",
        value: Math.round(symmetryDeviation * 1000) / 1000,
        unit: "interocular units",
        zScore: Math.round(symmetryZ * 100) / 100,
        interpretation: describeZ(symmetryZ, "more symmetric", "less symmetric"),
      },
      {
        key: "canthalTilt",
        label: "Canthal tilt",
        value: Math.round(canthalTilt * 10) / 10,
        unit: "degrees",
        zScore: Math.round(canthalZ * 100) / 100,
        interpretation: describeZ(canthalZ, "more positive tilt", "flatter or negative tilt"),
      },
      {
        key: "noseWidth",
        label: "Nose width vs eye spacing",
        value: Math.round(noseWidthRatio * 1000) / 1000,
        unit: "ratio (typical ~0.55)",
        zScore: Math.round(noseZ * 100) / 100,
        interpretation: describeZ(noseZ, "closer to typical proportion", "further from typical proportion"),
      },
    ],
  };
}

export function measurementsToPromptText(
  measurements: FaceMeasurements,
): string {
  // The symmetry landmark metric is the least reliable of the three (most
  // sensitive to slight head turn and hair) and has repeatedly misread visibly
  // symmetric faces, softly anchoring the LLM's symmetry score below its own
  // visual read. The model judges symmetry better by eye, so it is not injected.
  const lines = measurements.items
    .filter((item) => item.key !== "symmetry")
    .map(
      (item) =>
        `- ${item.label}: ${item.value} ${item.unit} (z=${item.zScore >= 0 ? "+" : ""}${item.zScore}, ${item.interpretation})`,
    );

  return [
    `Optional landmark hints from the front photo (pose quality: ${measurements.poseQuality}, roll ${measurements.rollDegrees}°):`,
    ...lines,
    "These come from an automatic landmark model that is unreliable when hair covers the face edges, when the head is turned, or in soft lighting. They are weak hints, not measurements. If a hint contradicts what you clearly see, trust your eyes and disregard the hint — do not lower a score just because a hint is negative. Never cite these numbers as the reason for a score.",
  ].join("\n");
}

// Server-side sanitizer for client-supplied measurements. Client geometry is
// convenience, not trust: values are clamped and, since Round 2, they only ever
// reach the prompt as text — they carry no numeric scoring power.
export function sanitizeMeasurements(input: unknown): FaceMeasurements | null {
  if (input === null || typeof input !== "object") {
    return null;
  }

  const raw = input as Record<string, unknown>;
  const poseQuality = raw.poseQuality;

  if (
    poseQuality !== "good" &&
    poseQuality !== "marginal" &&
    poseQuality !== "poor"
  ) {
    return null;
  }

  const rollDegrees = Number(raw.rollDegrees);
  const yawImbalance = Number(raw.yawImbalance);

  if (!Number.isFinite(rollDegrees) || !Number.isFinite(yawImbalance)) {
    return null;
  }

  if (!Array.isArray(raw.items) || raw.items.length > 8) {
    return null;
  }

  const items: MeasurementItem[] = [];

  for (const entry of raw.items) {
    if (entry === null || typeof entry !== "object") {
      return null;
    }

    const item = entry as Record<string, unknown>;
    const value = Number(item.value);
    const zScore = Number(item.zScore);

    if (
      typeof item.key !== "string" ||
      typeof item.label !== "string" ||
      typeof item.unit !== "string" ||
      typeof item.interpretation !== "string" ||
      !Number.isFinite(value) ||
      !Number.isFinite(zScore)
    ) {
      return null;
    }

    items.push({
      key: item.key.slice(0, 40),
      label: item.label.slice(0, 80),
      value: Math.max(-1000, Math.min(1000, value)),
      unit: item.unit.slice(0, 40),
      zScore: capZ(zScore),
      interpretation: item.interpretation.slice(0, 120),
    });
  }

  return {
    poseQuality,
    rollDegrees: Math.max(-180, Math.min(180, rollDegrees)),
    yawImbalance: Math.max(0, Math.min(10, yawImbalance)),
    items,
  };
}
