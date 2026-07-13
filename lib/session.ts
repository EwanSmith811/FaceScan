import type { AnalysisResult } from "@/lib/merge-results";

export type AnalysisRubric = "male" | "female" | "universal";
export type AnalysisAgeBand = "18-24" | "25-34" | "35-44" | "45+";

export interface AnalysisProfile {
  rubric: AnalysisRubric;
  ageBand: AnalysisAgeBand;
}

export interface ProcessingInput {
  frontBase64: string;
  sideBase64: string;
  profile: AnalysisProfile | null;
}

// In-memory only — by design, nothing is persisted. The current scan's images
// and result live in module memory for the duration of the client session
// (they survive client-side navigation between /upload → /processing →
// /results) and are lost on a page refresh or tab close. No facial data ever
// touches localStorage, sessionStorage, IndexedDB, or disk.
let memoryInput: ProcessingInput | null = null;
let memoryResult: AnalysisResult | null = null;

export function saveInput(input: ProcessingInput): void {
  memoryInput = input;
}

export function loadInput(): ProcessingInput | null {
  return memoryInput;
}

export function clearInput(): void {
  memoryInput = null;
}

export function saveResult(result: AnalysisResult): void {
  memoryResult = result;
}

export function loadResult(): AnalysisResult | null {
  return memoryResult;
}

export function clearResult(): void {
  memoryResult = null;
}
