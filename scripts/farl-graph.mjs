// Convert only the pinned FaRL ViT-B/16 vision tower, at build time. No Python
// installation, remote inference or serialized executable model code required.
import proto from "onnx-proto";
const { onnx } = proto;
const T = onnx.TensorProto.DataType;
const A = onnx.AttributeProto.AttributeType;

export function visionGraph(file) {
  if (!globalThis.Float16Array)
    throw new Error("Use Node 24+ to prepare the FaRL encoder");
  const start = 8 + Number(file.readBigUInt64LE());
  const header = JSON.parse(file.toString("utf8", 8, start));
  const node = [],
    initializer = [];
  function weight(key) {
    const {
      dtype,
      shape,
      data_offsets: [lo, hi],
    } = header["vision_model." + key];
    if (dtype !== "F32") throw new Error("Unexpected FaRL tensor type");
    return {
      shape,
      data: new Float32Array(
        file.buffer,
        file.byteOffset + start + lo,
        (hi - lo) / 4,
      ),
    };
  }
  function param(data, dims, dataType = T.FLOAT16) {
    const name = "c" + initializer.length;
    const bytes =
      dataType === T.INT64
        ? BigInt64Array.from(data, BigInt)
        : dataType === T.FLOAT
          ? data
          : new Float16Array(data);
    const rawData = Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    );
    initializer.push({ name, dataType, dims, rawData });
    return name;
  }
  function learned(key, type, transpose = false) {
    const { data, shape } = weight(key);
    if (!transpose) return param(data, shape, type);
    const [rows, cols] = shape;
    const transposed = new Float16Array(data.length);
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++)
        transposed[j * rows + i] = data[i * cols + j];
    return param(transposed, [cols, rows]);
  }
  function op(opType, input, attrs = {}, name = "y" + node.length) {
    const attribute = Object.entries(attrs).map(([name, value]) => {
      if (Array.isArray(value)) return { name, type: A.INTS, ints: value };
      if (Number.isInteger(value)) return { name, type: A.INT, i: value };
      return { name, type: A.FLOAT, f: value };
    });
    node.push({ opType, name, input, output: [name], attribute });
    return name;
  }
  const reshape = (x, ...dims) =>
    op("Reshape", [x, param(dims, [dims.length], T.INT64)]);
  const transpose = (x, perm) => op("Transpose", [x], { perm });
  const add = (x, y) => op("Add", [x, y]);
  const mul = (x, n) => op("Mul", [x, param([n], [1])]);
  const matmul = (x, y) => op("MatMul", [x, y]);
  const linear = (x, key) =>
    add(
      matmul(x, learned(key + ".weight", T.FLOAT16, true)),
      learned(key + ".bias"),
    );
  // Keep normalization in FP32 and the large matrices in FP16.
  function norm(x, key, last = false) {
    const y = op(
      "LayerNormalization",
      [
        op("Cast", [x], { to: T.FLOAT }),
        learned(key + ".weight", T.FLOAT),
        learned(key + ".bias", T.FLOAT),
      ],
      { axis: -1, epsilon: 1e-5 },
      last ? "last_hidden_state" : undefined,
    );
    return last ? y : op("Cast", [y], { to: T.FLOAT16 });
  }

  // Batch of two views, 14x14 patches plus the class token.
  let x = op(
    "Conv",
    [
      op("Cast", ["pixel_values"], { to: T.FLOAT16 }),
      learned("embeddings.patch_embedding.weight"),
    ],
    { kernel_shape: [16, 16], strides: [16, 16] },
  );
  x = transpose(reshape(x, 2, 768, 196), [0, 2, 1]);
  const cls = weight("embeddings.class_embedding").data;
  x = op("Concat", [param([...cls, ...cls], [2, 1, 768]), x], { axis: 1 });
  x = norm(
    add(
      x,
      param(weight("embeddings.position_embedding.weight").data, [1, 197, 768]),
    ),
    "pre_layrnorm",
  );
  for (let i = 0; i < 12; i++) {
    const p = "encoder.layers." + i + ".";
    const a = norm(x, p + "layer_norm1");
    const head = (k) =>
      transpose(
        reshape(linear(a, p + "self_attn." + k + "_proj"), 2, 197, 12, 64),
        k === "k" ? [0, 2, 3, 1] : [0, 2, 1, 3],
      );
    const scores = matmul(mul(head("q"), 1 / 8), head("k"));
    const o = matmul(op("Softmax", [scores], { axis: -1 }), head("v"));
    const r = reshape(transpose(o, [0, 2, 1, 3]), 2, 197, 768);
    x = add(x, linear(r, p + "self_attn.out_proj"));
    const z = linear(norm(x, p + "layer_norm2"), p + "mlp.fc1");
    const quickGelu = op("Mul", [z, op("Sigmoid", [mul(z, 1.702)])]);
    x = add(x, linear(quickGelu, p + "mlp.fc2"));
  }
  norm(x, "post_layernorm", true);
  const tensor = (name, dims) => ({
    name,
    type: {
      tensorType: {
        elemType: T.FLOAT,
        shape: { dim: dims.map((dimValue) => ({ dimValue })) },
      },
    },
  });
  return onnx.ModelProto.encode({
    irVersion: 9,
    opsetImport: [{ domain: "", version: 17 }],
    graph: {
      name: "FaRL",
      node,
      initializer,
      input: [tensor("pixel_values", [2, 3, 224, 224])],
      output: [tensor("last_hidden_state", [2, 197, 768])],
    },
  }).finish();
}
