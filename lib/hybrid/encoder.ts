import { join } from "node:path";
import type { InferenceSession } from "onnxruntime-node";
import { features, predict } from "./predict";

const CROP = 350,
  SIDE = 224,
  AREA = SIDE * SIDE,
  WIDTH = 768,
  PATCHES = (SIDE / 16) ** 2,
  TOKENS = PATCHES + 1;

// Only the existing detector's normalized x,y pairs are accepted. Never
// accept a model score or an embedding supplied by the browser.
export function pixels(input: unknown, width: number, height: number) {
  if (!Array.isArray(input) || input.length !== 936)
    throw new Error("Missing landmarks");
  const points = new Float64Array(936);
  for (let i = 0; i < points.length; i++) {
    const value = input[i];
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < -0.1 ||
      value > 1.1
    ) {
      throw new Error("Invalid landmark");
    }
    points[i] = value * (i % 2 === 0 ? width : height);
  }
  return points;
}

function reflect(n: number, size: number) {
  const period = 2 * (size - 1);
  const r = Math.abs(n) % period;
  return Math.min(r, period - r);
}

function cubic(a: number, b: number, c: number, d: number, t: number) {
  return b + t * (c - a + t * (2 * a - 2 * b + c - d + t * (b - a - c + d)));
}

// Match the research crop: the outer eye corners span 39% of the square
// at 43.5% height. Inverse sampling preserves the source aspect ratio.
export function align(rgb: Buffer, w: number, h: number, p: Float64Array) {
  const dx = (p[526] - p[66]) / 0.39,
    dy = (p[527] - p[67]) / 0.39;
  const x0 = (p[66] + p[526]) / 2 - 0.5 * dx + 0.435 * dy;
  const y0 = (p[67] + p[527]) / 2 - 0.435 * dx - 0.5 * dy;
  if (dx < 1 / 0.39 || w < 4 || h < 4 || rgb.length !== w * h * 3)
    throw new Error("Invalid crop");
  for (const u of [0, 1])
    for (const v of [0, 1]) {
      const x = x0 + u * dx - v * dy,
        y = y0 + u * dy + v * dx;
      if (x < 3 - w || y < 3 - h || x > 2 * w - 3 || y > 2 * h - 3)
        throw new Error("Face out of bounds");
    }
  const out = Buffer.alloc(CROP * CROP * 3);
  const xs = new Int32Array(4),
    ys = new Int32Array(4);
  const rows = new Float64Array(4);
  for (let j = 0; j < CROP; j++) {
    for (let i = 0; i < CROP; i++) {
      const x = x0 + ((i + 0.5) * dx - (j + 0.5) * dy) / CROP - 0.5;
      const y = y0 + ((i + 0.5) * dy + (j + 0.5) * dx) / CROP - 0.5;
      const ix = Math.floor(x),
        iy = Math.floor(y);
      for (let k = 0; k < 4; k++) {
        xs[k] = 3 * reflect(ix + k - 1, w);
        ys[k] = 3 * w * reflect(iy + k - 1, h);
      }
      for (let c = 0; c < 3; c++) {
        for (let k = 0; k < 4; k++) {
          const offset = ys[k] + c;
          rows[k] = cubic(
            rgb[offset + xs[0]],
            rgb[offset + xs[1]],
            rgb[offset + xs[2]],
            rgb[offset + xs[3]],
            x - ix,
          );
        }
        const sample = cubic(rows[0], rows[1], rows[2], rows[3], y - iy);
        out[3 * (j * CROP + i) + c] = Math.max(0, Math.min(255, sample));
      }
    }
  }
  return out;
}

let session: Promise<InferenceSession> | undefined;

export async function encode(rgb: Buffer) {
  if (rgb.length !== 3 * AREA) throw new Error("Invalid encoder input");
  const ort = await import("onnxruntime-node");
  if (!session) {
    session = ort.InferenceSession.create(
      join(process.cwd(), "models", "farl.onnx"),
      {
        executionProviders: ["cpu"],
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
        enableCpuMemArena: false,
        enableMemPattern: false,
        logSeverityLevel: 3,
      },
    ).catch((error) => {
      session = undefined;
      throw error;
    });
  }
  const model = await session;
  const input = new Float32Array(6 * AREA);
  for (let c = 0; c < 3; c++) {
    const mean = [0.48145466, 0.4578275, 0.40821073][c],
      sd = [0.26862954, 0.26130258, 0.27577711][c];
    for (let j = 0; j < AREA; j++) {
      const value = (rgb[3 * j + c] / 255 - mean) / sd;
      input[c * AREA + j] = value;
      input[(3 + c) * AREA + j + SIDE - 1 - 2 * (j % SIDE)] = value;
    }
  }
  const tensor = new ort.Tensor("float32", input, [2, 3, SIDE, SIDE]);
  const { last_hidden_state: output } = await model.run(
    { pixel_values: tensor },
    ["last_hidden_state"],
  );
  if (
    output.type !== "float32" ||
    output.dims.join() !== `2,${TOKENS},${WIDTH}`
  )
    throw new Error("Unexpected encoder output");
  const data = output.data as Float32Array;
  const vector = new Float32Array(WIDTH * 2);
  // Average both views, keeping the CLS token and pooled patch tokens separate.
  for (let view = 0; view < 2; view++) {
    const start = view * TOKENS * WIDTH;
    for (let k = 0; k < WIDTH; k++) vector[k] += data[start + k] / 2;
    for (let token = 1; token <= PATCHES; token++) {
      for (let k = 0; k < WIDTH; k++)
        vector[WIDTH + k] += data[start + token * WIDTH + k] / (2 * PATCHES);
    }
  }
  return vector;
}

export async function hybridScore(front: string, mesh: unknown, luna: number) {
  const sharp = (await import("sharp")).default;
  const { data, info } = await sharp(Buffer.from(front, "base64"), {
    limitInputPixels: 1600 * 1600,
  })
    .rotate()
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const points = pixels(mesh, info.width, info.height);
  const crop = align(data, info.width, info.height, points);
  const rgb = await sharp(crop, {
    raw: { width: CROP, height: CROP, channels: 3 },
  })
    .resize(SIDE, SIDE, { kernel: "cubic" })
    .raw()
    .toBuffer();
  return predict(features(points, await encode(rgb)), luna);
}
