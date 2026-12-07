// Why: one pure function maps a key press to a message, given the screen and
// the reader state. It is the old useKeyboard switch from tui-driver.tsx,
// moved out of React so it is testable without a terminal.

import type { ReaderAction, ReaderState } from "@/tui/reader/reader-reducer";
import { AppMessage } from "@/tui/app/messages";

export type Screen = "welcome" | "reader";

const reader = (action: ReaderAction) => AppMessage.DispatchedReaderAction({ action });

const PALETTE_BOOK_KEYS: Record<string, ReaderAction> = {
  // Escape closes the palette and returns to the view behind it.
  escape: { type: "PaletteDismissed" },
  down: { type: "SuggestionMovedDown" },
  up: { type: "SuggestionMovedUp" },
  tab: { type: "SuggestionAccepted" },
};

const PALETTE_CHAPTER_KEYS: Record<string, ReaderAction> = {
  escape: { type: "PickerBackedOut" },
  up: { type: "ChapterGridMovedUp" },
  down: { type: "ChapterGridMovedDown" },
  left: { type: "ChapterGridMovedLeft" },
  right: { type: "ChapterGridMovedRight" },
  tab: { type: "SuggestionAccepted" },
};

const VERSE_PICKER_KEYS: Record<string, ReaderAction> = {
  up: { type: "VersePickerMovedUp" },
  down: { type: "VersePickerMovedDown" },
  left: { type: "VersePickerMovedLeft" },
  right: { type: "VersePickerMovedRight" },
  tab: { type: "VersePickerAccepted" },
  return: { type: "VersePickerAccepted" },
  escape: { type: "VersePickerCancelled" },
};

const READER_KEYS: Record<string, ReaderAction> = {
  up: { type: "CursorMovedUp" },
  down: { type: "CursorMovedDown" },
  "[": { type: "PageRetreated" },
  "]": { type: "PageAdvanced" },
  n: { type: "ChapterAdvanced" },
  p: { type: "ChapterRetreated" },
  "/": { type: "PaletteReopened" },
  t: { type: "TranslationPickerOpened" },
};

// The translation picker: the filter input takes letters (q included, since
// language names such as Quechua have one) and Enter; these keys move. Tab
// toggles the favorite: a letter such as f would block typing "French".
const TRANSLATION_PICKER_KEYS: Record<string, ReaderAction> = {
  escape: { type: "TranslationPickerDismissed" },
  up: { type: "TranslationPickerMovedUp" },
  down: { type: "TranslationPickerMovedDown" },
  tab: { type: "TranslationFavoriteToggled" },
};

// messageForKey — undefined means "not ours": the key goes on to the focused
// element (the palette input types it).
//   - q quits on every screen, the palette included (no book name has a q),
//     except in the translation picker, whose filter can need a q.
//     Ctrl+C always quits too (the host handles it).
//   - Welcome: any other key opens the reader.
//   - A key with Ctrl or Meta is never ours: Ctrl+C must reach the host, and
//     Ctrl+N is not "next chapter".
export type KeyModifiers = { readonly ctrl?: boolean; readonly meta?: boolean };

export function messageForKey(
  screen: Screen,
  state: ReaderState,
  key: string,
  modifiers: KeyModifiers = {},
): AppMessage | undefined {
  if (modifiers.ctrl === true || modifiers.meta === true) return undefined;
  const name = key.toLowerCase();
  if (state.kind === "loaded" && state.translationPicker !== null) {
    const action = TRANSLATION_PICKER_KEYS[name];
    return action === undefined ? undefined : reader(action);
  }
  if (name === "q") return AppMessage.RequestedQuit();
  if (screen === "welcome") return AppMessage.PressedKeyOnWelcome();
  if (state.kind === "awaiting") {
    const table = state.phase === "chapter" ? PALETTE_CHAPTER_KEYS : PALETTE_BOOK_KEYS;
    const action = table[name];
    return action === undefined ? undefined : reader(action);
  }
  if (state.kind === "loaded" && state.versePicker !== null) {
    const action = VERSE_PICKER_KEYS[name];
    return action === undefined ? undefined : reader(action);
  }
  const action = READER_KEYS[name];
  return action === undefined ? undefined : reader(action);
}
