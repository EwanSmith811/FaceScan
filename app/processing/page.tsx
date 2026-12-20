"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import FaceScanOverlay from "@/components/face-scan-overlay";
import type { FrontFaceData } from "@/lib/landmarks";
import type { ScoredAnalysis } from "@/lib/merge-results";
import { mergeResults } from "@/lib/merge-results";
import { clearInput, loadInput, saveResult } from "@/lib/session";

const GEOMETRY_TIMEOUT_MS = 12_000;
const EMPTY_FACE: FrontFaceData = {
  measurements: null,
  landmarks: null,
  connections: null,
};

// Landmark extraction is best-effort: any failure (no face, WASM load error,
// timeout) falls back to an LLM-only scan and a mesh-free overlay.
async function tryExtractFace(frontBase64: string): Promise<FrontFaceData> {
  let timeout: number | undefined;
  try {
    const { extractFrontFace } = await import("@/lib/landmarks");

    return await Promise.race([
      extractFrontFace(frontBase64),
      new Promise<FrontFaceData>((resolve) => {
        timeout = window.setTimeout(() => resolve(EMPTY_FACE), GEOMETRY_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return EMPTY_FACE;
  } finally {
    window.clearTimeout(timeout);
  }
}

type AnalyzeErrorResponse = {
  error?: string;
  retryAfter?: number;
};

function formatRetryAfter(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes <= 0) {
    return `${seconds} second${seconds === 1 ? "" : "s"}`;
  }

  if (seconds === 0) {
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  return `${minutes} minute${minutes === 1 ? "" : "s"} ${seconds} second${seconds === 1 ? "" : "s"}`;
}

export default function ProcessingPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [frontImage, setFrontImage] = useState<string | null>(null);
  const [faceData, setFaceData] = useState<FrontFaceData>(EMPTY_FACE);

  useEffect(() => {
    const input = loadInput();

    if (input === null) {
      router.replace("/upload");
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    setFrontImage(input.frontBase64);

    const run = async () => {
      try {
        const face = await tryExtractFace(input.frontBase64);
        if (signal.aborted) return;
        setFaceData(face);
        const measurements = face.measurements;

        const scored = await fetch("/api/analyze", {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            frontImage: input.frontBase64,
            sideImage: input.sideBase64,
            profile: input.profile,
            measurements,
            landmarks: face.landmarks?.slice(0, 468).flatMap(({ x, y }) => [x, y]),
          }),
        }).then(async (response) => {
          if (response.status === 413) {
            throw new Error("The photos are too large. Please try smaller copies.");
          }
          const data = (await response.json()) as
            | ScoredAnalysis
            | AnalyzeErrorResponse;

          if (!response.ok) {
            const retryAfterHeader = response.headers.get("Retry-After");
            const retryAfterFromHeader = Number(retryAfterHeader);
            const retryAfter =
              "retryAfter" in data && typeof data.retryAfter === "number"
                ? data.retryAfter
                : Number.isFinite(retryAfterFromHeader)
                  ? retryAfterFromHeader
                  : null;

            if (response.status === 429 && retryAfter !== null) {
              throw new Error(
                `Too many scans right now. Please try again in ${formatRetryAfter(retryAfter)}.`,
              );
            }

            throw new Error(
              "error" in data && typeof data.error === "string"
                ? data.error
                : "Analysis failed",
            );
          }

          return data as ScoredAnalysis;
        });

        if (signal.aborted) return;
        const result = mergeResults(scored, {
          frontBase64: input.frontBase64,
          sideBase64: input.sideBase64,
        }, input.profile);

        saveResult(result);
        clearInput();
        router.replace("/results");
      } catch (nextError) {
        if (signal.aborted) return;
        setError(
          nextError instanceof Error ? nextError.message : "Analysis failed",
        );
      }
    };

    void run();
    return () => controller.abort();
  }, [router]);

  if (error) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-6 bg-zinc-950">
        <p role="alert" className="max-w-xs text-center text-sm text-red-400">{error}</p>
        <button
          onClick={() => {
            clearInput();
            router.replace("/upload");
          }}
          className="rounded-lg bg-zinc-800 px-6 py-3 text-sm text-white transition-all hover:bg-zinc-700"
          type="button"
        >
          Try Again
        </button>
      </div>
    );
  }

  return (
    <FaceScanOverlay
      imageSrc={frontImage}
      landmarks={faceData.landmarks}
      connections={faceData.connections}
    />
  );
}
