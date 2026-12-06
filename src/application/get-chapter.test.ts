import { describe, it, expect } from "bun:test";
import { Effect } from "effect";
import { getChapter } from "./get-chapter";
import { makeBookId } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import { ChapterNotFound, NetworkError } from "@/domain/errors";
import type { Reference } from "@/domain/reference";
import { failingRepositoryLayer, succeedingRepositoryLayer } from "@/testing/stub-layers";

function jhn3Ref(verseStart: number, verseEnd = verseStart): Reference {
  const book = makeBookId("JHN");
  if (!book.ok) throw new Error("test fixture: JHN must be valid");
  return { book: book.value, chapter: 3, verses: { start: verseStart, end: verseEnd } };
}

describe("getChapter", () => {
  it("returns the whole chapter regardless of ref.verses range", async () => {
    const ref = jhn3Ref(16);
    const layer = succeedingRepositoryLayer({
      translationId: DEFAULT_TRANSLATION_ID,
      book: ref.book,
      chapter: 3,
      verses: [
        { number: 1, text: "v1" },
        { number: 2, text: "v2" },
        { number: 16, text: "v16" },
      ],
    });
    const passage = await Effect.runPromise(getChapter(ref).pipe(Effect.provide(layer)));
    expect(passage.verses).toHaveLength(3);
    expect(passage.reference).toEqual(ref);
  });

  it("propagates ChapterNotFound", async () => {
    const error = await Effect.runPromise(
      getChapter(jhn3Ref(1)).pipe(
        Effect.provide(failingRepositoryLayer(ChapterNotFound.make({ chapter: 3 }))),
        Effect.flip,
      ),
    );
    expect(error).toEqual(ChapterNotFound.make({ chapter: 3 }));
  });

  it("propagates NetworkError", async () => {
    const error = await Effect.runPromise(
      getChapter(jhn3Ref(1)).pipe(
        Effect.provide(failingRepositoryLayer(NetworkError.make({ message: "down" }))),
        Effect.flip,
      ),
    );
    expect(error._tag).toBe("NetworkError");
  });
});
