// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  makeIngredient,
  makeIngredientLines,
  makeKeywordMatch,
  makeMatchedIngredient,
  makeNutritionRecipeRow,
  makeRecipe,
  makeSteps,
  recipeFixtures,
} from "@/fixtures";

vi.mock("@/env", () => ({
  env: {
    OAUTH_JWT_SECRET: "x".repeat(32),
    MCP_PUBLIC_URL: "http://localhost:3000",
    MAX_IMAGE_BYTES: 4_000_000,
  },
}));

vi.mock("@/lib/recipes", () => ({
  getRecipes: vi.fn(),
  getRecipeById: vi.fn(),
  createRecipeRow: vi.fn(),
  updateRecipeRow: vi.fn(),
  archiveRecipe: vi.fn(),
  RecipeRepoError: class RecipeRepoError extends Error {
    constructor(public kind: string, public detail: string) {
      super(`${kind}: ${detail}`);
      this.name = "RecipeRepoError";
    }
  },
}));

vi.mock("@/lib/storage", () => ({
  uploadRecipeImage: vi.fn(),
  fetchImageBytes: vi.fn(),
  StorageUploadError: class StorageUploadError extends Error {
    constructor(public kind: string, public detail: string) {
      super(`${kind}: ${detail}`);
      this.name = "StorageUploadError";
    }
  },
}));

vi.mock("@/lib/ingredients", () => ({
  matchIngredients: vi.fn(),
  searchIngredientsKeyword: vi.fn(),
  getIngredientById: vi.fn(),
  createIngredientRow: vi.fn(),
  updateIngredientRow: vi.fn(),
  deleteIngredientRow: vi.fn(),
  IngredientRepoError: class IngredientRepoError extends Error {
    constructor(public kind: string, public detail: string) {
      super(`${kind}: ${detail}`);
      this.name = "IngredientRepoError";
    }
  },
}));

vi.mock("@/lib/embedding", () => ({ generateEmbedding: vi.fn() }));

import {
  clearCookingNotes,
  createIngredient,
  createRecipeDetailed,
  createRecipeSimple,
  deleteIngredient,
  deleteRecipe,
  getIngredient,
  getRecipe,
  parseRecipeUpdateArgs,
  getToken,
  scaleRecipe,
  searchIngredients,
  searchRecipes,
  ToolError,
  updateIngredient,
  updateRecipe,
  uploadRecipeImage,
} from "@/lib/mcp/tools";
import { verifyRecipeToken } from "@/lib/mcp/recipeToken";
import { RecipeRepoError } from "@/lib/recipes";
import { StorageUploadError } from "@/lib/storage";
import {
  createIngredientRow,
  deleteIngredientRow,
  getIngredientById,
  IngredientRepoError,
  matchIngredients,
  searchIngredientsKeyword,
  updateIngredientRow,
} from "@/lib/ingredients";
import { generateEmbedding } from "@/lib/embedding";
import {
  ingredientCreateToolInputSchema,
  ingredientUpdateToolInputSchema,
  NUTRITION_BASIS_REQUIRED,
} from "@/lib/schemas/ingredient";
import { recipeCreateSimpleInputSchema } from "@/lib/schemas/recipe";
import { recipeScaleInputSchema } from "@/lib/schemas/scale";

describe("searchIngredients", () => {
  beforeEach(() => vi.clearAllMocks());

  it("embeds the query and returns the RPC matches", async () => {
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1, 0.2]);
    const matches = [
      {
        id: "ing-1",
        name: "Spices, cumin seed",
        aliases: ["cumin", "whole cumin"],
        nutrition: { calories_kcal: 375 },
        density_g_per_ml: 0.42,
        semantic_similarity: 0.91,
        keyword_similarity: 1,
        score: 0.91,
      },
    ];
    vi.mocked(matchIngredients).mockResolvedValueOnce(matches);

    const out = await searchIngredients({ query: "cumin", limit: 3 });

    expect(generateEmbedding).toHaveBeenCalledWith("cumin");
    expect(matchIngredients).toHaveBeenCalledWith("cumin", [0.1, 0.2], 3);
    expect(out).toEqual({ searchMode: "hybrid", data: matches });
    // Aliases must survive to the agent (db/migrations/0012): the catalog is
    // named in USDA wording, so they are what identifies a row as the caller's
    // ingredient, and they're what an alias-adding update has to pass back.
    expect(out.data[0].aliases).toEqual(["cumin", "whole cumin"]);
  });

  it("falls back to the keyword RPC when the embedding is unavailable", async () => {
    // A failed Gemini call must not read to an agent as an empty catalog: the
    // trigram RPC covers the same rows, so the tool answers from it and names
    // the narrower ranking on its way out.
    vi.mocked(generateEmbedding).mockResolvedValueOnce(null);
    const matches = [makeKeywordMatch("ing-1", "Spices, cumin seed")];
    vi.mocked(searchIngredientsKeyword).mockResolvedValueOnce(matches);

    const out = await searchIngredients({ query: "cumin", limit: 5 });

    expect(searchIngredientsKeyword).toHaveBeenCalledWith("cumin", 5);
    expect(matchIngredients).not.toHaveBeenCalled();
    expect(out).toEqual({ searchMode: "keyword", data: matches });
  });

  it("names the ranking on every answer, so neither mode is silent", async () => {
    // The two modes carry different score fields; an agent that cannot tell
    // them apart reads a missing semantic_similarity as a zero match.
    vi.mocked(generateEmbedding).mockResolvedValueOnce(null);
    vi.mocked(searchIngredientsKeyword).mockResolvedValueOnce([]);
    const degraded = await searchIngredients({ query: "cumin", limit: 5 });

    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1]);
    vi.mocked(matchIngredients).mockResolvedValueOnce([]);
    const normal = await searchIngredients({ query: "cumin", limit: 5 });

    expect([degraded.searchMode, normal.searchMode]).toEqual([
      "keyword",
      "hybrid",
    ]);
  });

  it("translates a keyword-RPC failure into ToolError(search_failed)", async () => {
    vi.mocked(generateEmbedding).mockResolvedValueOnce(null);
    vi.mocked(searchIngredientsKeyword).mockRejectedValueOnce(
      new IngredientRepoError("match_failed", "trigram rpc exploded"),
    );

    const err = await searchIngredients({ query: "cumin", limit: 5 }).catch(
      (e: unknown) => e,
    );

    // The fallback is a narrower search, not a looser contract: an RPC failure
    // still has to surface as unavailable rather than as "no matches".
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe("search_failed");
  });

  it("translates IngredientRepoError into ToolError(search_failed)", async () => {
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1]);
    vi.mocked(matchIngredients).mockRejectedValueOnce(
      new IngredientRepoError("match_failed", "function missing"),
    );

    const err = await searchIngredients({ query: "cumin", limit: 5 }).catch(
      (e: unknown) => e,
    );

    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe("search_failed");
  });
});

describe("getIngredient", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the catalog row", async () => {
    const row = makeIngredient("ing-1", "cumin seed");
    vi.mocked(getIngredientById).mockResolvedValueOnce(row);

    await expect(getIngredient({ id: "ing-1" })).resolves.toEqual(row);
    expect(getIngredientById).toHaveBeenCalledWith("ing-1");
  });

  it("throws ToolError(not_found) for a missing id", async () => {
    vi.mocked(getIngredientById).mockResolvedValueOnce(null);

    await expect(getIngredient({ id: "missing" })).rejects.toMatchObject({
      name: "ToolError",
      code: "not_found",
    });
  });
});

