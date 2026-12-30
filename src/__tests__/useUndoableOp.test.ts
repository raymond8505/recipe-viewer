import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useUndoableOp } from "@/hooks/useUndoableOp";
import { makeScalableDocument } from "@/fixtures";
import type { RecipeDocument } from "@/types/recipe";

// The value is a whole document, not just a schema: a re-scrape replaces the
// ingredients and instructions too, and undo has to bring every part back together.
const current = makeScalableDocument({ name: "Before" });
const produced = makeScalableDocument({ name: "After" });

describe("useUndoableOp", () => {
  it("starts idle with no review buffer", () => {
    const { result } = renderHook(() =>
      useUndoableOp<RecipeDocument>(async () => produced),
    );
    expect(result.current.state).toBe("idle");
    expect(result.current.isReview).toBe(false);
  });

  it("run applies the produced value and captures the previous one", async () => {
    const onApply = vi.fn();
    const { result } = renderHook(() =>
      useUndoableOp<RecipeDocument>(async () => produced),
    );
    await act(async () => {
      await result.current.run(current, onApply);
    });
    expect(onApply).toHaveBeenCalledWith(produced);
    expect(result.current.state).toBe("success");
    expect(result.current.isReview).toBe(true);
    expect(result.current.previous).toBe(current);
  });

  it("run transitions to error and applies nothing on failure", async () => {
    const onApply = vi.fn();
    const { result } = renderHook(() =>
      useUndoableOp<RecipeDocument>(async () => {
        throw new Error("network");
      }),
    );
    await act(async () => {
      await result.current.run(current, onApply);
    });
    expect(onApply).not.toHaveBeenCalled();
    expect(result.current.state).toBe("error");
    expect(result.current.isReview).toBe(false);
  });

  it("undo reverts to the captured value and clears the buffer", async () => {
    const onRevert = vi.fn();
    const { result } = renderHook(() =>
      useUndoableOp<RecipeDocument>(async () => produced),
    );
    await act(async () => {
      await result.current.run(current, vi.fn());
    });
    act(() => result.current.undo(onRevert));
    expect(onRevert).toHaveBeenCalledWith(current);
    expect(result.current.isReview).toBe(false);
    expect(result.current.state).toBe("idle");
  });

  // RecipeDetail's save reads `isReview` to decide whether the document's image
  // is a regenerated one to persist, so the buffer must hold from the run until
  // the review is settled.
  it("holds a regenerated image under review until undo hands back the original", async () => {
    const original = makeScalableDocument({ image: "https://cdn.example.com/old.png" });
    const regenerated = { ...original, image: "https://cdn.example.com/new.png" };
    const onApply = vi.fn();
    const onRevert = vi.fn();
    const { result, rerender } = renderHook(() =>
      useUndoableOp<RecipeDocument>(async (doc) => ({ ...doc, image: regenerated.image })),
    );

    await act(async () => {
      await result.current.run(original, onApply);
    });
    rerender();
    expect(onApply).toHaveBeenCalledWith(regenerated);
    expect(result.current.isReview).toBe(true);
    expect(result.current.previous?.image).toBe(original.image);

    act(() => result.current.undo(onRevert));
    expect(onRevert).toHaveBeenCalledWith(original);
    expect(result.current.isReview).toBe(false);
  });

  it("clear drops the buffer without reverting", async () => {
    const { result } = renderHook(() =>
      useUndoableOp<RecipeDocument>(async () => produced),
    );
    await act(async () => {
      await result.current.run(current, vi.fn());
    });
    act(() => result.current.clear());
    expect(result.current.isReview).toBe(false);
    expect(result.current.state).toBe("idle");
  });
});
