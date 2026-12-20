import {
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  ShaderMaterial,
  Texture,
  Vector2,
  WebGLRenderer,
} from "three";

// Depth Anything V2 Small, sampled offline from the cutout, smoothed at the
// silhouette and stored as a row-major 16-bit little-endian height field.
// One world unit is the portrait's height. Limit the orbit to the visible side.
const COLUMNS = 161;
const ROWS = 201;
const DISTANCE = 2;

export function createPortraitScene(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  depth: Uint16Array,
) {
  if (depth.length !== COLUMNS * ROWS)
    throw new Error("Invalid portrait depth");

  const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!context) throw new Error("WebGL unavailable");

  const renderer = new WebGLRenderer({ canvas, context, alpha: true });
  const aspect = image.naturalWidth / image.naturalHeight;
  const fov = (360 / Math.PI) * Math.atan(0.5 / DISTANCE);
  const camera = new PerspectiveCamera(fov, aspect, 0.1, 5);
  camera.position.z = DISTANCE;

  const surface = new PlaneGeometry(aspect, 1, COLUMNS - 1, ROWS - 1);
  const position = surface.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const z = (depth[i] / 65535 - 0.5) * 0.34;
    // Back-project each texel so the resting view matches the original portrait.
    const scale = (DISTANCE - z) / DISTANCE;
    position.setXYZ(i, position.getX(i) * scale, position.getY(i) * scale, z);
  }
  surface.computeVertexNormals();

  const portrait = new Texture(image);
  portrait.needsUpdate = true;
  const light = new Vector2();
  const material = new ShaderMaterial({
    transparent: true,
    uniforms: { portrait: { value: portrait }, light: { value: light } },
    vertexShader: `
      varying vec2 texCoord;
      varying vec3 surfaceNormal;
      void main() {
        texCoord = uv;
        surfaceNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D portrait;
      uniform vec2 light;
      varying vec2 texCoord;
      varying vec3 surfaceNormal;
      void main() {
        vec4 sampleColor = texture2D(portrait, texCoord);
        if (sampleColor.a < 0.01) discard;

        vec3 n = normalize(surfaceNormal);
        vec3 key = normalize(vec3(-0.6 + light.x * 0.4, 0.6 - light.y * 0.4, 0.65));
        float shade = 0.85 + 0.27 * max(0.0, dot(n, key));
        float rim = smoothstep(0.26, 0.92, dot(n, normalize(vec3(1.0, 0.3, -0.12))));
        float warmth = rim * smoothstep(0.42, 0.68, texCoord.x);
        vec3 color = sampleColor.rgb * shade * vec3(1.02, 0.98, 0.94);
        color += vec3(1.0, 0.39, 0.095) * warmth * 0.7;
        gl_FragColor = vec4(color, sampleColor.a);
      }
    `,
  });
  const bust = new Mesh(surface, material);

  return {
    resize() {
      const ratio = Math.min(
        window.devicePixelRatio,
        2,
        1800 / canvas.clientHeight,
      );
      renderer.setSize(
        canvas.clientWidth * ratio,
        canvas.clientHeight * ratio,
        false,
      );
    },
    render(x: number, y: number) {
      bust.rotation.set(y * 0.105, x * 0.16, 0, "YXZ");
      bust.position.set(x * 0.029, -y * 0.017, 0);
      light.set(x, y);
      renderer.render(bust, camera);
    },
    dispose() {
      surface.dispose();
      material.dispose();
      portrait.dispose();
      renderer.dispose();
    },
  };
}