describe("createIngredient", () => {
  beforeEach(() => vi.clearAllMocks());

  it("scales nutrition measured against the basis to per-100g", async () => {
    const row = makeIngredient("ing-1", "smoked paprika", { source: "manual" });
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1, 0.2]);
    vi.mocked(createIngredientRow).mockResolvedValueOnce(row);

    const out = await createIngredient({
      name: "smoked paprika",
      nutrition: { calories_kcal: 120, protein_g: 6 },
      nutrition_basis_g: 30,
      source: "manual",
    });

    expect(generateEmbedding).toHaveBeenCalledWith("smoked paprika");
    // The basis is arithmetic and nothing else: no food_portions key appears,
    // which is what stops a caller passing the same weight in both fields from
    // minting the portion twice.
    expect(createIngredientRow).toHaveBeenCalledWith({
      name: "smoked paprika",
      // 120 kcal / 6 g protein per 30 g → per-100g storage form
      nutrition: { calories_kcal: 400, protein_g: 20 },
      source: "manual",
      embedding: [0.1, 0.2],
    });
    expect(out).toEqual(row);
  });

  it("carries a last_checked stamp onto the new row", async () => {
    // An agent that sourced the figures it is creating the row from has, by
    // definition, just checked them.
    const checkedAt = "2026-09-22T14:03:00.000Z";
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1]);
    vi.mocked(createIngredientRow).mockResolvedValueOnce(
      makeIngredient("ing-1", "smoked paprika", { last_checked: checkedAt }),
    );

    await createIngredient({ name: "smoked paprika", last_checked: checkedAt, source: "manual" });

    expect(createIngredientRow).toHaveBeenCalledWith(
      expect.objectContaining({ last_checked: checkedAt }),
    );
  });

  // The vector has to span name + aliases like every other write path, or
  // agent-made rows match worse than identical rows made through the manager
  // UI. Asserted WITH aliases on purpose: with none, ingredientEmbeddingText
  // returns the bare name, so a name-only implementation passes either way.
  it("embeds name + aliases, not the bare name", async () => {
    const row = makeIngredient("ing-1", "Butter, without salt", { source: "manual" });
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1]);
    vi.mocked(createIngredientRow).mockResolvedValueOnce(row);

    await createIngredient({
      name: "Butter, without salt",
      aliases: ["unsalted butter", "Sweet Butter"],
      source: "manual",
    });

    expect(generateEmbedding).toHaveBeenCalledWith(
      "butter, without salt, unsalted butter, sweet butter",
    );
  });

  // A basis and a portion at the SAME weight store ONE entry: food_portions
  // is the column's only writer, so what the caller sends is exactly what is
  // stored, and a caller who names the same weight twice is not punished for
  // it.
  it("stores food_portions verbatim, never echoing the basis into it", async () => {
    const row = makeIngredient("ing-1", "smoked paprika", { source: "manual" });
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1]);
    vi.mocked(createIngredientRow).mockResolvedValueOnce(row);

    await createIngredient({
      name: "smoked paprika",
      nutrition: { calories_kcal: 100 },
      nutrition_basis_g: 25,
      food_portions: [{ gramWeight: 25, modifier: "tbsp" }],
      source: "manual",
    });

    expect(createIngredientRow).toHaveBeenCalledWith(
      expect.objectContaining({
        food_portions: [{ gramWeight: 25, modifier: "tbsp" }],
      }),
    );
  });

  it("throws ToolError(embedding_unavailable) without creating when embedding fails", async () => {
    vi.mocked(generateEmbedding).mockResolvedValueOnce(null);

    await expect(
      createIngredient({ name: "smoked paprika", source: "manual" }),
    ).rejects.toMatchObject({ name: "ToolError", code: "embedding_unavailable" });
    expect(createIngredientRow).not.toHaveBeenCalled();
  });

  it("translates a name collision into ToolError(conflict)", async () => {
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1]);
    vi.mocked(createIngredientRow).mockRejectedValueOnce(
      new IngredientRepoError("conflict", 'Ingredient "smoked paprika" already exists'),
    );

    await expect(
      createIngredient({ name: "smoked paprika", source: "manual" }),
    ).rejects.toMatchObject({ name: "ToolError", code: "conflict" });
  });

  // Since db/migrations/0011 an fdc_id collision raises the same repo kind as
  // a name collision. The message is the agent's only clue which one it hit —
  // if it names only the name, the agent retries with a varied name forever
  // against a USDA record that is already in the catalog.
  it("names both conflict causes and points at the recovery move", async () => {
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1]);
    vi.mocked(createIngredientRow).mockRejectedValueOnce(
      new IngredientRepoError("conflict", 'Ingredient "Butter, without salt" already exists'),
    );

    const err = await createIngredient({
      name: "Butter, without salt",
      fdc_id: 173410,
      source: "manual",
    }).catch((e: ToolError) => e);

    expect(err).toMatchObject({ name: "ToolError", code: "conflict" });
    expect((err as ToolError).message).toContain("name");
    expect((err as ToolError).message).toContain("fdc_id");
    expect((err as ToolError).message).toContain("search_ingredients");
  });
});

describe("updateIngredient", () => {
  beforeEach(() => vi.clearAllMocks());

  it("patches without touching the embedding when neither name nor aliases moves", async () => {
    const row = makeIngredient("ing-1", "cumin seed", { density_g_per_ml: 0.42 });
    vi.mocked(updateIngredientRow).mockResolvedValueOnce(row);

    const out = await updateIngredient({ id: "ing-1", density_g_per_ml: 0.42 });

    expect(generateEmbedding).not.toHaveBeenCalled();
    expect(getIngredientById).not.toHaveBeenCalled();
    expect(updateIngredientRow).toHaveBeenCalledWith("ing-1", { density_g_per_ml: 0.42 });
    expect(out).toEqual(row);
  });

  it("forwards the last_checked stamp an agent asserts", async () => {
    const checkedAt = "2026-09-22T14:03:00.000Z";
    const row = makeIngredient("ing-1", "cumin seed", { last_checked: checkedAt });
    vi.mocked(updateIngredientRow).mockResolvedValueOnce(row);

    const out = await updateIngredient({ id: "ing-1", last_checked: checkedAt });

    expect(updateIngredientRow).toHaveBeenCalledWith("ing-1", {
      last_checked: checkedAt,
    });
    expect(out.last_checked).toBe(checkedAt);
  });

  it("clears the stamp on an explicit null", async () => {
    vi.mocked(updateIngredientRow).mockResolvedValueOnce(
      makeIngredient("ing-1", "cumin seed"),
    );

    await updateIngredient({ id: "ing-1", last_checked: null });

    expect(updateIngredientRow).toHaveBeenCalledWith("ing-1", { last_checked: null });
  });

  it("replaces stored nutrition with values scaled from the basis", async () => {
    const row = makeIngredient("ing-1", "oat milk");
    vi.mocked(updateIngredientRow).mockResolvedValueOnce(row);

    await updateIngredient({
      id: "ing-1",
      nutrition: { calories_kcal: 60 },
      nutrition_basis_g: 240,
    });

    // 60 kcal per 240 g → 25 per 100 g, and the basis itself writes nothing:
    // food_portions must not appear in the patch. Create behaves identically.
    expect(updateIngredientRow).toHaveBeenCalledWith("ing-1", {
      nutrition: { calories_kcal: 25 },
    });
  });

  // The embedded text spans name + aliases, so a one-sided patch has to read
  // the row for the side the caller left out — otherwise renaming would drop
  // the aliases out of the vector and changing aliases wouldn't re-embed at all.
  it("re-embeds on rename, carrying the row's existing aliases into the text", async () => {
    const current = makeIngredient("ing-1", "cumin seed", { aliases: ["Ground Cumin"] });
    const row = makeIngredient("ing-1", "ground cumin");
    vi.mocked(getIngredientById).mockResolvedValueOnce(current);
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.3, 0.4]);
    vi.mocked(updateIngredientRow).mockResolvedValueOnce(row);

    await updateIngredient({ id: "ing-1", name: "ground cumin" });

    expect(generateEmbedding).toHaveBeenCalledWith("ground cumin, ground cumin");
    expect(updateIngredientRow).toHaveBeenCalledWith("ing-1", {
      name: "ground cumin",
      embedding: [0.3, 0.4],
    });
  });

  it("re-embeds on an aliases-only patch, carrying the row's existing name", async () => {
    const current = makeIngredient("ing-1", "Butter, without salt", { aliases: [] });
    vi.mocked(getIngredientById).mockResolvedValueOnce(current);
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.5]);
    vi.mocked(updateIngredientRow).mockResolvedValueOnce(current);

    await updateIngredient({ id: "ing-1", aliases: ["unsalted butter"] });

    expect(generateEmbedding).toHaveBeenCalledWith(
      "butter, without salt, unsalted butter",
    );
    expect(updateIngredientRow).toHaveBeenCalledWith("ing-1", {
      aliases: ["unsalted butter"],
      embedding: [0.5],
    });
  });

  it("embeds both sides when name and aliases move together, without a read", async () => {
    const row = makeIngredient("ing-1", "Butter, without salt");
    vi.mocked(getIngredientById).mockResolvedValueOnce(row);
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.6]);
    vi.mocked(updateIngredientRow).mockResolvedValueOnce(row);

    await updateIngredient({
      id: "ing-1",
      name: "Butter, without salt",
      aliases: ["unsalted butter", "sweet butter"],
    });

    expect(generateEmbedding).toHaveBeenCalledWith(
      "butter, without salt, unsalted butter, sweet butter",
    );
  });

  it("keeps the old vector (embedding undefined) when re-embedding fails", async () => {
    const row = makeIngredient("ing-1", "ground cumin");
    vi.mocked(getIngredientById).mockResolvedValueOnce(row);
    vi.mocked(generateEmbedding).mockResolvedValueOnce(null);
    vi.mocked(updateIngredientRow).mockResolvedValueOnce(row);

    await updateIngredient({ id: "ing-1", name: "ground cumin" });

    expect(updateIngredientRow).toHaveBeenCalledWith("ing-1", {
      name: "ground cumin",
      embedding: undefined,
    });
  });

  it("translates RepoError kinds (not_found, conflict)", async () => {
    vi.mocked(updateIngredientRow).mockRejectedValueOnce(
      new IngredientRepoError("not_found", "Ingredient missing not found"),
    );
    await expect(
      updateIngredient({ id: "missing", density_g_per_ml: 1 }),
    ).rejects.toMatchObject({ name: "ToolError", code: "not_found" });

    vi.mocked(getIngredientById).mockResolvedValueOnce(makeIngredient("ing-1", "sea salt"));
    vi.mocked(generateEmbedding).mockResolvedValueOnce([0.1]);
    vi.mocked(updateIngredientRow).mockRejectedValueOnce(
      new IngredientRepoError("conflict", 'Ingredient "salt" already exists'),
    );
    await expect(updateIngredient({ id: "ing-1", name: "salt" })).rejects.toMatchObject({
      name: "ToolError",
      code: "conflict",
    });
  });
});

