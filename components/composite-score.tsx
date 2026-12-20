"use client";

import { useEffect, useState } from "react";
import {
  animate,
  motion,
  useMotionValue,
  useTransform,
} from "framer-motion";

interface CompositeScoreProps {
  score: number;
}

function getInterpretation(score: number) {
  if (score >= 7.7) {
    return { className: "bg-green-950 text-green-400", label: "Touse Mogger" };
  }
  if (score >= 7.0) {
    return {
      className: "bg-amber-950 text-amber-500",
      label: "Chad",
    };
  }
  if (score >= 6.0) {
    return { className: "bg-zinc-800 text-zinc-300", label: "Mid Tier Normie" };
  }
  if (score >= 5.3) {
    return {
      className: "bg-orange-950 text-orange-400",
      label: "Bouse Squid",
    };
  }
  return {
    className: "bg-amber-950 text-amber-500",
    label: "Brutally Frame Mogged",
  };
}

export default function CompositeScore({ score }: CompositeScoreProps) {
  const count = useMotionValue(0);
  const rounded = useTransform(count, (value) => value.toFixed(1));
  const interpretation = getInterpretation(score);
  const [showInterpretation, setShowInterpretation] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setShowInterpretation(false);

    const controls = animate(count, score, {
      duration: 1,
      ease: "easeOut",
    });

    void controls.then(() => {
      if (!cancelled) {
        setShowInterpretation(true);
      }
    });

    return () => {
      cancelled = true;
      controls.stop();
    };
  }, [count, score]);

  return (
    <div className="flex flex-col items-center gap-2 py-10">
      <div className="flex items-end">
        <motion.span className="text-[8.5rem] font-bold tracking-tighter leading-none text-white md:text-[10rem]">
          {rounded}
        </motion.span>
        <span className="mb-2 ml-3 text-4xl text-zinc-500 md:text-5xl">/ 10</span>
      </div>
      <p className="mt-1 text-xs font-semibold uppercase tracking-[0.2em] text-zinc-600">
        OVERALL SCORE
      </p>
      <div className="mt-3 flex h-8 items-center">
        {showInterpretation ? (
          <motion.span
            animate={{ opacity: 1, y: 0 }}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${interpretation.className}`}
            initial={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
          >
            {interpretation.label}
          </motion.span>
        ) : null}
      </div>
    </div>
  );
}
