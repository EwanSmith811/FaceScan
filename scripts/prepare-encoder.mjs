// Download the public encoder once at build time. Scans never contact the model host.
import { createHash } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { pipeline } from "node:stream/promises";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());
const path = "models/dino.onnx";
const url =
  "https://huggingface.co/onnx-community/dinov2-base/resolve/31ef06cac16d5d301c5930d147002a058c85a5e4/onnx/model_fp16.onnx";
const digest =
  "87c29ffe2530f7178896569f1f16c1c43037c78bda553ba8eb64d17b38b3ce29";
const valid = (file) =>
  existsSync(file) &&
  createHash("sha256").update(readFileSync(file)).digest("hex") === digest;

if (process.env.FACESCAN_HYBRID_KEY && !valid(path)) {
  mkdirSync("models", { recursive: true });
  const temp = path + ".partial";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url + "?download=true", {
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok || !res.body)
        throw new Error("Encoder download failed " + res.status);
      await pipeline(res.body, createWriteStream(temp));
      if (!valid(temp)) throw new Error("Encoder digest mismatch");
      renameSync(temp, path);
      break;
    } catch (err) {
      rmSync(temp, { force: true });
      if (attempt === 3) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
}
