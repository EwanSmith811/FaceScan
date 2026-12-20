/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverComponentsExternalPackages: ["onnxruntime-node", "sharp"],
    outputFileTracingIncludes: {
      "/api/analyze": [
        ...(process.env.FACESCAN_HYBRID_KEY
          ? ["./models/dino.onnx", "./models/hybrid-v2.enc"]
          : []),
        "./node_modules/onnxruntime-node/bin/napi-v3/linux/x64/onnxruntime_binding.node",
        "./node_modules/onnxruntime-node/bin/napi-v3/linux/x64/libonnxruntime.so.1",
      ],
    },
    outputFileTracingExcludes: {
      "/api/analyze": [
        "./node_modules/onnxruntime-node/bin/napi-v3/{darwin,win32}/**/*",
        "./node_modules/onnxruntime-node/bin/napi-v3/linux/arm64/**/*",
        "./node_modules/onnxruntime-node/bin/napi-v3/linux/x64/libonnxruntime.so.1.21.0",
        "./node_modules/onnxruntime-node/bin/napi-v3/linux/x64/libonnxruntime_providers_*.so",
      ],
    },
  },
};

export default nextConfig;
