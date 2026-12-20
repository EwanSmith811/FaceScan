"use client";

import { ArrowRight, ScanFace } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import GigachadParallax from "@/components/gigachad-parallax";
import styles from "./page.module.css";

const HERO_WORDS = ["Mogger", "Looksmaxxer", "Chad"] as const;

function TypedWord({ reducedMotion }: { reducedMotion: boolean }) {
  const [wordIndex, setWordIndex] = useState(0);
  const [length, setLength] = useState<number>(HERO_WORDS[0].length);
  const [deleting, setDeleting] = useState(false);
  const word = HERO_WORDS[wordIndex];

  useEffect(() => {
    if (reducedMotion) return;
    const complete = length === word.length;
    const timeout = window.setTimeout(
      () => {
        if (!deleting && complete) {
          setDeleting(true);
        } else if (deleting && length === 0) {
          setDeleting(false);
          setWordIndex((index) => (index + 1) % HERO_WORDS.length);
        } else {
          setLength((value) => value + (deleting ? -1 : 1));
        }
      },
      deleting ? 70 : complete ? 1900 : 115,
    );
    return () => window.clearTimeout(timeout);
  }, [deleting, length, reducedMotion, word]);

  return (
    <span className={styles.word} aria-hidden="true">
      {reducedMotion ? HERO_WORDS[0] : word.slice(0, length)}
    </span>
  );
}

export default function HomePage() {
  const [reducedMotion, setReducedMotion] = useState(true);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return (
    <main className={styles.hero}>
      <GigachadParallax reducedMotion={reducedMotion} />
      <div className={styles.copy}>
        <span className={styles.eyebrow}>
          <ScanFace size={20} strokeWidth={1.7} aria-hidden="true" />
          AI Facial Analysis
        </span>
        <h1>
          Mog-O-Meter.
          <br />
          Be a <span className="sr-only">Mogger</span>
          <TypedWord reducedMotion={reducedMotion} />
        </h1>
        <p>
          Brutally honest facial analysis.
          <br />
          10 traits. 30 seconds.
        </p>
        <Link className={styles.action} href="/upload">
          Analyze My Face
          <ArrowRight size={19} strokeWidth={2.3} aria-hidden="true" />
        </Link>
      </div>
    </main>
  );
}
