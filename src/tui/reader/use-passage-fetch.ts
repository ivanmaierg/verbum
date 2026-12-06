import { useEffect } from "react";
import type { Dispatch } from "react";
import type { Layer } from "effect";
import { getChapter } from "@/application/get-chapter";
import type { BibleRepository } from "@/application/ports/bible-repository";
import { runAsResult } from "@/runtime/run-as-result";
import type { ReaderState, ReaderAction } from "@/tui/reader/reader-reducer";

export function usePassageFetch(
  state: ReaderState,
  dispatch: Dispatch<ReaderAction>,
  layer: Layer.Layer<BibleRepository>,
): void {
  useEffect(() => {
    if (state.kind !== "loading") return;

    let cancelled = false;
    const ref = state.ref;

    runAsResult(getChapter(ref), layer).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        dispatch({ type: "PassageFetched", passage: result.value });
      } else {
        dispatch({ type: "FetchFailed", ref, reason: result.error });
      }
    });

    return () => {
      cancelled = true;
    };
  // ref is an object — spread the scalar fields as deps to avoid stale closure on navigation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.kind, state.kind === "loading" ? state.ref.book : null, state.kind === "loading" ? state.ref.chapter : null]);
}
