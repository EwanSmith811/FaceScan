"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";
import type { createPortraitScene } from "./portrait-scene";
import styles from "./gigachad-parallax.module.css";

export default function GigachadParallax({
  reducedMotion,
}: {
  reducedMotion: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const posterRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const stage = stageRef.current;
    const poster = posterRef.current;
    const canvas = canvasRef.current;
    if (!stage || !poster || !canvas || reducedMotion) return;

    const controller = new AbortController();
    const { signal } = controller;
    let scene: ReturnType<typeof createPortraitScene> | undefined;
    let frame = 0;
    let lastTime = 0;
    let x = 0;
    let y = 0;
    let targetX = 0;
    let targetY = 0;

    // Follow input at the same speed on different refresh rates, then stop rendering.
    const draw = (time: number) => {
      frame = 0;
      const damping = 1 - Math.exp(-Math.max(time - lastTime, 0) / 125);
      lastTime = time;
      x += (targetX - x) * damping;
      y += (targetY - y) * damping;
      if (Math.abs(targetX - x) + Math.abs(targetY - y) > 0.001) {
        frame = requestAnimationFrame(draw);
      } else {
        x = targetX;
        y = targetY;
      }
      scene?.render(x, y);
      stage.style.setProperty("--pan-x", String(x));
      stage.style.setProperty("--pan-y", String(y));
    };

    function aim(nextX: number, nextY: number) {
      targetX = nextX;
      targetY = nextY;
      if (!frame) {
        lastTime = performance.now();
        frame = requestAnimationFrame(draw);
      }
    }

    function follow(event: PointerEvent) {
      if (!event.isPrimary) return;
      aim(
        (event.clientX / window.innerWidth) * 2 - 1,
        (event.clientY / window.innerHeight) * 2 - 1,
      );
    }

    const reset = () => aim(0, 0);
    const resize = new ResizeObserver(() => {
      scene?.resize();
      scene?.render(x, y);
    });

    const showPoster = () => {
      stage.removeAttribute("data-ready");
      resize.disconnect();
      scene?.dispose();
      scene = undefined;
    };

    const load = async () => {
      const [{ createPortraitScene }, buffer] = await Promise.all([
        import("./portrait-scene"),
        fetch("/gigachad-depth.bin", { signal }).then((response) => {
          if (!response.ok) throw new Error("Missing portrait depth");
          return response.arrayBuffer();
        }),
        poster.decode(),
      ]);
      if (signal.aborted) return;
      scene = createPortraitScene(canvas, poster, new Uint16Array(buffer));
      scene.resize();
      scene.render(x, y);
      stage.setAttribute("data-ready", "");
      resize.observe(canvas);
    };

    // Keep the cutout visible if the GPU or the depth asset is unavailable.
    void load().catch(() => {
      if (!signal.aborted) showPoster();
    });
    canvas.addEventListener("webglcontextlost", showPoster, { signal });
    window.addEventListener("pointermove", follow, { signal });
    window.addEventListener("pointerdown", follow, { signal });
    window.addEventListener(
      "pointerup",
      (event) => {
        if (event.pointerType !== "mouse") reset();
      },
      { signal },
    );
    window.addEventListener("pointercancel", reset, { signal });
    window.addEventListener("blur", reset, { signal });
    document.documentElement.addEventListener("pointerleave", reset, {
      signal,
    });

    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      showPoster();
      stage.style.removeProperty("--pan-x");
      stage.style.removeProperty("--pan-y");
    };
  }, [reducedMotion]);

  return (
    <div ref={stageRef} className={styles.stage} aria-hidden="true">
      <div className={styles.glow} />
      <svg className={styles.dial} viewBox="-400 -400 800 800" fill="none">
        <circle r="305" stroke="currentColor" strokeOpacity=".5" />
        <circle
          r="319"
          stroke="currentColor"
          strokeDasharray="1 7"
          strokeWidth="9"
        />
        <circle r="370" stroke="currentColor" strokeOpacity=".26" />
        <path
          d="M-370 0H-279 M279 0H370 M0 -370V-279 M0 279V370"
          stroke="currentColor"
        />
        <circle r="4" cx="-305" fill="currentColor" />
        <circle r="4" cx="305" fill="currentColor" />
      </svg>
      <div className={styles.portrait}>
        <Image
          ref={posterRef}
          src="/gigachad.webp"
          alt=""
          fill
          priority
          unoptimized
        />
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}
