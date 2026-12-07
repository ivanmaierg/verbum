// Why: the live states of a load, as pure functions of time. While a chapter
// that is not cached loads, two manicules approach each other in the frieze;
// when they touch, the chapter has arrived. The animation never delays
// reading: it shows only when the wait is longer than about 150 ms, and the
// page is drawn the moment the chapter lands.

import type { RepoError } from "@/domain/errors";
import { displayNameFor } from "@/domain/book-suggestions";
import type { Glyphs } from "@/tui/chrome/chrome";

// One frame of the loading animation.
export const LOAD_TICK_MS = 75;
// The frames a load must last before anything shows (2 × 75 ms = 150 ms).
export const LOAD_VISIBLE_TICKS = 2;
// The frames the joined manicules stay in the frieze after a visible load.
export const ARRIVAL_TICKS = 4;

// The manicules and their rules always take this many columns.
export const HANDS_WIDTH = 26;
const APPROACH_FRAMES = 24;

export interface Hands {
  // A rule, the right-pointing manicule, the gap, the left-pointing one, a rule.
  readonly ruleLeft: string;
  readonly left: string;
  readonly gap: string;
  readonly right: string;
  readonly ruleRight: string;
}

// isLoadVisible — a load shows (dimmed page, manicules, network state) only
// after it has lasted LOAD_VISIBLE_TICKS frames.
export function isLoadVisible(ticks: number): boolean {
  return ticks >= LOAD_VISIBLE_TICKS;
}

// approachingHands — the manicules `ticks` frames into a load: they start far
// apart, come closer every second frame until they touch, and start again
// while the load still runs. Without motion they stand at a fixed distance.
export function approachingHands(ticks: number, glyphs: Glyphs, motion: boolean): Hands {
  const frame = motion ? Math.max(0, ticks - LOAD_VISIBLE_TICKS) % APPROACH_FRAMES : 14;
  const rule = 1 + Math.min(11, Math.floor(frame / 2));
  return {
    ruleLeft: "─".repeat(rule),
    left: glyphs.manicule,
    gap: " ".repeat(HANDS_WIDTH - 2 - 2 * rule),
    right: glyphs.maniculeLeft,
    ruleRight: "─".repeat(rule),
  };
}

// joinedHands — the manicules touching: the chapter arrived.
export function joinedHands(glyphs: Glyphs): Hands {
  const rule = "─".repeat((HANDS_WIDTH - 2) / 2);
  return { ruleLeft: rule, left: glyphs.manicule, gap: "", right: glyphs.maniculeLeft, ruleRight: rule };
}

export const handsText = (h: Hands) => h.ruleLeft + h.left + h.gap + h.right + h.ruleRight;

// loadingDots — one to three dots after the network state, always 3 columns.
export function loadingDots(ticks: number, motion: boolean): string {
  return motion ? "·".repeat(1 + ((ticks >> 2) % 3)).padEnd(3) : "···";
}

// ─── The error page ───────────────────────────────────────────────────────────

// One piece of a tip: plain text, or a command to type (drawn in lapis).
export type TipPart = { readonly text: string; readonly command?: true };

export interface ErrorCopy {
  readonly title: string;
  readonly body: string;
  readonly tips: ReadonlyArray<ReadonlyArray<TipPart>>;
  // The network state in the HUD, after "○ net".
  readonly hud: string;
}

// errorCopy — what the error page says for a chapter that could not be
// opened and has no chapter behind it. Loud and actionable: what happened,
// then what to try.
export function errorCopy(
  reason: RepoError,
  target: { readonly book: string; readonly chapter: number; readonly translationId: string; readonly translationName: string },
): ErrorCopy {
  const chapter = `${displayNameFor(target.book)} ${target.chapter}`;
  switch (reason._tag) {
    case "NetworkError":
      return {
        title: "Could not load this chapter.",
        body: "The Bible API is unreachable, and this chapter is not in the local cache yet.",
        tips: [
          [{ text: "Check your network" }],
          [{ text: "Switch to a chapter or translation you already read" }],
          [{ text: "Run " }, { text: `verbum sync ${target.translationId}`, command: true }, { text: " to read offline" }],
        ],
        hud: "unreachable",
      };
    case "ChapterNotFound":
    case "BookNotFound":
    case "VerseNotFound":
      return {
        title: "This chapter is not in this translation.",
        body: `${target.translationName} does not have ${chapter}.`,
        tips: [
          [{ text: "Open another chapter with " }, { text: "/", command: true }, { text: " (the palette)" }],
          [{ text: "Read it in another translation: open a chapter, then press " }, { text: "t", command: true }],
        ],
        hud: "not found",
      };
    case "TranslationNotFound":
      return {
        title: "This translation is not available.",
        body: `The Bible API does not list ${target.translationName} (${target.translationId}).`,
        tips: [
          [{ text: "Check your network" }],
          [{ text: "Run " }, { text: "verbum cache clear", command: true }, { text: " to refresh the list of translations" }],
        ],
        hud: "not found",
      };
    case "SchemaMismatch":
      return {
        title: "Could not read this chapter.",
        body: "The Bible API answered in a form that this version of verbum does not understand.",
        tips: [[{ text: "Try again later" }], [{ text: "Check for a newer version of verbum" }]],
        hud: "unreadable",
      };
  }
}
