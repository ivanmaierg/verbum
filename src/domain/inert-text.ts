// Why: text from outside verbum (the Bible API, the cache, the preferences
// file) goes to a terminal. A terminal obeys control codes: an escape
// sequence in a verse could move the cursor, change the window title or
// write to the clipboard. Every boundary passes outside text through
// inertText, so the app only holds text a terminal shows as characters.

// Whitespace control codes and the Unicode line separators: one space.
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;

// The C0 control codes (including ESC), DEL and the C1 control codes (U+009B
// is a one-character CSI, U+009D a one-character OSC).
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;

// inertText — `text` without control codes. A tab or a line break becomes
// one space; every other control code is removed. What is left of an escape
// sequence ("[2J") is shown as plain characters.
export function inertText(text: string): string {
  return text.replace(BREAKS, " ").replace(CONTROLS, "");
}

// isInertText — true when inertText would not change `text`.
export function isInertText(text: string): boolean {
  return inertText(text) === text;
}
