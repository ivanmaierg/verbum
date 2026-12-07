import { describe, it, expect } from "bun:test";
import { enterHintFor } from "@/tui/app/view";
import { initialReaderState, readerReducer } from "@/tui/reader/reader-reducer";

const typed = (query: string) => readerReducer(initialReaderState, { type: "QueryTyped", query });

describe("enterHintFor (what Enter does on the welcome screen)", () => {
  it("names the reference it opens", () => {
    expect(enterHintFor(typed("john 3"))).toBe("open John 3");
    expect(enterHintFor(typed("john 3:16"))).toBe("open John 3:16");
  });

  it("names the book whose chapters it lists", () => {
    expect(enterHintFor(typed("john"))).toBe("browse John");
  });

  it("is only the verb when nothing matches yet", () => {
    expect(enterHintFor(typed(""))).toBe("open");
    expect(enterHintFor(typed("zzzz"))).toBe("open");
  });
});