// Parse-time contract enforced in server.ts's `call` before the handlers run:
// nutrition values are meaningless without the weight they were measured
// against.
describe("ingredient tool input schemas — nutrition requires a basis", () => {
  it("create: rejects nutrition without a basis, accepts it with one", () => {
    const noBasis = ingredientCreateToolInputSchema.safeParse({
      name: "smoked paprika",
      nutrition: { calories_kcal: 282 },
    });
    expect(noBasis.success).toBe(false);

    const withBasis = ingredientCreateToolInputSchema.safeParse({
      name: "smoked paprika",
      nutrition: { calories_kcal: 282 },
      nutrition_basis_g: 100,
    });
    expect(withBasis.success).toBe(true);
  });

  it("the refine issue points at the field and is the documented sentence", () => {
    // An agent once spiraled retrying food_portions shapes against a path-less
    // "requires a portion" error. Sending food_portions still cannot satisfy
    // the basis — but the basis is now a number, so the two are not
    // substitutable by shape, and the issue names the field it wants.
    const result = ingredientCreateToolInputSchema.safeParse({
      name: "smoked paprika",
      nutrition: { calories_kcal: 282 },
      food_portions: [{ gramWeight: 80, amount: 3, modifier: "sausages" }],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues[0];
      expect(issue.path).toEqual(["nutrition_basis_g"]);
      // One constant behind the thrown error and both model-facing
      // descriptions, so reading the docs and failing the call teach the same
      // sentence (see mcp.descriptions.test.ts).
      expect(issue.message).toBe(NUTRITION_BASIS_REQUIRED);
    }
  });

  it("create: a basis is not required without nutrition", () => {
    expect(ingredientCreateToolInputSchema.safeParse({ name: "bay leaf" }).success).toBe(true);
  });

  it("rejects a basis that is not a positive weight", () => {
    for (const basis of [0, -30]) {
      const result = ingredientCreateToolInputSchema.safeParse({
        name: "smoked paprika",
        nutrition: { calories_kcal: 282 },
        nutrition_basis_g: basis,
      });
      expect(result.success, `${basis} g should be rejected`).toBe(false);
    }
  });

  it("update: rejects nutrition without a basis, allows clearing with null", () => {
    const noBasis = ingredientUpdateToolInputSchema.safeParse({
      id: "ing-1",
      nutrition: { calories_kcal: 10 },
    });
    expect(noBasis.success).toBe(false);

    // null clears stored nutrition — no measurement involved, no basis needed
    const clearing = ingredientUpdateToolInputSchema.safeParse({
      id: "ing-1",
      nutrition: null,
    });
    expect(clearing.success).toBe(true);
  });
});

describe("deleteIngredient", () => {
  beforeEach(() => vi.clearAllMocks());

  it("hard-deletes and confirms", async () => {
    vi.mocked(deleteIngredientRow).mockResolvedValueOnce(undefined);

    await expect(deleteIngredient({ id: "ing-1" })).resolves.toEqual({
      id: "ing-1",
      deleted: true,
    });
    expect(deleteIngredientRow).toHaveBeenCalledWith("ing-1");
  });

  it("throws ToolError(not_found) for a missing id", async () => {
    vi.mocked(deleteIngredientRow).mockRejectedValueOnce(
      new IngredientRepoError("not_found", "Ingredient missing not found"),
    );

    await expect(deleteIngredient({ id: "missing" })).rejects.toMatchObject({
      name: "ToolError",
      code: "not_found",
    });
  });
});

describe("searchRecipes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("delegates to getRecipes with isLoggedIn=true", async () => {
    const { getRecipes } = await import("@/lib/recipes");
    vi.mocked(getRecipes).mockResolvedValueOnce({ data: recipeFixtures.slice(0, 2), count: 2 });
    const out = await searchRecipes({ query: "tofu" });
    expect(getRecipes).toHaveBeenCalledWith(expect.objectContaining({ query: "tofu", isLoggedIn: true }));
    expect(out.count).toBe(2);
    expect(out.data).toHaveLength(2);
  });

  it("asks for the relevance sort, the only one the tiers reach", async () => {
    // search_recipes_ranked runs for this sort alone, so an agent that did not
    // ask for it would be handed the newest matches rather than the best.
    const { getRecipes } = await import("@/lib/recipes");
    vi.mocked(getRecipes).mockResolvedValueOnce({ data: [], count: 0 });

    await searchRecipes({ query: "tofu" });

    expect(getRecipes).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "relevance" }),
    );
  });

  it("asks for newest when there is no query to rank", async () => {
    // A filter-only call (source/status) has nothing to be relevant to, and
    // relevance over an empty query would rank the whole corpus by nothing.
    const { getRecipes } = await import("@/lib/recipes");
    vi.mocked(getRecipes).mockResolvedValueOnce({ data: [], count: 0 });

    await searchRecipes({ status: "draft" });

    expect(getRecipes).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "newest" }),
    );
  });

  it("trims each result to id, both urls, name and description", async () => {
    const { getRecipes } = await import("@/lib/recipes");
    const fixture = recipeFixtures[0];
    vi.mocked(getRecipes).mockResolvedValueOnce({ data: [fixture], count: 1 });

    const out = await searchRecipes({ query: "tofu" });

    expect(out.data[0]).toEqual({
      id: fixture.id,
      pageUrl: `http://localhost:3000/recipes/${fixture.id}`,
      sourceUrl: fixture.url,
      name: fixture.name,
      description: fixture.description,
    });
    // Full-schema fields must not leak through search.
    expect(out.data[0]).not.toHaveProperty("metadata");
    expect(out.data[0]).not.toHaveProperty("source");
  });
});

