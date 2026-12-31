import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "@/app/api/recipes/[id]/update/route";
import { RecipeRepoError } from "@/lib/recipes";
import { makeRecipe, makeSteps } from "@/fixtures";
import { makeJsonRequest } from "@/fixtures/request";
import type { SchemaRecipe } from "@/types/recipe";

vi.mock("@/lib/recipes", async (orig) => {
  const actual = await orig<typeof import("@/lib/recipes")>();
  return { ...actual, getRecipeById: vi.fn(), updateRecipeRow: vi.fn() };
});

// Authorized by default; the dedicated 401 test overrides this per-call.
vi.mock("@/lib/apiAuth", () => ({
  requireApiAuth: vi.fn().mockResolvedValue(null),
}));

const storedRecipe = makeRecipe("recipe-1", "Old Recipe", {
  url: "https://example.com/recipe",
});

function makeParams(id = "recipe-1") {
  return { params: Promise.resolve({ id }) };
}

describe("POST /api/recipes/[id]/update", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { getRecipeById, updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValue(storedRecipe);
    vi.mocked(updateRecipeRow).mockImplementation(async (_id, patch) => ({
      ...storedRecipe,
      url: patch.url ?? storedRecipe.url,
      source: patch.source ?? storedRecipe.source,
      status: patch.status ?? storedRecipe.status,
      metadata: { schema: (patch.schema ?? storedRecipe.metadata.schema) as SchemaRecipe },
    }));
  });

  it("returns 401 when the request is unauthorized", async () => {
    const { requireApiAuth } = await import("@/lib/apiAuth");
    vi.mocked(requireApiAuth).mockResolvedValueOnce(new Response(null, { status: 401 }));

    const res = await POST(makeJsonRequest({ schema: { name: "Test" }, status: "draft" }), makeParams());
    expect(res.status).toBe(401);
  });

  it("returns 404 when recipe is not found", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(null);

    const res = await POST(makeJsonRequest({ schema: { name: "Test" }, status: "draft" }), makeParams());
    expect(res.status).toBe(404);
  });

  it("returns 404 when the repo reports the recipe missing", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockRejectedValueOnce(new RecipeRepoError("not_found", "gone"));

    const res = await POST(makeJsonRequest({ schema: { name: "Test" }, status: "draft" }), makeParams());
    expect(res.status).toBe(404);
  });

  it("returns 500 when the repo update fails", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockRejectedValueOnce(new RecipeRepoError("update_failed", "RLS violation"));

    const res = await POST(makeJsonRequest({ schema: { name: "Test" }, status: "draft" }), makeParams());
    expect(res.status).toBe(500);
  });

  it("returns 200 with the persisted schema and status on success", async () => {
    const res = await POST(makeJsonRequest({ schema: { name: "Test" }, status: "draft" }), makeParams());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.schema.name).toBe("Test");
    expect(body.status).toBe("draft");
  });

  it("does not call any external webhook (persists directly)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await POST(makeJsonRequest({ schema: { name: "Test" }, status: "draft" }), makeParams());

    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("persists the stored recipe.url when no url is in the request body", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await POST(makeJsonRequest({ schema: { name: "Test" }, status: "draft" }), makeParams());

    expect(updateRecipeRow).toHaveBeenCalledWith("recipe-1", {
      url: "https://example.com/recipe",
      source: storedRecipe.source,
      schema: { name: "Test" },
      status: "draft",
    });
  });

  it("persists body.url when provided, overriding the stored url", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await POST(
      makeJsonRequest({ schema: { name: "Test" }, status: "draft", url: "https://corrected.com/recipe" }),
      makeParams(),
    );

    expect(updateRecipeRow).toHaveBeenCalledWith("recipe-1", {
      url: "https://corrected.com/recipe",
      source: storedRecipe.source,
      schema: { name: "Test" },
      status: "draft",
    });
  });

  // `source` is editable from the recipe editor like url and status. It is not
  // a free-form label: isOwnRecipe reads it to decide whether Re-scrape applies.
  it("persists body.source when provided, overriding the stored source", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await POST(
      makeJsonRequest({ schema: { name: "Test" }, status: "draft", source: "custom" }),
      makeParams(),
    );

    expect(updateRecipeRow).toHaveBeenCalledWith(
      "recipe-1",
      expect.objectContaining({ source: "custom" }),
    );
  });

  // The editor re-seeds its draft from this echo on the next open. Without it
  // the client falls back to its server-rendered `recipe` prop, which a
  // client-side save never updates — a saved URL edit would appear to revert.
  it("echoes the persisted url so the client can re-render without a refetch", async () => {
    const res = await POST(
      makeJsonRequest({
        schema: { name: "Test" },
        status: "draft",
        url: "https://corrected.com/recipe",
      }),
      makeParams(),
    );

    expect(await res.json()).toMatchObject({
      url: "https://corrected.com/recipe",
    });
  });

  it("echoes the persisted source so the client can re-render without a refetch", async () => {
    const res = await POST(
      makeJsonRequest({ schema: { name: "Test" }, status: "draft", source: "custom" }),
      makeParams(),
    );

    expect(await res.json()).toMatchObject({ source: "custom" });
  });

  // The client's document carries the times as column seconds and the
  // Schema.org edges read them from there, so the echo must include the
  // columns as the repo parsed them — not just the ISO strings in the schema.
  it("echoes the persisted time columns", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockResolvedValueOnce({
      ...storedRecipe,
      prep_time: 900,
      cook_time: null,
      total_time: 900,
    });

    const res = await POST(
      makeJsonRequest({ schema: { name: "Test", prepTime: "PT15M" }, status: "draft" }),
      makeParams(),
    );

    expect(await res.json()).toMatchObject({
      prep_time: 900,
      cook_time: null,
      total_time: 900,
    });
  });

  // The steps travel beside the schema, not inside it, and the echo carries
  // what was stored — canonical form, which can differ from the draft.
  it("passes instructions to the repo and echoes the persisted steps", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const instructions = makeSteps(["Mix.", "Bake."]);
    vi.mocked(updateRecipeRow).mockResolvedValueOnce({ ...storedRecipe, instructions });

    const res = await POST(
      makeJsonRequest({ schema: { name: "Test" }, instructions, status: "draft" }),
      makeParams(),
    );

    expect(updateRecipeRow).toHaveBeenCalledWith(
      "recipe-1",
      expect.objectContaining({ instructions }),
    );
    expect(await res.json()).toMatchObject({ instructions });
  });

  // The editor sends `image` only when an edit replaced it (an upload or a
  // regenerated image), and re-seeds the page from the echoed column.
  it("passes a replacement image to the repo and echoes the stored one", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const image = "https://cdn.example.com/regenerated.png";
    vi.mocked(updateRecipeRow).mockResolvedValueOnce({ ...storedRecipe, image });

    const res = await POST(
      makeJsonRequest({ schema: {}, image, status: "draft" }),
      makeParams(),
    );

    expect(updateRecipeRow).toHaveBeenCalledWith(
      "recipe-1",
      expect.objectContaining({ image }),
    );
    expect(await res.json()).toMatchObject({ image });
  });

  it("forwards no image when the body has none, so the stored one is kept", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await POST(makeJsonRequest({ schema: {}, status: "draft" }), makeParams());

    expect(vi.mocked(updateRecipeRow).mock.calls[0][1].image).toBeUndefined();
  });

  // isOwnRecipe reads casing leniently, but the column also feeds the ?source=
  // browse filter and MCP search_recipes, which match exactly — so the stored
  // own-recipe value is folded to the lowercase literal on the way in.
  it("stores the own-recipe source in canonical lowercase", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await POST(
      makeJsonRequest({ schema: { name: "Test" }, status: "draft", source: "Custom" }),
      makeParams(),
    );

    expect(updateRecipeRow).toHaveBeenCalledWith(
      "recipe-1",
      expect.objectContaining({ source: "custom" }),
    );
  });

  it("leaves a non-custom source's casing alone", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await POST(
      makeJsonRequest({
        schema: { name: "Test" },
        status: "draft",
        source: "An Edible Mosaic",
      }),
      makeParams(),
    );

    expect(updateRecipeRow).toHaveBeenCalledWith(
      "recipe-1",
      expect.objectContaining({ source: "An Edible Mosaic" }),
    );
  });

  // Blank degrades to "no change" rather than clearing the column: an empty
  // string is never a meaningful provenance, and both isOwnRecipe and the
  // browse filter read it. Mirrors the editor's invalid-servings handling —
  // it must never block the save.
  it.each([["", "empty"], ["   ", "whitespace"]])(
    "keeps the stored source when body.source is %s (%s)",
    async (source) => {
      const { updateRecipeRow } = await import("@/lib/recipes");

      const res = await POST(
        makeJsonRequest({ schema: { name: "Test" }, status: "draft", source }),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(updateRecipeRow).toHaveBeenCalledWith(
        "recipe-1",
        expect.objectContaining({ source: storedRecipe.source }),
      );
    },
  );
});
