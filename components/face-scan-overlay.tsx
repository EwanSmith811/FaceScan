"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

import type { Point2D } from "@/lib/landmarks";

interface FaceScanOverlayProps {
  imageSrc: string | null;
  landmarks: Point2D[] | null;
  connections: Array<[number, number]> | null;
}

const STATUS_WORDS = [
  "INITIALIZING SCAN",
  "DETECTING FACE",
  "MAPPING 468 LANDMARKS",
  "MEASURING GEOMETRY",
  "ANALYZING SYMMETRY",
  "EVALUATING PROPORTIONS",
  "ASSESSING HARMONY",
  "SCORING TRAITS",
  "COMPILING RESULTS",
];

const AMBER = "245,158,11";
const CORE = "255,240,205";

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
): void {
  ctx.strokeStyle = `rgba(${AMBER},0.85)`;
  ctx.lineWidth = 2;
  ctx.shadowColor = `rgba(${AMBER},0.6)`;
  ctx.shadowBlur = 8;
  const corners: Array<[number, number, number, number]> = [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ];
  for (const [cx, cy, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + sy * len);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + sx * len, cy);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
}

export default function FaceScanOverlay({
  imageSrc,
  landmarks,
  connections,
}: FaceScanOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [wordIndex, setWordIndex] = useState(0);
  const [readout, setReadout] = useState({ x: 0.5, y: 0.5, pts: 62000 });

  useEffect(() => {
    if (!imageSrc) {
      imageRef.current = null;
      setImageReady(false);
      return;
    }
    const img = new Image();
    img.onload = () => {
      imageRef.current = img;
      setImageReady(true);
    };
    img.src = imageSrc.startsWith("data:")
      ? imageSrc
      : `data:image/jpeg;base64,${imageSrc}`;
  }, [imageSrc]);

  useEffect(() => {
    const id = window.setInterval(
      () => setWordIndex((i) => (i + 1) % STATUS_WORDS.length),
      1400,
    );
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const id = window.setInterval(
      () =>
        setReadout({
          x: Math.random(),
          y: Math.random(),
          pts: 61000 + Math.floor(Math.random() * 3000),
        }),
      140,
    );
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let meshStart = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const draw = (ts: number) => {
      const w = window.innerWidth;
      const h = window.innerHeight;

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#05060b";
      ctx.fillRect(0, 0, w, h);

      const vignette = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.18,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.72,
      );
      vignette.addColorStop(0, "rgba(20,16,6,0)");
      vignette.addColorStop(1, "rgba(0,0,0,0.8)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, w, h);

      const img = imageRef.current;
      let dx: number;
      let dy: number;
      let dw: number;
      let dh: number;

      if (img) {
        const boxW = Math.min(w * 0.86, 540);
        const boxH = Math.min(h * 0.66, 680);
        const scale = Math.min(boxW / img.width, boxH / img.height);
        dw = img.width * scale;
        dh = img.height * scale;
        dx = (w - dw) / 2;
        dy = (h - dh) / 2 - h * 0.02;

        ctx.save();
        roundRectPath(ctx, dx, dy, dw, dh, 18);
        ctx.clip();
        ctx.globalAlpha = 0.92;
        ctx.drawImage(img, dx, dy, dw, dh);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "rgba(5,8,20,0.28)";
        ctx.fillRect(dx, dy, dw, dh);
        const wash = ctx.createLinearGradient(dx, dy, dx, dy + dh);
        wash.addColorStop(0, `rgba(${AMBER},0.05)`);
        wash.addColorStop(1, "rgba(180,83,9,0.13)");
        ctx.fillStyle = wash;
        ctx.fillRect(dx, dy, dw, dh);
        ctx.restore();
      } else {
        dw = Math.min(w * 0.7, 340);
        dh = dw * 1.28;
        dx = (w - dw) / 2;
        dy = (h - dh) / 2 - h * 0.02;
      }

      const period = 2600;
      const cycle = (ts % (period * 2)) / (period * 2);
      const tri = cycle < 0.5 ? cycle * 2 : 2 - cycle * 2;
      const scanY = dy + tri * dh;
      const band = dh * 0.11;

      const meshReady = landmarks !== null && landmarks.length > 0;
      if (meshReady && meshStart === 0) meshStart = ts;
      const meshAlpha = meshReady ? Math.min(1, (ts - meshStart) / 650) : 0;

      if (landmarks && landmarks.length > 0) {
        const pts = landmarks.map(
          (p) => [dx + p.x * dw, dy + p.y * dh] as [number, number],
        );

        if (connections && connections.length) {
          ctx.lineWidth = 0.6;
          ctx.strokeStyle = `rgba(${AMBER},${0.1 * meshAlpha})`;
          ctx.beginPath();
          for (const [a, b] of connections) {
            const pa = pts[a];
            const pb = pts[b];
            if (!pa || !pb) continue;
            ctx.moveTo(pa[0], pa[1]);
            ctx.lineTo(pb[0], pb[1]);
          }
          ctx.stroke();

          ctx.lineWidth = 1;
          ctx.strokeStyle = `rgba(${CORE},${0.85 * meshAlpha})`;
          ctx.shadowColor = `rgba(${AMBER},0.8)`;
          ctx.shadowBlur = 6;
          ctx.beginPath();
          for (const [a, b] of connections) {
            const pa = pts[a];
            const pb = pts[b];
            if (!pa || !pb) continue;
            if (Math.abs((pa[1] + pb[1]) / 2 - scanY) < band) {
              ctx.moveTo(pa[0], pa[1]);
              ctx.lineTo(pb[0], pb[1]);
            }
          }
          ctx.stroke();
          ctx.shadowBlur = 0;
        }

        ctx.fillStyle = `rgba(245,180,80,${0.5 * meshAlpha})`;
        for (const p of pts) ctx.fillRect(p[0] - 0.8, p[1] - 0.8, 1.6, 1.6);

        ctx.save();
        ctx.shadowColor = `rgba(255,210,120,0.9)`;
        ctx.shadowBlur = 9;
        ctx.fillStyle = `rgba(${CORE},${meshAlpha})`;
        for (const p of pts) {
          if (Math.abs(p[1] - scanY) < band) {
            ctx.beginPath();
            ctx.arc(p[0], p[1], 1.8, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // scan sweep (clipped to the face box)
      ctx.save();
      roundRectPath(ctx, dx, dy, dw, dh, 18);
      ctx.clip();
      const glow = ctx.createLinearGradient(0, scanY - band, 0, scanY + band);
      glow.addColorStop(0, `rgba(${AMBER},0)`);
      glow.addColorStop(0.5, `rgba(${AMBER},0.2)`);
      glow.addColorStop(1, `rgba(${AMBER},0)`);
      ctx.fillStyle = glow;
      ctx.fillRect(dx, scanY - band, dw, band * 2);

      ctx.strokeStyle = `rgba(${CORE},0.95)`;
      ctx.lineWidth = 2;
      ctx.shadowColor = `rgba(255,200,90,0.95)`;
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.moveTo(dx, scanY);
      ctx.lineTo(dx + dw, scanY);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.restore();

      drawBrackets(ctx, dx - 12, dy - 12, dw + 24, dh + 24, 26);

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [landmarks, connections, imageReady]);

  const fmt = (n: number) => n.toFixed(3);

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-[#05060b]">
      <canvas ref={canvasRef} className="absolute inset-0" />

      {/* top-left telemetry */}
      <div className="pointer-events-none absolute left-6 top-6 font-mono text-[10px] leading-relaxed tracking-[0.15em] text-amber-500/70">
        <p>DETECTION: {landmarks ? "LOCKED" : "ACQUIRING"}</p>
        <p>POINTS: {readout.pts.toLocaleString()}</p>
        <p>
          POS X/Y: {fmt(readout.x)} / {fmt(readout.y)}
        </p>
        <p>MODE: FACIAL GEOMETRY</p>
      </div>

      {/* top-right pulse */}
      <div className="pointer-events-none absolute right-6 top-6 flex items-center gap-2 font-mono text-[10px] tracking-[0.15em] text-amber-500/70">
        <span>LIVE SCAN</span>
        <motion.span
          animate={{ opacity: [1, 0.2, 1] }}
          transition={{ duration: 1, repeat: Infinity }}
          className="inline-block h-2 w-2 rounded-full bg-amber-400"
        />
      </div>

      {/* bottom status console */}
      <div className="pointer-events-none absolute inset-x-0 bottom-16 flex flex-col items-center gap-5">
        <div className="flex h-7 items-center">
          <AnimatePresence mode="wait">
            <motion.p
              key={wordIndex}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.35 }}
              className="font-mono text-base font-semibold tracking-[0.35em] text-amber-300"
            >
              {STATUS_WORDS[wordIndex]}
            </motion.p>
          </AnimatePresence>
        </div>

        <div className="h-px w-64 overflow-hidden rounded-full bg-amber-900/40">
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-amber-600 to-amber-300"
            initial={{ width: "0%" }}
            animate={{ width: "100%" }}
            transition={{ duration: 15, ease: "easeInOut" }}
          />
        </div>

        <p className="font-mono text-[10px] tracking-[0.3em] text-zinc-600">
          ANALYZING • DO NOT CLOSE THIS WINDOW
        </p>
      </div>
    </div>
  );
}
