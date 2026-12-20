// Download the public encoder once at build time. Scans never contact the model host.
import { createHash } from "node:crypto";
import {
  writeFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { visionGraph } from "./farl-graph.mjs";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());
const path = "models/farl.onnx";
const url =
  "https://huggingface.co/Green-Sky/FaRL-Base-Patch16-LAIONFace20M-ep64/resolve/660bf20b4a48a1055aec17c9e07dbd26f5cc039f/model.safetensors";
const sourceDigest =
  "9a7b6d897d6b6261a7ba9ec0543666eff7abe7d77b7b2ec5a32c5d52bf4e3750";
const digest =
  "545e832e19f63633ff39218829e0337bc1af4b4732970cf0361caf97dec961d7";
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
      const source = Buffer.from(await res.arrayBuffer());
      if (createHash("sha256").update(source).digest("hex") !== sourceDigest)
        throw new Error("FaRL source digest mismatch");
      writeFileSync(temp, visionGraph(source));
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
