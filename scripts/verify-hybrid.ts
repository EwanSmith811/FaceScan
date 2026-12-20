import assert from "node:assert/strict";
import { loadEnvConfig } from "@next/env";
import { encode } from "../lib/hybrid/encoder";
import { predict } from "../lib/hybrid/predict";

loadEnvConfig(process.cwd());

// Exercise the real production artifacts, without photos or API requests.
// Catch a wrong encoder, token layout or sealed model before promotion.
async function verify() {
  if (!process.env.FACESCAN_HYBRID_KEY) return;
  const rgb = Buffer.alloc(224 * 224 * 3);
  for (let i = 0; i < rgb.length; i++) {
    rgb[i] = (Math.floor(i / 672) * 17 + i * 11) % 256;
  }
  const embedding = await encode(rgb);
  assert.equal(embedding.length, 1536);
  assert(
    Math.abs(Math.hypot(...Array.from(embedding)) - 3.05433) < 0.03,
    "Unexpected encoder output",
  );
  const x = new Float32Array(2498);
  x.set(embedding);
  assert(
    Math.abs(predict(x, 6.1) - 6.54082) < 0.05,
    "Unexpected regression output",
  );
  console.log("Hybrid v3 inference check passed");
}

verify().catch((error) => {
  console.error("Hybrid inference check failed", error.name, error.message);
  process.exitCode = 1;
});
