"use client";

import {
  computeFrontMeasurements,
  type FaceMeasurements,
} from "@/lib/measurements";

// Lazy MediaPipe FaceLandmarker wrapper. Runs only in the browser, loads WASM
// and the model from CDN on first use, and fails soft: any error returns null
// and the scan proceeds LLM-only.

// Keep in sync with the @mediapipe/tasks-vision version in package.json — the
// CDN WASM must match the bundled JS.
const TASKS_VISION_VERSION = "0.10.35";
const WASM_BASE_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

type FaceLandmarkerInstance = {
  detect: (image: HTMLImageElement) => {
    faceLandmarks?: Array<Array<{ x: number; y: number; z: number }>>;
  };
};

export type Point2D = { x: number; y: number };

// Raw front-photo face data. `landmarks`/`connections` drive the scan overlay;
// `measurements` feeds scoring. Any field may be null if detection fails.
export interface FrontFaceData {
  measurements: FaceMeasurements | null;
  landmarks: Point2D[] | null;
  connections: Array<[number, number]> | null;
}

let landmarkerPromise: Promise<FaceLandmarkerInstance> | null = null;
// The face-mesh tesselation (edge list) is static; captured once the module
// loads so the overlay can draw the wireframe without a second import.
let tesselation: Array<[number, number]> | null = null;

async function getLandmarker(): Promise<FaceLandmarkerInstance> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const visionModule = await import("@mediapipe/tasks-vision");
      const { FilesetResolver, FaceLandmarker } = visionModule;

      if (!tesselation) {
        const raw = (
          FaceLandmarker as unknown as {
            FACE_LANDMARKS_TESSELATION?: Array<{ start: number; end: number }>;
          }
        ).FACE_LANDMARKS_TESSELATION;

        if (Array.isArray(raw)) {
          tesselation = raw.map((c) => [c.start, c.end] as [number, number]);
        }
      }

      const vision = await FilesetResolver.forVisionTasks(WASM_BASE_URL);

      return FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_URL },
        runningMode: "IMAGE",
        numFaces: 2,
      });
    })();

    landmarkerPromise.catch(() => {
      landmarkerPromise = null;
    });
  }

  return landmarkerPromise;
}

function loadImageFromBase64(base64: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Image decode failed"));
    image.src = `data:image/jpeg;base64,${base64}`;
  });
}

// Single detect pass that yields both the raw landmark mesh (for the scan
// overlay) and the derived measurements (for scoring).
export async function extractFrontFace(
  frontBase64: string,
): Promise<FrontFaceData> {
  try {
    const [landmarker, image] = await Promise.all([
      getLandmarker(),
      loadImageFromBase64(frontBase64),
    ]);
    const result = landmarker.detect(image);
    const raw = result.faceLandmarks?.[0];

    if (!raw || raw.length === 0 || result.faceLandmarks?.length !== 1) {
      return { measurements: null, landmarks: null, connections: null };
    }

    return {
      measurements: computeFrontMeasurements(raw, image.naturalWidth, image.naturalHeight),
      landmarks: raw.map((p) => ({ x: p.x, y: p.y })),
      connections: tesselation,
    };
  } catch {
    return { measurements: null, landmarks: null, connections: null };
  }
}

export async function extractFrontMeasurements(
  frontBase64: string,
): Promise<FaceMeasurements | null> {
  return (await extractFrontFace(frontBase64)).measurements;
}