describe("getRecipe", () => {
  beforeEach(() => vi.clearAllMocks());

  // One concept, one name, whichever tool answered: a bare `url` cannot say
  // which of the two it is.
  it("answers with both urls named apart and no bare url", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(
      makeRecipe("r1", "Mapo", { url: "https://seriouseats.com/mapo" }),
    );

    const out = await getRecipe({ id: "r1" });

    expect(out).not.toHaveProperty("url");
    expect(out.sourceUrl).toBe("https://seriouseats.com/mapo");
    expect(out.pageUrl).toBe("http://localhost:3000/recipes/r1");
  });

  // A recipe authored here has no upstream page, so the column holds its own
  // page and sourceUrl echoes it. The pair coinciding is the signal, and is
  // why neither can be reported under one name.
  it("echoes the stored column even when it is the recipe’s own page", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(
      makeRecipe("r1", "Mine", {
        url: "http://localhost:3000/recipes/r1",
        source: "custom",
      }),
    );

    const out = await getRecipe({ id: "r1" });

    expect(out.sourceUrl).toBe("http://localhost:3000/recipes/r1");
    expect(out.pageUrl).toBe(out.sourceUrl);
  });

  it("returns the recipe row when found", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(recipeFixtures[0]);
    const out = await getRecipe({ id: recipeFixtures[0].id });
    expect(out.id).toBe(recipeFixtures[0].id);
  });

  it("throws ToolError(not_found) when missing", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(null);
    await expect(getRecipe({ id: "missing" })).rejects.toBeInstanceOf(ToolError);
  });

  it("hands back the hydrated ingredient groups, catalog rows attached", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(recipeFixtures[2]);

    const out = await getRecipe({ id: recipeFixtures[2].id });

    expect(out.ingredients.map((g) => g.name)).toEqual(["Meatballs", "Curry sauce", "Garnish"]);
    expect(out.ingredients[0].ingredients[0]).toMatchObject({
      id: "ri-1-lb-ground-chicken",
      raw_text: "1 lb ground chicken",
      quantity: 1,
      unit: "lb",
    });
    expect(out.instructions.map((g) => g.name)).toEqual(["Make the meatballs", "Build the curry"]);
    expect(out.metadata.schema).not.toHaveProperty("recipeIngredient");
    expect(out.metadata.schema).not.toHaveProperty("recipeInstructions");
  });

  it("replaces nutrition with the ingredient-derived per-serving values when fully covered", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    const base = recipeFixtures[0];
    // 100 g of a 2000 kcal / 40 g-protein per-100g catalog row, over 4
    // servings → 500 kcal / 10 g per serving.
    const flour = makeIngredient("ing-flour", "flour", {
      nutrition: { calories_kcal: 2000, protein_g: 40 },
    });
    const recipe = {
      ...base,
      ingredients: makeIngredientLines([makeMatchedIngredient("100 g flour", flour)]),
      servings_amount: 4,
      servings_unit: "servings",
      metadata: {
        ...base.metadata,
        schema: { ...base.metadata.schema, nutrition: { sodiumContent: "800 mg" } },
      },
    };
    vi.mocked(getRecipeById).mockResolvedValueOnce(recipe);

    const out = await getRecipe({ id: recipe.id });
    // All-or-nothing: sodium (recipe-only) does NOT fill the gap in the
    // ingredients view. servingSize is the derived denominator for these
    // numbers — one unit of what servings_unit counts.
    expect(out.metadata.schema.nutrition).toEqual({
      "@type": "NutritionInformation",
      servingSize: "1 serving",
      calories: "500 kcal",
      proteinContent: "10 g",
    });
  });

  it("publishes an uncounted recipe's nutrition per whole recipe", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(
      makeNutritionRecipeRow("r1", "Curry", { calories_kcal: 1400 }, { servings: null }),
    );

    const out = await getRecipe({ id: "r1" });
    expect(out.metadata.schema.nutrition).toEqual({
      "@type": "NutritionInformation",
      servingSize: "1 serving",
      calories: "1400 kcal",
    });
  });

  it("leaves the recipe's own nutrition when not fully covered", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    const base = recipeFixtures[0];
    const recipe = {
      ...base,
      ingredients: makeIngredientLines(["2 cups flour"]),
      servings_amount: 4,
      servings_unit: "servings",
      metadata: {
        ...base.metadata,
        schema: { ...base.metadata.schema, nutrition: { calories: "123 kcal" } },
      },
    };
    vi.mocked(getRecipeById).mockResolvedValueOnce(recipe);

    const out = await getRecipe({ id: recipe.id });
    expect(out.metadata.schema.nutrition).toEqual({ calories: "123 kcal" });
  });
});

