"""Repackage a private hybrid v2 fit. Requires NumPy and cryptography."""
import base64
import os
import sys
from pathlib import Path

import numpy as np
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

fit = Path(sys.argv[1])
out = Path(__file__).resolve().parents[1] / "models" / "hybrid-v2.enc"
data = bytearray()


def append(file, **fields):
    with np.load(fit / (file + ".npz"), allow_pickle=False) as params:
        for key, shape in fields.items():
            weights = np.asarray(params[key], dtype="<f4")
            if weights.shape != shape or not np.isfinite(weights).all():
                raise ValueError(f"Invalid {file}/{key}")
            data.extend(weights.tobytes())


append("router", direction=(1536,), lo=(), hi=())
for prefix in ("crop", "fold"):
    append("crop_standardize" if prefix == "crop" else "standardize",
           mu=(2498,), sd=(2498,))
    for seed in (13, 107, 317):
        append(f"{prefix}_{seed}", W=(2498, 96), b=(96,), v=(96,),
               c=(1,), mean=(), sd=())

key = base64.b64decode(os.environ["FACESCAN_HYBRID_KEY"], validate=True)
if len(key) != 32:
    raise ValueError("Expected a 32-byte key")
nonce = os.urandom(12)
out.parent.mkdir(exist_ok=True)
out.write_bytes(nonce + AESGCM(key).encrypt(nonce, bytes(data), b"facescan-hybrid-v2"))
