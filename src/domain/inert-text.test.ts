import { describe, it, expect } from "bun:test";
import { inertText, isInertText } from "@/domain/inert-text";

describe("inertText", () => {
  it("removes the escape character, so a control sequence is shown as plain text", () => {
    expect(inertText("\x1b[2JIn the beginning")).toBe("[2JIn the beginning");
    expect(inertText("\x1b]0;title\x07word")).toBe("]0;titleword");
  });

  it("removes every C0 control code, DEL and the C1 control codes", () => {
    const c0 = Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join("");
    expect(inertText(`a${c0}b`)).toBe("a b");
    expect(inertText("a\x7fb")).toBe("ab");
    // U+009B is the one-character CSI; U+009D is the one-character OSC.
    expect(inertText("a\u009b2Jb\u009d0;x\u009cc")).toBe("a2Jb0;xc");
  });

  it("turns a tab, a line break or a Unicode line separator into one space", () => {
    expect(inertText("one\ttwo\r\nthree\u2028four\u2029five")).toBe("one two three four five");
  });

  it("keeps ordinary text of any script as it is", () => {
    for (const text of ["For God so loved the world", "בְּרֵאשִׁית בָּרָא", "في البدء", "परमेश्वर", "太初有道", "☞ ★ ✦", "é"]) {
      expect(inertText(text)).toBe(text);
      expect(isInertText(text)).toBe(true);
    }
  });

  it("isInertText is false for a text that holds a control code", () => {
    expect(isInertText("a\x1bb")).toBe(false);
    expect(isInertText("a\nb")).toBe(false);
  });
});