describe("scaleRecipe", () => {
  beforeEach(() => vi.clearAllMocks());

  // Through the input schema, as the dispatcher calls it, so `actions` gets
  // its default and the wire shape is what is under test.
  const scale = (args: unknown) => scaleRecipe(recipeScaleInputSchema.parse(args));

  const stored = () =>
    makeRecipe("r1", "Garlic bread", {
      ingredients: makeIngredientLines(["2 cups flour", "3-5 cloves garlic", "salt to taste"]),
      servings_amount: 4,
      servings_unit: "servings",
    });

  it("scales a stored recipe, reading each line as the app does", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(stored());

    const out = await scale({
      recipe: { id: "r1" },
      actions: [{ type: "scale_to_servings", servings: 8 }],
    });

    expect(out.recipeId).toBe("r1");
    expect(out.state).toEqual({ ingredientScale: 2, nutritionPortions: null, rangeAnchors: {} });
    expect(out.servings).toEqual({ base: 4, baseIsDefault: false, current: 8, unit: "servings" });
    const [flour, garlic, salt] = out.ingredients[0].items;
    expect(flour).toMatchObject({
      id: "ri-2-cups-flour",
      index: 0,
      original: "2 cups flour",
      text: "4 cup (≈ 946 ml) flour",
      inRecipeUnit: { amount: { kind: "single", value: 4 }, unit: "cup" },
    });
    expect(garlic.text).toBe("6-10 cloves garlic");
    expect(salt).toMatchObject({ text: "salt to taste", reading: null, inRecipeUnit: null });
  });

  it("continues from a state it returned", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValue(stored());

    const first = await scale({
      recipe: { id: "r1" },
      actions: [{ type: "anchor_ingredient", ingredient: { index: 1 }, amount: 8 }],
    });
    // JSON is the wire, so the state goes back the way an agent would send it.
    const second = await scale({
      recipe: { id: "r1" },
      state: JSON.parse(JSON.stringify(first.state)),
      actions: [{ type: "split_portions", portions: 2 }],
    });

    expect(second.state).toEqual({ ingredientScale: 2, nutritionPortions: 2, rangeAnchors: { 1: 4 } });
    expect(second.ingredients[0].items[1].text).toBe("8 cloves garlic");
  });

  it("refuses a state that does not fit the recipe", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(stored());

    await expect(
      scale({
        recipe: { id: "r1" },
        state: { ingredientScale: 1, nutritionPortions: null, rangeAnchors: { 0: 2 } },
      }),
    ).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("fails an action that cannot apply, naming it", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(stored());

    await expect(
      scale({
        recipe: { id: "r1" },
        actions: [{ type: "anchor_ingredient", ingredient: { index: 2 }, amount: 1 }],
      }),
    ).rejects.toMatchObject({
      code: "invalid_action",
      message: expect.stringMatching(/^actions\[0\] \(anchor_ingredient\): /),
    });
  });

  it("answers not_found for a missing recipe", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(null);
    await expect(scale({ recipe: { id: "nope" } })).rejects.toMatchObject({ code: "not_found" });
  });

  it("reports the same nutrition get_recipe does, per displayed portion", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(
      makeNutritionRecipeRow("r1", "Curry", { calories_kcal: 1400 }),
    );

    const out = await scale({
      recipe: { id: "r1" },
      actions: [{ type: "split_portions", portions: 7 }],
    });
    expect(out.nutrition).toEqual({
      servingSize: "1 portion",
      label: "per portion",
      portions: 7,
      calories: "200 kcal",
    });
  });

  it("scales an inline recipe with no database read, naming its lines by position", async () => {
    const { getRecipeById } = await import("@/lib/recipes");

    const out = await scale({
      recipe: {
        ingredients: [
          { ingredients: [{ raw_text: "1 cup rice" }, { id: "mine", raw_text: "2 cups water" }] },
          { name: "Garnish", ingredients: [{ raw_text: "1 tbsp butter" }] },
        ],
      },
      actions: [{ type: "scale_by_factor", factor: 3 }],
    });

    expect(getRecipeById).not.toHaveBeenCalled();
    expect(out).not.toHaveProperty("recipeId");
    expect(out.servings).toEqual({ base: 1, baseIsDefault: true, current: 3, unit: null });
    expect(out.ingredients.map((g) => g.heading)).toEqual([null, "Garnish"]);
    expect(out.ingredients.flatMap((g) => g.items.map((l) => l.id))).toEqual([
      "line-0",
      "mine",
      "line-2",
    ]);
    expect(out.ingredients[1].items[0].text).toBe("3 tbsp (≈ 44 ml) butter");
    expect(out.nutrition).toBeNull();
  });

  it("anchors an inline line by the id its answer gave it", async () => {
    const recipe = { ingredients: [{ ingredients: [{ raw_text: "2 cups flour" }] }] };
    const out = await scale({
      recipe,
      actions: [{ type: "anchor_ingredient", ingredient: { id: "line-0" }, amount: 1 }],
    });
    expect(out.state.ingredientScale).toBe(0.5);
  });

  it("rounds by default and states exact amounts when asked", async () => {
    const recipe = {
      ingredients: [{ ingredients: [{ raw_text: "2/3 cup sugar" }, { raw_text: "6 pounds (2.75kg) brisket" }] }],
    };
    const actions = [{ type: "scale_by_factor", factor: 2 / 3 }];

    const rounded = await scale({ recipe, actions });
    expect(rounded.amounts).toBe("rounded");
    expect(rounded.ingredients[0].items.map((l) => [l.text, l.note])).toEqual([
      ["7 tbsp (≈ 105 ml) sugar", "rounded from 0.444 cup"],
      ["4 lb (1.8 kg) brisket", undefined],
    ]);

    const exact = await scale({ recipe, actions, amounts: "exact" });
    expect(exact.ingredients[0].items.map((l) => l.text)).toEqual([
      "0.444 cup sugar",
      "4 lb (1.833 kg) brisket",
    ]);
  });

  it("rejects a recipe given by id and inline at once", () => {
    expect(
      recipeScaleInputSchema.safeParse({
        recipe: { id: "r1", ingredients: [] },
      }).success,
    ).toBe(false);
  });
});

describe("getToken", () => {
  beforeEach(() => vi.clearAllMocks());

  it("mints a 5-minute token scoped to an existing recipe", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(recipeFixtures[0]);

    const out = await getToken({ id: recipeFixtures[0].id });

    expect(out.recipeId).toBe(recipeFixtures[0].id);
    expect(out.expiresInSeconds).toBe(300);
    // The token is a real, verifiable recipe token bound to this id.
    expect(await verifyRecipeToken(out.token, recipeFixtures[0].id)).toBe(true);
    expect(await verifyRecipeToken(out.token, "some-other-id")).toBe(false);
  });

  it("throws ToolError(not_found) for a missing recipe", async () => {
    const { getRecipeById } = await import("@/lib/recipes");
    vi.mocked(getRecipeById).mockResolvedValueOnce(null);
    await expect(getToken({ id: "missing" })).rejects.toBeInstanceOf(ToolError);
  });
});

describe("createRecipeDetailed", () => {
  beforeEach(() => vi.clearAllMocks());

  it("delegates to createRecipeRow and passes through the row", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    const inserted = {
      id: "new-id",
      url: "https://example.com/r",
      source: "example.com",
      status: "draft",
      metadata: { schema: { name: "New" } },
    } as never;
    vi.mocked(createRecipeRow).mockResolvedValueOnce(inserted);

    const out = await createRecipeDetailed({
      url: "https://example.com/r",
      source: "example.com",
      schema: { name: "New" },
    });
    expect(out.id).toBe("new-id");
    expect(createRecipeRow).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://example.com/r", source: "example.com" }),
    );
  });

  it("defaults url to the recipe's own canonical page when omitted", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce({
      id: "x",
      url: "u",
      source: "s",
      status: "draft",
      metadata: { schema: { name: "New" } },
    } as never);

    await createRecipeDetailed({ source: "example.com", schema: { name: "New" } });

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(arg.url).toBe(`http://localhost:3000/recipes/${arg.id}`);
  });

  // The other half of that same default: no url means the recipe is authored
  // on this instance, which is what "custom" marks. The pair has to move
  // together — a row that got the canonical URL but kept a scraped-looking
  // source would show a Re-scrape button pointed at its own page.
  it("defaults source to custom when url is omitted", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce({
      id: "x",
      url: "u",
      source: "s",
      status: "draft",
      metadata: { schema: { name: "New" } },
    } as never);

    await createRecipeDetailed({ schema: { name: "New" } });

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.source).toBe("custom");
    expect(arg.url).toBe(`http://localhost:3000/recipes/${arg.id}`);
  });

  // The inbound Schema.org edge: a scrape's recipeIngredient becomes ingredient
  // groups at the tool boundary and never reaches the stored schema.
  it("turns schema.recipeIngredient into ingredient groups", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce({
      id: "x",
      url: "u",
      source: "s",
      status: "draft",
      ingredients: [],
      metadata: { schema: { name: "New" } },
    } as never);

    await createRecipeDetailed({
      source: "example.com",
      schema: {
        name: "New",
        recipeIngredient: ["1 tsp salt", { name: "1 egg", group: "Batter" }],
      },
    });

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.schema).not.toHaveProperty("recipeIngredient");
    expect(arg.ingredients).toEqual([
      { ingredients: [{ raw_text: "1 tsp salt" }] },
      { name: "Batter", ingredients: [{ raw_text: "1 egg" }] },
    ]);
  });

  // The same edge for the steps: HowTo objects become instruction groups and
  // never reach the stored schema.
  it("turns schema.recipeInstructions into instruction groups", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce({
      id: "x",
      url: "u",
      source: "s",
      status: "draft",
      ingredients: [],
      instructions: [],
      metadata: { schema: { name: "New" } },
    } as never);

    await createRecipeDetailed({
      source: "example.com",
      schema: {
        name: "New",
        recipeInstructions: [
          { "@type": "HowToStep", text: "Mix.", name: "Mix", timeRequired: "PT2M" },
          { "@type": "HowToStep", text: "Bake." },
        ],
      },
    });

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.schema).not.toHaveProperty("recipeInstructions");
    expect(arg.instructions).toEqual([
      { steps: [{ text: "Mix.", name: "Mix", seconds: 120 }, { text: "Bake." }] },
    ]);
  });

  it("keeps an explicit source rather than defaulting it", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce({
      id: "x",
      url: "u",
      source: "s",
      status: "draft",
      metadata: { schema: { name: "New" } },
    } as never);

    await createRecipeDetailed({ source: "instagram.com", schema: { name: "New" } });

    expect(vi.mocked(createRecipeRow).mock.calls[0][0].source).toBe("instagram.com");
  });

  it("ignores cookingNotes and returns a warning explaining why", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce({
      id: "x",
      url: "u",
      source: "s",
      status: "draft",
      metadata: { schema: { name: "New" } },
    } as never);

    const out = await createRecipeDetailed({
      source: "example.com",
      schema: { name: "New", cookingNotes: "should be stripped" },
    });

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.schema).not.toHaveProperty("cookingNotes");
    expect(out.warnings?.[0]).toMatch(/cookingNotes is read-only/);
    expect(out.pageUrl).toBe("http://localhost:3000/recipes/x");
  });

  // Two urls, two jobs: sourceUrl is the upstream page /rescrape re-fetches,
  // and pageUrl is where to send a person to look at what was just created.
  it("answers with both urls named apart", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(
      makeRecipe("new-id", "New", {
        url: "https://example.com/r",
        source: "example.com",
      }),
    );

    const out = await createRecipeDetailed({
      url: "https://example.com/r",
      source: "example.com",
      schema: { name: "New" },
    });

    expect(out).not.toHaveProperty("url");
    expect(out.sourceUrl).toBe("https://example.com/r");
    expect(out.pageUrl).toBe("http://localhost:3000/recipes/new-id");
  });

  it("translates RecipeRepoError to ToolError(create_failed)", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockRejectedValueOnce(new RecipeRepoError("insert_failed", "RLS"));
    await expect(
      createRecipeDetailed({ url: "https://example.com/r", source: "x", schema: { name: "X" } }),
    ).rejects.toMatchObject({ code: "create_failed" });
  });
});

