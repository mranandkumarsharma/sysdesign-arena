import type { Target } from "../engine/grade";
import type { FixedParams } from "../engine/sim";
import type { Design, NodeType, Scenario } from "../engine/types";

export type Level = "Warm-up" | "Core" | "Advanced";

export interface Problem {
  id: string;
  number: number;
  title: string;
  level: Level;
  /** One line for the problem list. */
  tagline: string;
  /** Paragraphs describing the situation. */
  brief: string[];
  /** Facts about the system the player cannot change. */
  facts: string[];
  scenario: Scenario;
  targets: Target[];
  /** Settings decided by the problem, applied to every component of that type. */
  fixed: FixedParams;
  /** Components available; all when left out. */
  palette?: NodeType[];
  starter: Design;
  reference: Design;
  /** Why the reference works, a few sentences. */
  referenceNotes: string[];
  hints: string[];
  /** What fails first in the starter design, and why. */
  breaks: string[];
  /** Questions an interviewer would ask next. */
  followUps: string[];
  concepts: string[];
}
