// Why: one pure function maps a key press to a message, given the screen and
// the reader state, so it is testable without a terminal. It has no key of
// its own: every key comes from the keymap (keymap.ts), which the keys view
// (CLAVES) also lists.

import type { ReaderState } from "@/tui/reader/reader-reducer";
import type { AppMessage } from "@/tui/app/messages";
import { KEYMAP, contextFor, type Screen } from "@/tui/app/keymap";

export type { Screen } from "@/tui/app/keymap";

// `sequence` is what the terminal sent for the key (the character, for a
// printable key).
export type KeyModifiers = { readonly ctrl?: boolean; readonly meta?: boolean; readonly sequence?: string };

const isPrintable = (sequence: string | undefined): sequence is string =>
  sequence !== undefined && [...sequence].length === 1 && sequence >= " " && sequence !== "\u007f";

// messageForKey — undefined means "not ours": the key goes on to the focused
// element (the palette's input types it).
//   - The context (keymap.ts, contextFor) says which rows of the keymap apply:
//     the keys view when it is open, then the translation picker, the welcome
//     screen, the palette and its grids, the verse grid, and reading.
//   - q quits where nothing is typed: reading, the verse grid, the keys
//     view, and the palette and the welcome prompt while they are empty.
//     Once a character is typed, q is a letter. The chapter grid's input
//     always holds the book name, and the translation picker's filter takes
//     every letter, so q is a letter there. Ctrl+C always quits (the host
//     handles it).
//   - A key with Ctrl or Meta is never ours: Ctrl+C must reach the host, and
//     Ctrl+N is not "next chapter".
//   - A named key wins over a printable row: on the welcome screen "/" opens
//     the palette and "q" quits an empty prompt; every other character types.
//     A handler that returns nothing lets the key go on (a typed q).
export function messageForKey(
  screen: Screen,
  state: ReaderState,
  key: string,
  modifiers: KeyModifiers = {},
  // The keys view (CLAVES) is open over the screen.
  keysOpen = false,
): AppMessage | undefined {
  if (modifiers.ctrl === true || modifiers.meta === true) return undefined;
  const name = key.toLowerCase();
  const bindings = KEYMAP[contextFor(screen, state, keysOpen)];
  const handler = bindings.find((binding) => binding.handlers?.[name] !== undefined)?.handlers?.[name];
  const handled = handler?.(state);
  if (handled !== undefined) return handled;
  if (isPrintable(modifiers.sequence)) {
    for (const binding of bindings) {
      if (binding.printable !== undefined) return binding.printable(state, modifiers.sequence);
    }
  }
  return undefined;
}