describe("createRecipeSimple", () => {
  beforeEach(() => vi.clearAllMocks());

  // A flat list of strings is exactly one nameless group on both sides — the
  // shape that carries no group headings, no sections and no step timers. Goes
  // through the validator because that is where a step string becomes the
  // `{ text }` HowToStep the grouping reads.
  it("turns the string arrays into one nameless group each", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "Mapo Tofu"));

    await createRecipeSimple(
      recipeCreateSimpleInputSchema.parse({
        name: "Mapo Tofu",
        recipeIngredient: ["1 block tofu", "1 tbsp doubanjiang"],
        recipeInstructions: ["Fry the paste.", "Add the tofu."],
      }),
    );

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.ingredients).toEqual([
      { ingredients: [{ raw_text: "1 block tofu" }, { raw_text: "1 tbsp doubanjiang" }] },
    ]);
    expect(arg.instructions).toEqual([
      { steps: [{ text: "Fry the paste." }, { text: "Add the tofu." }] },
    ]);
  });

  // The `group` extension is how a page's own ingredient headings reach the
  // stored groups. Groups come out in first-appearance order and every bare
  // string joins the one nameless group, wherever in the array it sits.
  it("builds the named groups a page's { name, group } lines ask for", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "Mapo Tofu"));

    await createRecipeSimple(
      recipeCreateSimpleInputSchema.parse({
        name: "Mapo Tofu",
        recipeIngredient: [
          "1 block tofu",
          { name: "1 tbsp doubanjiang", group: "Sauce" },
          { name: "2 tsp cornstarch", group: "Slurry" },
          { name: "1 tsp soy sauce", group: "Sauce" },
          "2 scallions",
        ],
      }),
    );

    expect(vi.mocked(createRecipeRow).mock.calls[0][0].ingredients).toEqual([
      { ingredients: [{ raw_text: "1 block tofu" }, { raw_text: "2 scallions" }] },
      {
        name: "Sauce",
        ingredients: [{ raw_text: "1 tbsp doubanjiang" }, { raw_text: "1 tsp soy sauce" }],
      },
      { name: "Slurry", ingredients: [{ raw_text: "2 tsp cornstarch" }] },
    ]);
  });

  // Steps group BY RUN, so the two top-level stretches stay on either side of
  // the section rather than merging — and a bare string sits in a run beside a
  // HowToStep, since the validator has already wrapped it as one.
  it("keeps a page's HowToSections as named runs between the top-level steps", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "Mapo Tofu"));

    await createRecipeSimple(
      recipeCreateSimpleInputSchema.parse({
        name: "Mapo Tofu",
        recipeInstructions: [
          "Press the tofu.",
          { "@type": "HowToStep", text: "Mince the garlic." },
          {
            "@type": "HowToSection",
            name: "Sauce",
            itemListElement: [{ "@type": "HowToStep", text: "Fry the paste." }],
          },
          { "@type": "HowToStep", text: "Serve." },
        ],
      }),
    );

    expect(vi.mocked(createRecipeRow).mock.calls[0][0].instructions).toEqual([
      { steps: [{ text: "Press the tofu." }, { text: "Mince the garlic." }] },
      { name: "Sauce", steps: [{ text: "Fry the paste." }] },
      { steps: [{ text: "Serve." }] },
    ]);
  });

  // A timer needs both halves: the duration is dropped from a step with no
  // name, because there would be nothing to label the timer with.
  it("turns a labelled step's timeRequired into the timer's seconds", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await createRecipeSimple(
      recipeCreateSimpleInputSchema.parse({
        name: "X",
        recipeInstructions: [
          {
            "@type": "HowToStep",
            name: "Simmer",
            text: "Simmer until thick.",
            timeRequired: "PT10M",
          },
          { "@type": "HowToStep", text: "Serve.", timeRequired: "PT5M" },
        ],
      }),
    );

    expect(vi.mocked(createRecipeRow).mock.calls[0][0].instructions).toEqual([
      {
        steps: [
          { text: "Simmer until thick.", name: "Simmer", seconds: 600 },
          { text: "Serve." },
        ],
      },
    ]);
  });

  it("derives source from the url's host, without the www", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await createRecipeSimple({ name: "X", url: "https://www.seriouseats.com/mapo" });

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.source).toBe("seriouseats.com");
    expect(arg.url).toBe("https://www.seriouseats.com/mapo");
  });

  it("gives a recipe with no url its own page on this instance, sourced custom", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await createRecipeSimple({ name: "X" });

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.url).toBe(`http://localhost:3000/recipes/${arg.id}`);
    expect(arg.source).toBe("custom");
  });

  // A url on this instance is this app's own page, not a site to re-scrape.
  // Storing the host there is what migration 0015 had to undo.
  it("treats a url on this instance as the user's own recipe", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await createRecipeSimple({ name: "X", url: "http://localhost:3000/recipes/abc" });

    expect(vi.mocked(createRecipeRow).mock.calls[0][0].source).toBe("custom");
  });

  it("leaves status to the repo's default", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await createRecipeSimple({ name: "X" });

    expect(vi.mocked(createRecipeRow).mock.calls[0][0].status).toBeUndefined();
  });

  // Through the validator, because the coercion is the point: JSON-LD spells a
  // yield as a bare number and parseYield reads the string form.
  it("hands a numeric yield to the repo as a string", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await createRecipeSimple(
      recipeCreateSimpleInputSchema.parse({ name: "X", recipeYield: 4 }),
    );

    expect(vi.mocked(createRecipeRow).mock.calls[0][0].schema.recipeYield).toBe("4");
  });

  // The whole point of pasting a page's JSON-LD: the keys the app has no use
  // for are dropped, not stored and not rejected.
  it("keeps a scrape's image, nutrition and unknown keys out of the stored schema", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await createRecipeSimple(
      recipeCreateSimpleInputSchema.parse({
        name: "X",
        image: "https://example.com/x.jpg",
        nutrition: { calories: "200 kcal" },
        aggregateRating: { ratingValue: 5 },
      }),
    );

    const { schema } = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(schema).not.toHaveProperty("image");
    expect(schema).not.toHaveProperty("nutrition");
    expect(schema).not.toHaveProperty("aggregateRating");
    expect(schema.name).toBe("X");
  });

  it("answers with the row's id and its page here, and nothing else", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(makeRecipe("new-id", "X"));

    await expect(createRecipeSimple({ name: "X" })).resolves.toEqual({
      created: true,
      id: "new-id",
      url: "http://localhost:3000/recipes/new-id",
    });
  });

  // The answer is where to SEE the new recipe, which is never the page it was
  // taken from. That page stays in the stored column, because it is what
  // /rescrape re-fetches and what source is read off.
  it("answers with its own page even for a recipe scraped from one", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockResolvedValueOnce(
      makeRecipe("new-id", "X", {
        url: "https://www.seriouseats.com/mapo",
        source: "seriouseats.com",
      }),
    );

    await expect(
      createRecipeSimple({ name: "X", url: "https://www.seriouseats.com/mapo" }),
    ).resolves.toEqual({
      created: true,
      id: "new-id",
      url: "http://localhost:3000/recipes/new-id",
    });

    const arg = vi.mocked(createRecipeRow).mock.calls[0][0];
    expect(arg.url).toBe("https://www.seriouseats.com/mapo");
    expect(arg.source).toBe("seriouseats.com");
  });

  it("translates RecipeRepoError to ToolError(create_failed)", async () => {
    const { createRecipeRow } = await import("@/lib/recipes");
    vi.mocked(createRecipeRow).mockRejectedValueOnce(new RecipeRepoError("insert_failed", "RLS"));
    await expect(createRecipeSimple({ name: "X" })).rejects.toMatchObject({
      code: "create_failed",
    });
  });
});

