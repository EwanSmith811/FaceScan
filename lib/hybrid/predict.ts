import { createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const EMBEDDING = 1536;
const INPUT = 2498;
const HIDDEN = 96;
const clamp = (x: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, x));

// Coordinates are in image pixels. The training order is 1536 image features,
// 468 eye-centered xy pairs, then 26 distances, offsets and ratios.
export function features(
  points: Float64Array,
  image: Float32Array,
): Float32Array {
  if (points.length !== 936 || image.length !== EMBEDDING)
    throw new Error("Invalid dimensions");
  const x = new Float32Array(INPUT);
  x.set(image);
  const p = x.subarray(EMBEDDING, EMBEDDING + 936);
  const mid = (i: number, j: number, k: number) =>
    (points[2 * i + k] + points[2 * j + k]) / 2;
  const leftX = mid(33, 133, 0),
    leftY = mid(33, 133, 1);
  const dx = mid(263, 362, 0) - leftX,
    dy = mid(263, 362, 1) - leftY;
  const scale = dx * dx + dy * dy;
  if (dx < 1) throw new Error("Degenerate geometry");
  for (let i = 0; i < p.length; i += 2) {
    const u = points[i] - leftX - dx / 2,
      v = points[i + 1] - leftY - dy / 2;
    p[i] = (u * dx + v * dy) / scale;
    p[i + 1] = (v * dx - u * dy) / scale;
  }
  const y = (i: number) => p[2 * i + 1];
  const d = (i: number, j: number) =>
    Math.hypot(p[2 * i] - p[2 * j], y(i) - y(j));
  const eyes = (d(33, 133) + d(263, 362)) / 2;
  const lids = (d(159, 145) + d(386, 374)) / 2;
  const width = d(234, 454),
    mouth = d(61, 291),
    lips = d(0, 13) + d(14, 17);
  x.set(
    [
      eyes,
      lids,
      (d(105, 159) + d(334, 386)) / 2,
      d(129, 358),
      d(168, 2),
      (y(133) - y(33) + y(362) - y(263)) / 2,
      d(172, 397),
      mouth,
      width,
      d(10, 152),
      d(172, 397) / width,
      d(17, 152),
      d(2, 152),
      d(168, 2) / d(2, 152),
      lips,
      d(2, 0),
      d(13, 14),
      (y(13) + y(14) - y(61) - y(291)) / 2,
      lips / mouth,
      d(10, 152) / width,
      d(168, 2) / width,
      eyes / width,
      lids / eyes,
      1 / width,
      (y(13) + y(14)) / 2,
      d(129, 358) / mouth,
    ],
    EMBEDDING + p.length,
  );
  if (!x.every(Number.isFinite)) throw new Error("Invalid features");
  return x;
}

// The two ensembles have separate standardizers and three independently
// fitted SiLU heads each. Keep this layout in sync with pack-hybrid.py.
function unpack(data: Float32Array) {
  let at = 0;
  const take = (n: number) => data.subarray(at, (at += n));
  const direction = take(EMBEDDING),
    lo = data[at++],
    hi = data[at++];
  function ensemble() {
    const mu = take(INPUT),
      sd = take(INPUT);
    const networks = Array.from({ length: 3 }, () => ({
      W: take(INPUT * HIDDEN),
      b: take(HIDDEN),
      v: take(HIDDEN),
      c: data[at++],
      mean: data[at++],
      scale: data[at++],
    }));
    return (x: Float32Array) => {
      const z = x.map((value, j) => clamp((value - mu[j]) / sd[j], -4, 4));
      let total = 0;
      for (const { W, b, v, c, mean, scale } of networks) {
        const h = new Float64Array(b);
        for (let i = 0; i < INPUT; i++) {
          for (let j = 0; j < HIDDEN; j++) h[j] += z[i] * W[i * HIDDEN + j];
        }
        let output = c;
        for (let j = 0; j < HIDDEN; j++) {
          output += (v[j] * h[j]) / (1 + Math.exp(-clamp(h[j], -30, 30)));
        }
        total += output * scale + mean;
      }
      return clamp(total / networks.length, 1, 10);
    };
  }
  const specialist = ensemble(),
    pooled = ensemble();
  if (at !== data.length || hi <= lo) throw new Error("Invalid hybrid model");
  return (x: Float32Array, luna: number) => {
    let dot = 0,
      norm = 0;
    for (let i = 0; i < EMBEDDING; i++) {
      dot += x[i] * direction[i];
      norm += x[i] * x[i];
    }
    if (!norm) throw new Error("Empty embedding");
    const t = clamp((dot / Math.sqrt(norm) - lo) / (hi - lo), 0, 1);
    return blend(luna, specialist(x), pooled(x), t * t * (3 - 2 * t));
  };
}

export function blend(
  luna: number,
  specialist: number,
  pooled: number,
  studio: number,
) {
  const a = (1 - studio) * 0.85 * 0.5;
  const b = a + studio * 0.5;
  const score = (1 - a - b) * luna + a * specialist + b * pooled;
  if (!Number.isFinite(score)) throw new Error("Invalid prediction");
  return score;
}

let cached: ReturnType<typeof unpack> | undefined;
export function predict(x: Float32Array, luna: number) {
  if (!cached) {
    const buffer = readFileSync(join(process.cwd(), "models", "hybrid-v2.enc"));
    const key = Buffer.from(process.env.FACESCAN_HYBRID_KEY || "", "base64");
    const dec = createDecipheriv("aes-256-gcm", key, buffer.subarray(0, 12));
    dec.setAAD(Buffer.from("facescan-hybrid-v2"));
    dec.setAuthTag(buffer.subarray(-16));
    const raw = Buffer.concat([
      dec.update(buffer.subarray(12, -16)),
      dec.final(),
    ]);
    cached = unpack(
      new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4),
    );
  }
  return cached(x, luna);
}