describe("updateRecipe", () => {
  beforeEach(() => vi.clearAllMocks());

  it("delegates the promoted scalars to updateRecipeRow as top-level fields", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const existing = recipeFixtures[0];
    vi.mocked(updateRecipeRow).mockResolvedValueOnce({
      ...existing,
      description: "patched",
    });

    const out = await updateRecipe({ id: existing.id, description: "patched" });
    expect(out.description).toBe("patched");
    expect(updateRecipeRow).toHaveBeenCalledWith(
      existing.id,
      expect.objectContaining({ description: "patched" }),
    );
  });

  it("reduces the times from ISO to column seconds, keeping absent distinct from null", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const existing = recipeFixtures[0];
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(existing);

    await updateRecipe({
      id: existing.id,
      times: { prep: "PT15M", cook: null },
    });

    // `undefined` must survive as absent — "leave the total alone" — where
    // null is a clear. Collapsing the two would make every patch that sets one
    // time wipe the others.
    const [, patch] = vi.mocked(updateRecipeRow).mock.calls[0];
    expect(patch.times).toEqual({ prep: 900, cook: null, total: undefined });
  });

  it("still merges what the blob is the source of", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const existing = recipeFixtures[0];
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(existing);

    await updateRecipe({ id: existing.id, schema: { recipeCuisine: "Thai" } });
    expect(updateRecipeRow).toHaveBeenCalledWith(
      existing.id,
      expect.objectContaining({ schema: { recipeCuisine: "Thai" } }),
    );
  });

  // Rejected rather than stripped, for the reason the yield is: an agent that
  // sends schema.name and gets a 200 has every reason to think it renamed the
  // recipe. The thrown message is the same constant the description renders.
  it.each(["name", "description", "notes", "image"])(
    "rejects schema.%s rather than silently dropping it",
    async (key) => {
      const { updateRecipeRow } = await import("@/lib/recipes");
      await expect(
        updateRecipe({
          id: recipeFixtures[0].id,
          schema: { [key]: "sent the old way" },
        } as never),
      ).rejects.toThrow(/not accepted on update/);
      expect(updateRecipeRow).not.toHaveBeenCalled();
    },
  );

  it("answers with both urls named apart", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(
      makeRecipe("r1", "Mapo", { url: "https://seriouseats.com/mapo" }),
    );

    const out = await updateRecipe({ id: "r1", description: "x" });

    expect(out).not.toHaveProperty("url");
    expect(out.sourceUrl).toBe("https://seriouseats.com/mapo");
    expect(out.pageUrl).toBe("http://localhost:3000/recipes/r1");
  });

  // The one url a patch can set is the source page; the page url follows from
  // the id, so there is nothing to set.
  it("writes the source column from sourceUrl", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await updateRecipe({ id: "r1", sourceUrl: "https://seriouseats.com/mapo" });

    expect(updateRecipeRow).toHaveBeenCalledWith(
      "r1",
      expect.objectContaining({ url: "https://seriouseats.com/mapo" }),
    );
  });

  // The input object strips keys it does not declare, so a stray `url` would
  // otherwise read as a source page the agent successfully set.
  it("fails the call on a bare url rather than ignoring it", () => {
    expect(() =>
      parseRecipeUpdateArgs({ id: "r1", url: "https://seriouseats.com/mapo" }),
    ).toThrowError(
      expect.objectContaining({
        name: "ToolError",
        code: "invalid_input",
        message: expect.stringContaining("sourceUrl"),
      }),
    );
  });

  it("accepts a patch that names sourceUrl", () => {
    expect(
      parseRecipeUpdateArgs({ id: "r1", sourceUrl: "https://seriouseats.com/mapo" }),
    ).toEqual({ id: "r1", sourceUrl: "https://seriouseats.com/mapo" });
  });

  // A reworded line is re-matched after the call returns, and the agent cannot
  // tell which lines those are — so no line reports a match it might be about
  // to lose. The parse and the row id stay: an agent needs the ids to send the
  // list back.
  it("answers with no catalog match on any line", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const flour = makeIngredient("ing-flour", "Flour, all purpose");
    const existing = makeRecipe("r1", "Bread", {
      ingredients: makeIngredientLines([
        makeMatchedIngredient("100 g flour", flour),
        "a pinch of salt",
      ]),
    });
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(existing);

    const out = await updateRecipe({ id: "r1", description: "x" });

    const lines = out.ingredients.flatMap((group) => group.ingredients);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).not.toHaveProperty("ingredient_id");
      expect(line).not.toHaveProperty("match_status");
      expect(line).not.toHaveProperty("confidence");
      expect(line).not.toHaveProperty("ingredient");
    }
    expect(lines[0]).toMatchObject({
      raw_text: "100 g flour",
      quantity: 100,
      unit: "g",
    });
    expect(lines[0].id).toBe(existing.ingredients[0].ingredients[0].id);
  });

  // The groups themselves are untouched: a named group keeps its name, and an
  // ungrouped list stays one group with no name key.
  it("keeps the group structure while dropping the matches", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const existing = makeRecipe("r1", "Curry", {
      ingredients: [
        { name: "Sauce", ingredients: makeIngredientLines(["2 tbsp paste"])[0].ingredients },
        { ingredients: makeIngredientLines(["2 cups rice"])[0].ingredients },
      ],
    });
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(existing);

    const out = await updateRecipe({ id: "r1", description: "x" });

    expect(out.ingredients[0].name).toBe("Sauce");
    expect(out.ingredients[1]).not.toHaveProperty("name");
    expect(out.ingredients[1].ingredients[0].raw_text).toBe("2 cups rice");
  });

  it("ignores cookingNotes in the patch and returns a warning", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const existing = recipeFixtures[0];
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(existing);

    const out = await updateRecipe({
      id: existing.id,
      description: "patched",
      schema: { cookingNotes: "should be stripped" },
    });

    expect(updateRecipeRow).toHaveBeenCalledWith(
      existing.id,
      expect.objectContaining({ description: "patched", schema: {} }),
    );
    expect(out.warnings?.[0]).toMatch(/cookingNotes is read-only/);
  });

  it("passes ingredient groups through to the repo layer", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const existing = recipeFixtures[2];
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(existing);
    const ingredients = [
      { name: "Meatballs", ingredients: [{ id: "ri-1-lb-ground-chicken", raw_text: "1 lb ground chicken" }] },
    ];

    await updateRecipe({ id: existing.id, ingredients });

    expect(updateRecipeRow).toHaveBeenCalledWith(
      existing.id,
      expect.objectContaining({ ingredients, schema: undefined }),
    );
  });

  it("passes instruction groups through to the repo layer", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const existing = recipeFixtures[2];
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(existing);
    const instructions = makeSteps(["Mix.", "Bake."]);

    await updateRecipe({ id: existing.id, instructions });

    expect(updateRecipeRow).toHaveBeenCalledWith(
      existing.id,
      expect.objectContaining({ instructions, schema: undefined }),
    );
  });

  it("rejects schema.recipeInstructions with a ToolError naming the instructions field", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await expect(
      updateRecipe({
        id: "r1",
        schema: { recipeInstructions: [{ text: "Mix." }] } as never,
      }),
    ).rejects.toMatchObject({
      name: "ToolError",
      code: "invalid_input",
      message: expect.stringContaining("instructions"),
    });
    expect(updateRecipeRow).not.toHaveBeenCalled();
  });

  // Rejected, not stripped: a silently dropped yield looks to the agent like a
  // serving count it successfully set.
  it("rejects schema.recipeYield with a ToolError naming the servings field", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await expect(
      updateRecipe({
        id: "r1",
        schema: { recipeYield: "12 servings" } as never,
      }),
    ).rejects.toMatchObject({
      name: "ToolError",
      code: "invalid_input",
      message: expect.stringContaining("servings"),
    });
    expect(updateRecipeRow).not.toHaveBeenCalled();
  });

  it("passes servings and total_weight straight through to the repo patch", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await updateRecipe({
      id: "r1",
      servings: { amount: 8 },
      total_weight: { amount: 900, unit: "g" },
    });
    expect(updateRecipeRow).toHaveBeenCalledWith(
      "r1",
      expect.objectContaining({
        servings: { amount: 8 },
        totalWeight: { amount: 900, unit: "g" },
      }),
    );
  });

  // Absent means "leave the count alone"; null is the explicit clear. The two
  // have to stay distinguishable all the way to the column.
  it("forwards an explicit null amount as a clear", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(makeRecipe("r1", "X"));

    await updateRecipe({ id: "r1", servings: { amount: null } });
    expect(updateRecipeRow).toHaveBeenCalledWith(
      "r1",
      expect.objectContaining({ servings: { amount: null } }),
    );
  });

  // The stored schema has no recipeIngredient; silently stripping one an agent
  // sent would lose its edit, so the tool fails loudly and says what to send.
  it("rejects schema.recipeIngredient with a ToolError naming the ingredients field", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");

    await expect(
      updateRecipe({
        id: "r1",
        schema: { recipeIngredient: ["1 egg"] } as never,
      }),
    ).rejects.toMatchObject({
      name: "ToolError",
      code: "invalid_input",
      message: expect.stringContaining("ingredients"),
    });
    expect(updateRecipeRow).not.toHaveBeenCalled();
  });

  it("translates RecipeRepoError(not_found) to ToolError(not_found)", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockRejectedValueOnce(new RecipeRepoError("not_found", "missing"));
    await expect(updateRecipe({ id: "missing", status: "archived" })).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("clearCookingNotes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("clears the cooking notes column via updateRecipeRow", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    const existing = recipeFixtures[0];
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(existing);

    await clearCookingNotes({ id: existing.id });

    expect(updateRecipeRow).toHaveBeenCalledWith(existing.id, {
      cookingNotes: null,
    });
  });

  it("translates RecipeRepoError(not_found) to ToolError(not_found)", async () => {
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(updateRecipeRow).mockRejectedValueOnce(new RecipeRepoError("not_found", "missing"));
    await expect(clearCookingNotes({ id: "missing" })).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("deleteRecipe", () => {
  beforeEach(() => vi.clearAllMocks());

  it("delegates to archiveRecipe and returns archived status", async () => {
    const { archiveRecipe } = await import("@/lib/recipes");
    vi.mocked(archiveRecipe).mockResolvedValueOnce(undefined);

    const out = await deleteRecipe({ id: "r1" });
    expect(out).toEqual({ id: "r1", status: "archived" });
    expect(archiveRecipe).toHaveBeenCalledWith("r1");
  });

  it("translates RecipeRepoError(not_found) to ToolError(not_found)", async () => {
    const { archiveRecipe } = await import("@/lib/recipes");
    vi.mocked(archiveRecipe).mockRejectedValueOnce(new RecipeRepoError("not_found", "missing"));
    await expect(deleteRecipe({ id: "missing" })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("uploadRecipeImage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fetches via imageUrl, uploads, and writes the new URL into the image column", async () => {
    const storage = await import("@/lib/storage");
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(storage.fetchImageBytes).mockResolvedValueOnce({
      bytes: Buffer.from([1, 2, 3, 4]),
      contentType: "image/jpeg",
    });
    vi.mocked(storage.uploadRecipeImage).mockResolvedValueOnce(
      "https://cdn.example.com/r1-from-url.jpg",
    );
    const updated = {
      ...recipeFixtures[0],
      image: "https://cdn.example.com/r1-from-url.jpg",
    };
    vi.mocked(updateRecipeRow).mockResolvedValueOnce(updated);

    const out = await uploadRecipeImage({
      id: "r1",
      imageUrl: "https://example.com/foo.jpg",
    });

    expect(storage.fetchImageBytes).toHaveBeenCalledWith("https://example.com/foo.jpg");
    expect(storage.uploadRecipeImage).toHaveBeenCalledWith(
      "r1",
      expect.any(Buffer),
      "image/jpeg",
    );
    expect(updateRecipeRow).toHaveBeenCalledWith("r1", {
      image: "https://cdn.example.com/r1-from-url.jpg",
    });
    expect(out.image).toBe("https://cdn.example.com/r1-from-url.jpg");
  });

  it("translates StorageUploadError(unsupported_type) to ToolError(unsupported_type)", async () => {
    const storage = await import("@/lib/storage");
    vi.mocked(storage.fetchImageBytes).mockResolvedValueOnce({
      bytes: Buffer.from([1, 2, 3, 4]),
      contentType: "image/png",
    });
    vi.mocked(storage.uploadRecipeImage).mockRejectedValueOnce(
      new StorageUploadError("unsupported_type", "bad ct"),
    );
    await expect(
      uploadRecipeImage({ id: "r1", imageUrl: "https://example.com/foo.png" }),
    ).rejects.toMatchObject({ code: "unsupported_type" });
  });

  it("translates RecipeRepoError(not_found) to ToolError(not_found)", async () => {
    const storage = await import("@/lib/storage");
    const { updateRecipeRow } = await import("@/lib/recipes");
    vi.mocked(storage.fetchImageBytes).mockResolvedValueOnce({
      bytes: Buffer.from([1, 2, 3, 4]),
      contentType: "image/png",
    });
    vi.mocked(storage.uploadRecipeImage).mockResolvedValueOnce(
      "https://cdn.example.com/x.png",
    );
    vi.mocked(updateRecipeRow).mockRejectedValueOnce(
      new RecipeRepoError("not_found", "missing"),
    );
    await expect(
      uploadRecipeImage({ id: "missing", imageUrl: "https://example.com/foo.png" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("translates StorageUploadError(bad_url) from the URL fetch into ToolError(bad_url)", async () => {
    const storage = await import("@/lib/storage");
    vi.mocked(storage.fetchImageBytes).mockRejectedValueOnce(
      new StorageUploadError("bad_url", "private IP"),
    );
    await expect(
      uploadRecipeImage({ id: "r1", imageUrl: "http://10.0.0.1/x.png" }),
    ).rejects.toMatchObject({ code: "bad_url" });
  });

  it("translates StorageUploadError(too_large) from the URL fetch into ToolError(too_large)", async () => {
    const storage = await import("@/lib/storage");
    vi.mocked(storage.fetchImageBytes).mockRejectedValueOnce(
      new StorageUploadError("too_large", "10MB body"),
    );
    await expect(
      uploadRecipeImage({ id: "r1", imageUrl: "https://example.com/big.png" }),
    ).rejects.toMatchObject({ code: "too_large" });
  });
});
