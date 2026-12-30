import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.hoisted ensures these run before vi.mock factories, which are hoisted above imports
const mockFeatures = vi.hoisted(() => ({
  filterByOwnSource: false,
  filterByStatus: false,
}));

const mockGetSupabaseClient = vi.hoisted(() => vi.fn());
// Embedding generation hits the network; mock it. Default: no embedding
// available (null), so write paths don't set the column unless a test opts in.
const mockGenerateEmbedding = vi.hoisted(() => vi.fn().mockResolvedValue(null));
// The write paths schedule post-response ingredient normalization; mock the
// trigger so repo tests never start detached LangGraph runs. The reconcile
// stays REAL — the should-normalize tests exercise the actual line-set
// comparison.
const mockScheduleNormalization = vi.hoisted(() => vi.fn());
// The recipe_ingredients side of a read or write goes through
// @/lib/ingredients on the admin client. Mocked at the module boundary: what
// these tests care about is that the repo layer asks for the rows, joins them,
// and writes them in the documented order — not how they're fetched.
const mockGetRecipeIngredients = vi.hoisted(() => vi.fn());
const mockGetRecipeIngredientsByRecipeIds = vi.hoisted(() => vi.fn());
const mockGetCatalogForRows = vi.hoisted(() => vi.fn());
const mockInsertRecipeIngredientRows = vi.hoisted(() => vi.fn());
const mockUpdateRecipeIngredientRows = vi.hoisted(() => vi.fn());
const mockDeleteRecipeIngredientRows = vi.hoisted(() => vi.fn());

vi.mock("@/lib/features", () => ({ getFeatures: () => mockFeatures }));
// importOriginal keeps toVectorLiteral real — the embedding tests assert the
// actual bracketed pgvector literal the write paths produce.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, getSupabaseClient: mockGetSupabaseClient };
});
vi.mock("@/lib/embedding", () => ({ generateEmbedding: mockGenerateEmbedding }));
vi.mock("@/lib/normalization/trigger", () => ({
  scheduleNormalization: mockScheduleNormalization,
}));
vi.mock("@/lib/ingredients", () => ({
  getRecipeIngredients: mockGetRecipeIngredients,
  getRecipeIngredientsByRecipeIds: mockGetRecipeIngredientsByRecipeIds,
  getCatalogForRows: mockGetCatalogForRows,
  insertRecipeIngredientRows: mockInsertRecipeIngredientRows,
  updateRecipeIngredientRows: mockUpdateRecipeIngredientRows,
  deleteRecipeIngredientRows: mockDeleteRecipeIngredientRows,
}));

import {
  createRecipeRow,
  getRecipes,
  getRecipeById,
  getStatusCounts,
  RecipeRepoError,
  updateRecipeRow,
} from "@/lib/recipes";
import { recipeToMarkdown } from "@/lib/format";
import {
  ingredientRowFixtures,
  makeInstructionGroup,
  makeRecipeIngredientRow,
  makeStep,
  makeSteps,
} from "@/fixtures";
import type { RecipeDocument, SchemaRecipe } from "@/types/recipe";

/** The document the repo builds for `content`, for a scalar-only expectation. */
function markdownDoc(
  name: string,
  overrides: Partial<RecipeDocument> = {},
): RecipeDocument {
  return {
    schema: {},
    name,
    image: null,
    description: null,
    notes: null,
    cooking_notes: null,
    ingredients: [],
    instructions: [],
    prep_time: null,
    cook_time: null,
    total_time: null,
    servings_amount: null,
    servings_unit: null,
    total_weight_amount: null,
    total_weight_unit: null,
    ...overrides,
  };
}

beforeEach(() => {
  mockGetRecipeIngredients.mockReset().mockResolvedValue([]);
  mockGetRecipeIngredientsByRecipeIds.mockReset().mockResolvedValue(new Map());
  mockGetCatalogForRows.mockReset().mockResolvedValue(new Map());
  mockInsertRecipeIngredientRows.mockReset().mockResolvedValue(undefined);
  mockUpdateRecipeIngredientRows.mockReset().mockResolvedValue(undefined);
  mockDeleteRecipeIngredientRows.mockReset().mockResolvedValue(undefined);
  mockScheduleNormalization.mockClear();
});

/**
 * Builds a mock Supabase client whose query builder is fully chainable.
 * - Awaiting the builder (for getRecipes) resolves to { data, error, count }
 * - Calling .single() (for getRecipeById) resolves to { data: singleData, error: singleError }
 */
function makeSupabaseMock(opts: {
  data?: object[];
  count?: number;
  error?: object | null;
  singleData?: object | null;
  singleError?: object | null;
  /** What search_recipes_ranked answers with, for the relevance path. */
  ranked?: object[];
  rankedError?: object | null;
} = {}) {
  const {
    data = [],
    count = 0,
    error = null,
    singleData = null,
    singleError = null,
    ranked = [],
    rankedError = null,
  } = opts;

  const builder: Record<string, ReturnType<typeof vi.fn> | ((resolve: (v: unknown) => void, reject: (r: unknown) => void) => unknown)> = {
    select: vi.fn(),
    not: vi.fn(),
    range: vi.fn(),
    order: vi.fn(),
    in: vi.fn(),
    eq: vi.fn(),
    neq: vi.fn(),
    or: vi.fn(),
    ilike: vi.fn(),
    single: vi.fn().mockResolvedValue({ data: singleData, error: singleError }),
  };

  // Each chainable method returns the same builder
  (["select", "not", "range", "order", "in", "eq", "neq", "or", "ilike"] as const).forEach((key) => {
    (builder[key] as ReturnType<typeof vi.fn>).mockReturnValue(builder);
  });

  // Make the builder thenable so `await queryBuilder` works in getRecipes
  builder.then = (resolve: (v: unknown) => void, reject: (r: unknown) => void) =>
    Promise.resolve({ data, error, count }).then(resolve, reject);

  const client = {
    from: vi.fn().mockReturnValue(builder),
    rpc: vi.fn().mockResolvedValue({ data: ranked, error: rankedError }),
  };
  mockGetSupabaseClient.mockReturnValue(client);

  return { builder, client };
}

describe("getRecipes", () => {
  beforeEach(() => {
    mockFeatures.filterByOwnSource = false;
    mockFeatures.filterByStatus = false;
  });

  it("returns data and count from supabase", async () => {
    const data = [{ id: "1", url: "u", source: "s", ingredients: [], instructions: [], metadata: { schema: { name: "Pasta" } } }];
    makeSupabaseMock({ data, count: 1 });

    const result = await getRecipes();
    expect(result.data).toEqual(data);
    expect(result.count).toBe(1);
  });

  it("defaults to page 1 with range 0–23 and sort newest", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes();

    expect(builder.range).toHaveBeenCalledWith(0, 23);
    expect(builder.order).toHaveBeenCalledWith("created_at", { ascending: false });
  });

  it("calculates the correct range for page 2 with default page size", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ page: 2 });

    expect(builder.range).toHaveBeenCalledWith(24, 47);
  });

  it("respects a custom limit", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ page: 2, limit: 10 });

    expect(builder.range).toHaveBeenCalledWith(10, 19);
  });

  it("matches a query against the name, the catalog, or the line labels", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ query: "pasta" });

    expect(builder.or).toHaveBeenCalledWith(
      'name.ilike."%pasta%"' +
        ',ingredient_catalog_text.ilike."%pasta%"' +
        ',ingredient_line_text.ilike."%pasta%"',
    );
  });

  // The arm that reaches a line the catalog has no answer for: an unmatched
  // line is invisible to the catalog arm by construction.
  it("asks for the line labels as well as the catalog", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ query: "ginger" });

    const [filter] = builder.or.mock.calls.at(-1) as [string];
    expect(filter).toContain('ingredient_line_text.ilike."%ginger%"');
  });

  it("does not filter by query when none is provided", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes();

    // The status branch still emits its own `or`; none of them is the search.
    const calls = builder.or.mock.calls.flat();
    const isSearch = (c: unknown) =>
      typeof c === "string" &&
      (c.includes("ingredient_catalog_text") || c.includes("ingredient_line_text"));
    expect(calls.some(isSearch)).toBe(false);
  });

  // Unquoted, the comma would end the operand: PostgREST answers 400 PGRST100,
  // and a crafted query could name columns the app never selects.
  it("quotes a query so its commas cannot be read as filter syntax", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ query: "salt, table" });

    expect(builder.or).toHaveBeenCalledWith(
      'name.ilike."%salt, table%"' +
        ',ingredient_catalog_text.ilike."%salt, table%"' +
        ',ingredient_line_text.ilike."%salt, table%"',
    );
  });

  it("escapes quotes and backslashes in a query", async () => {
    // String.raw throughout, so what is written is what is compared: the query
    // is the five characters a " b \ c, and each special picks up a backslash.
    const { builder } = makeSupabaseMock();
    await getRecipes({ query: String.raw`a"b\c` });

    expect(builder.or).toHaveBeenCalledWith(
      String.raw`name.ilike."%a\"b\\c%"` +
        String.raw`,ingredient_catalog_text.ilike."%a\"b\\c%"` +
        String.raw`,ingredient_line_text.ilike."%a\"b\\c%"`,
    );
  });

  it("truncates an overlong query before quoting it", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ query: "x".repeat(250) });

    const [filter] = builder.or.mock.calls.at(-1) as [string];
    expect(filter).toContain(`%${"x".repeat(200)}%`);
    expect(filter).not.toContain("x".repeat(201));
  });

  it("applies status filter when filterByStatus is true", async () => {
    mockFeatures.filterByStatus = true;
    const { builder } = makeSupabaseMock();
    await getRecipes();

    expect(builder.eq).toHaveBeenCalledWith("status", "published");
  });

  it("does not apply status filter when filterByStatus is false", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes();

    expect(builder.eq).not.toHaveBeenCalled();
  });

  it("excludes archived recipes via or filter (includes null-status) when filterByStatus is false (logged-in)", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes();

    expect(builder.or).toHaveBeenCalledWith("status.neq.archived,status.is.null");
    expect(builder.neq).not.toHaveBeenCalled();
  });

  // Regression: null-status recipes were silently excluded by .neq("status","archived")
  // because NULL != 'archived' evaluates to NULL in PostgreSQL, not TRUE.
  // Note: mock cannot verify SQL NULL semantics — this test confirms the correct filter
  // method is called; validate against a real DB if this regresses in production.
  it("includes null-status recipes in the logged-in default view", async () => {
    const nullStatusRecipe = { id: "99", url: "u", source: "s", status: null, ingredients: [], instructions: [], metadata: { schema: { name: "Test" } } };
    const { builder } = makeSupabaseMock({ data: [nullStatusRecipe], count: 1 });
    const result = await getRecipes();

    // The correct .or() filter is what causes null rows to be returned in production;
    // the mock returns them regardless, but confirms the method call is the right one.
    expect(builder.or).toHaveBeenCalledWith("status.neq.archived,status.is.null");
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe("99");
  });

  it("does not apply or filter when filterByStatus is true (logged-out, published eq filter covers it)", async () => {
    mockFeatures.filterByStatus = true;
    const { builder } = makeSupabaseMock();
    await getRecipes();

    expect(builder.or).not.toHaveBeenCalled();
    expect(builder.neq).not.toHaveBeenCalled();
  });

  it("sorts by created_at ascending for 'oldest'", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ sort: "oldest" });

    expect(builder.order).toHaveBeenCalledWith("created_at", { ascending: true });
  });

  it("sorts by name ascending for 'name-asc'", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ sort: "name-asc" });

    expect(builder.order).toHaveBeenCalledWith("name", { ascending: true });
  });

  it("sorts by name descending for 'name-desc'", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ sort: "name-desc" });

    expect(builder.order).toHaveBeenCalledWith("name", { ascending: false });
  });

  it("returns empty data and zero count on supabase error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    makeSupabaseMock({ error: { message: "DB error" } });
    const result = await getRecipes();

    expect(result.data).toEqual([]);
    expect(result.count).toBe(0);
    expect(errorSpy).toHaveBeenCalledWith(
      "Supabase error fetching recipes:",
      expect.anything(),
    );
    errorSpy.mockRestore();
  });

  it("applies eq status filter and skips neq when status option is provided (logged-in)", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ status: "draft" });

    expect(builder.eq).toHaveBeenCalledWith("status", "draft");
    expect(builder.neq).not.toHaveBeenCalled();
  });

  it("applies eq status filter for archived when status=archived (logged-in)", async () => {
    const { builder } = makeSupabaseMock();
    await getRecipes({ status: "archived" });

    expect(builder.eq).toHaveBeenCalledWith("status", "archived");
    expect(builder.neq).not.toHaveBeenCalled();
  });
});

describe("getStatusCounts", () => {
  beforeEach(() => {
    mockFeatures.filterByOwnSource = false;
    mockFeatures.filterByStatus = false;
  });

  it("returns empty object on supabase error", async () => {
    makeSupabaseMock({ error: { message: "DB error" } });
    const result = await getStatusCounts();

    expect(result).toEqual({});
  });

  it("counts statuses from returned rows, including null-status rows under __null", async () => {
    makeSupabaseMock({
      data: [
        { status: "published" },
        { status: "published" },
        { status: "draft" },
        { status: "archived" },
        { status: null },
        { status: null },
      ],
    });
    const result = await getStatusCounts();

    expect(result).toEqual({ published: 2, draft: 1, archived: 1, __null: 2 });
  });

  it("matches a query against the name, the catalog, or the line labels", async () => {
    const { builder } = makeSupabaseMock({ data: [] });
    await getStatusCounts({ query: "pasta" });

    expect(builder.or).toHaveBeenCalledWith(
      'name.ilike."%pasta%"' +
        ',ingredient_catalog_text.ilike."%pasta%"' +
        ',ingredient_line_text.ilike."%pasta%"',
    );
  });

  // The chips count what the grid lists. Two requests answer one screen, so a
  // predicate differing by a character would have the chips claiming a total
  // the grid cannot produce.
  it("filters on exactly the same predicate getRecipes does", async () => {
    const search = (b: { or: ReturnType<typeof vi.fn> }) =>
      b.or.mock.calls.flat().find((arg: unknown): arg is string =>
        typeof arg === "string" && arg.includes("ingredient_catalog_text"),
      );

    for (const query of ["pasta", "salt, table", 'a"b(c)']) {
      const grid = makeSupabaseMock();
      await getRecipes({ query });
      const counts = makeSupabaseMock({ data: [] });
      await getStatusCounts({ query });

      expect(search(grid.builder)).toBeDefined();
      expect(search(grid.builder)).toBe(search(counts.builder));
    }
  });

  it("applies source eq filter when source is provided", async () => {
    const { builder } = makeSupabaseMock({ data: [] });
    await getStatusCounts({ source: "raymonds.recipes" });

    expect(builder.eq).toHaveBeenCalledWith("source", "raymonds.recipes");
  });

  it("does not apply any status eq or neq filter", async () => {
    const { builder } = makeSupabaseMock({ data: [] });
    await getStatusCounts();

    expect(builder.eq).not.toHaveBeenCalled();
    expect(builder.neq).not.toHaveBeenCalled();
  });

});

describe("getRecipeById", () => {
  it("returns the recipe when found", async () => {
    const recipe = { id: "42", url: "u", source: "s", ingredients: [], instructions: [], metadata: { schema: { name: "Pizza" } } };
    makeSupabaseMock({ singleData: recipe });

    const result = await getRecipeById("42");
    expect(result).toEqual(recipe);
  });

  it("returns null when record is not found", async () => {
    makeSupabaseMock({ singleData: null });

    const result = await getRecipeById("nonexistent");
    expect(result).toBeNull();
  });

  it("returns null on supabase error", async () => {
    makeSupabaseMock({ singleError: { message: "not found" } });

    const result = await getRecipeById("bad-id");
    expect(result).toBeNull();
  });

});

/**
 * Write-op mock — captures the row passed to insert()/update() so tests can
 * assert what columns are being set, then short-circuits the supabase chain
 * with the canned return payload.
 */
type SingleResult = { data: object | null; error: object | null };

function makeWriteSupabaseMock(opts: {
  selectSingle?: SingleResult;
  // A function sees the row being inserted, for tests that need the echo to
  // carry values the write path minted (ingredient row ids).
  insertSingle?: SingleResult | ((row: Record<string, unknown>) => SingleResult);
  updateSingle?: SingleResult;
} = {}) {
  const inserts: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];

  const selectChain = {
    eq: vi.fn(() => ({
      single: vi.fn().mockResolvedValue(opts.selectSingle ?? { data: null, error: null }),
    })),
  };

  const client = {
    from: vi.fn(() => ({
      select: vi.fn(() => selectChain),
      insert: vi.fn((row: Record<string, unknown>) => {
        inserts.push(row);
        const result =
          typeof opts.insertSingle === "function"
            ? opts.insertSingle(row)
            : (opts.insertSingle ?? { data: null, error: null });
        return {
          select: vi.fn(() => ({
            single: vi.fn().mockResolvedValue(result),
          })),
        };
      }),
      update: vi.fn((row: Record<string, unknown>) => {
        updates.push(row);
        return {
          eq: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi
                .fn()
                .mockResolvedValue(opts.updateSingle ?? { data: null, error: null }),
            })),
          })),
        };
      }),
    })),
  };

  mockGetSupabaseClient.mockReturnValue(client);
  return { client, inserts, updates };
}

describe("createRecipeRow", () => {
  beforeEach(() => {
    mockGenerateEmbedding.mockReset().mockResolvedValue(null);
  });

  it("stores the markdown rendering of the schema in content + the name column", async () => {
    const schema = { name: "Soup", description: "Hot broth." };
    const inserted = {
      id: "new",
      url: "https://example.com",
      source: "example.com",
      status: "draft",
      ingredients: [],
      instructions: [],
      metadata: { schema },
    };
    const { inserts } = makeWriteSupabaseMock({ insertSingle: { data: inserted, error: null } });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema,
    });

    expect(inserts[0]).toMatchObject({
      name: "Soup",
      content: recipeToMarkdown(
        markdownDoc("Soup", { description: "Hot broth." }),
      ),
      url: "https://example.com",
      source: "example.com",
      status: "draft",
    });
  });

  // The promoted scalars. Create is the inbound Schema.org edge, so `image`
  // arrives in either wire shape and is reduced to the single URL the column
  // holds — the same rule the yield follows two tests down. `cookingNotes` is
  // absent by design: it is authored in cooking mode, never on create.
  it("promotes image, description and notes to their columns", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: {
        name: "Soup",
        image: "https://cdn.example.com/soup.png",
        description: "Hot broth.",
        notes: "Salt at the end.",
      },
    });

    expect(inserts[0]).toMatchObject({
      image: "https://cdn.example.com/soup.png",
      description: "Hot broth.",
      notes: "Salt at the end.",
    });
  });

  it("takes the first entry of an array image", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Soup", image: ["https://cdn.example.com/a.png", "b.png"] },
    });

    expect(inserts[0].image).toBe("https://cdn.example.com/a.png");
  });

  // NULL is the one spelling of "this recipe has none" every reader branches
  // on, so a blank string must not reach the column as a second one.
  it("writes NULL for a blank or absent value", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Soup", description: "   ", image: "" },
    });

    expect(inserts[0]).toMatchObject({
      image: null,
      description: null,
      notes: null,
    });
  });

  // The zod schema is .passthrough(), so a scraper or a stale agent can still
  // send the three dropped keys. None may reach the stored blob.
  it("strips author, keywords and datePublished from the blob", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: {
        name: "Soup",
        author: { name: "Someone Else" },
        keywords: "weeknight",
        datePublished: "2020-01-01",
      } as never,
    });

    const blob = (inserts[0].metadata as { schema: object }).schema;
    expect(blob).not.toHaveProperty("author");
    expect(blob).not.toHaveProperty("keywords");
    expect(blob).not.toHaveProperty("datePublished");
  });

  it("includes the embedding as a pgvector literal when generation succeeds", async () => {
    mockGenerateEmbedding.mockResolvedValueOnce([0.1, 0.2, 0.3]);
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Vec" },
    });

    expect(inserts[0]).toMatchObject({ embedding: "[0.1,0.2,0.3]" });
  });

  // Create IS the inbound Schema.org edge, so the yield is parsed here and
  // nowhere downstream — and stripped from the blob it is parsed out of, so a
  // later reader cannot find a string to parse again.
  it("parses schema.recipeYield into the four columns and strips it from the blob", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: {
        name: "Kebabs",
        recipeYield: {
          "@type": "QuantitativeValue",
          value: 4,
          unitText: "kebabs",
          valueReference: { "@type": "QuantitativeValue", value: 454, unitText: "g" },
        },
      },
    });

    expect(inserts[0]).toMatchObject({
      servings_amount: 4,
      servings_unit: "kebabs",
      total_weight_amount: 454,
      total_weight_unit: "g",
    });
    expect(inserts[0].metadata).not.toHaveProperty("schema.recipeYield");
    expect(
      (inserts[0].metadata as { schema: Record<string, unknown> }).schema,
    ).not.toHaveProperty("recipeYield");
  });

  it("parses a plain-string yield the same way, with no weight", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Stew", recipeYield: "6-8 servings" },
    });

    // The range collapses to its midpoint, which is what every consumer read
    // from the string anyway.
    expect(inserts[0]).toMatchObject({
      servings_amount: 7,
      servings_unit: "servings",
      total_weight_amount: null,
    });
  });

  // An unparseable yield leaves the columns NULL rather than guessing: a wrong
  // serving count silently rescales the whole recipe.
  it("leaves the columns null for an unparseable yield", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Marinade", recipeYield: "Enough for one 350g brick of tofu" },
    });

    expect(inserts[0]).toMatchObject({
      servings_amount: null,
      servings_unit: null,
    });
  });

  // Nutrition is derived from the ingredient catalog on every read, so the
  // whole block goes rather than just its servingSize — a stored one could
  // only ever contradict the lines it claims to describe.
  it("strips the whole nutrition block, leaving the caller's object alone", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });
    const schema = {
      name: "Soup",
      nutrition: { calories: "300 kcal", servingSize: "1 cup" },
    } as never;

    await createRecipeRow({ url: "https://example.com", source: "example.com", schema });

    const stored = (inserts[0].metadata as { schema: object }).schema;
    expect(stored).not.toHaveProperty("nutrition");
    // The strip copies; the payload the MCP handler still owns is untouched.
    expect(schema).toHaveProperty("nutrition");
  });

  it("omits the embedding column when generation fails (null)", async () => {
    mockGenerateEmbedding.mockResolvedValueOnce(null);
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "NoVec" },
    });

    expect(inserts[0]).not.toHaveProperty("embedding");
  });

  it("throws RecipeRepoError(insert_failed) on Supabase error", async () => {
    makeWriteSupabaseMock({ insertSingle: { data: null, error: { message: "RLS" } } });

    await expect(
      createRecipeRow({
        url: "https://example.com",
        source: "example.com",
        schema: { name: "X" },
      }),
    ).rejects.toBeInstanceOf(RecipeRepoError);
  });

  it("writes the lines as rows and names them in the column, then schedules normalization", async () => {
    const { inserts } = makeWriteSupabaseMock({
      // The database echoes the column it just stored.
      insertSingle: (row) => ({
        data: { id: "new-id", ingredients: row.ingredients, instructions: [] },
        error: null,
      }),
    });

    const row = await createRecipeRow({
      id: "new-id",
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Soup" },
      ingredients: [
        { name: "Broth", ingredients: [{ raw_text: "1 tsp cumin" }] },
        { ingredients: [{ raw_text: "2 cups rice" }] },
      ],
    });

    // The column names ids the reconcile minted, and the rows carry the same
    // ids — PostgREST does not promise insertion order back, so nothing here
    // waits for the database to assign them.
    const stored = inserts[0].ingredients as Array<{ name?: string; ingredients: string[] }>;
    expect(stored.map((g) => g.name)).toEqual(["Broth", undefined]);
    const [cuminId, riceId] = [stored[0].ingredients[0], stored[1].ingredients[0]];
    expect(mockInsertRecipeIngredientRows).toHaveBeenCalledWith([
      expect.objectContaining({ id: cuminId, recipe_id: "new-id", raw_text: "1 tsp cumin", quantity: 1, unit: "tsp" }),
      expect.objectContaining({ id: riceId, recipe_id: "new-id", raw_text: "2 cups rice" }),
    ]);
    // The searchable text lists the lines, group headings and all.
    expect(inserts[0].content).toContain("### Broth");
    expect(inserts[0].content).toContain("- 2 cups rice");
    // The recipe row lands before its ingredient rows (FK), and the returned
    // recipe is already hydrated from them.
    expect(row.ingredients[1].ingredients[0]).toMatchObject({ id: riceId, raw_text: "2 cups rice" });
    expect(mockScheduleNormalization).toHaveBeenCalledWith("new-id");
  });

  it("does not schedule normalization when there are no ingredients", async () => {
    makeWriteSupabaseMock({
      insertSingle: { data: { id: "new-id", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Soup" },
    });

    expect(mockInsertRecipeIngredientRows).toHaveBeenCalledWith([]);
    expect(mockScheduleNormalization).not.toHaveBeenCalled();
  });

  it("strips a stray recipeIngredient key out of the blob", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      // The zod schema is passthrough, so an agent can still send the dead key.
      schema: { name: "Soup", recipeIngredient: ["1 tsp cumin"] } as never,
    });

    expect((inserts[0].metadata as { schema: object }).schema).not.toHaveProperty(
      "recipeIngredient",
    );
  });
});

describe("updateRecipeRow", () => {
  const existing = {
    id: "r1",
    url: "https://example.com",
    source: "example.com",
    status: "published",
    ingredients: [],
    instructions: [],
    servings_amount: 4,
    servings_unit: "kebabs",
    total_weight_amount: null,
    total_weight_unit: null,
    name: "Original",
    image: null,
    description: "Old blurb",
    notes: null,
    cooking_notes: null,
    metadata: { schema: {} },
  };

  // Three-way, like the times: the key absent leaves both columns alone, an
  // explicit null clears the count, a number sets it. `unit` moves separately so
  // correcting a count never restates what it counts.
  describe("servings", () => {
    it("sets the amount and leaves the stored unit alone", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { servings: { amount: 8 } });
      expect(updates[0]).toMatchObject({ servings_amount: 8 });
      expect(updates[0]).not.toHaveProperty("servings_unit");
    });

    it("clears the count on an explicit null", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { servings: { amount: null } });
      expect(updates[0].servings_amount).toBeNull();
    });

    it("writes neither column when the key is absent", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { schema: { description: "Fresh blurb" } });
      expect(updates[0]).not.toHaveProperty("servings_amount");
      expect(updates[0]).not.toHaveProperty("servings_unit");
    });

    it("sets the unit when one is given", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { servings: { amount: 8, unit: "wraps" } });
      expect(updates[0]).toMatchObject({ servings_amount: 8, servings_unit: "wraps" });
    });

    // The markdown's Yield line reads the columns, so a servings-only change
    // still has to re-render `content` — an untouched one leaves the embedded
    // text contradicting the row it describes.
    it("recomputes content from the saved count, not the replaced one", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { servings: { amount: 8 } });
      expect(updates[0].content).toContain("Yield: 8 kebabs");
    });

    it("never writes the yield back into the blob", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", {
        servings: { amount: 8 },
        schema: { description: "Fresh blurb" },
      });
      const stored = (updates[0].metadata as { schema: object }).schema;
      expect(stored).not.toHaveProperty("recipeYield");
    });
  });

  // Same three-way contract the servings have, one column at a time: absent
  // leaves it, blank clears it, a value sets it.
  describe("promoted scalars", () => {
    it("mirrors a schema patch into the columns", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", {
        image: "https://cdn.example.com/new.png",
        description: "Fresh blurb",
        notes: "Rest it longer.",
        cookingNotes: "Used Valentina.",
      });

      expect(updates[0]).toMatchObject({
        image: "https://cdn.example.com/new.png",
        description: "Fresh blurb",
        notes: "Rest it longer.",
        cooking_notes: "Used Valentina.",
      });
    });

    it("clears a column on a blank value", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { description: "", cookingNotes: "  " });
      expect(updates[0].description).toBeNull();
      expect(updates[0].cooking_notes).toBeNull();
    });

    it("leaves a column alone when its key is absent", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { description: "Fresh blurb" });
      expect(updates[0]).not.toHaveProperty("image");
      expect(updates[0]).not.toHaveProperty("notes");
      expect(updates[0]).not.toHaveProperty("cooking_notes");
    });

    // The /update route forwards a body with no image as `image: undefined`:
    // the key is present, and only its value says "leave it alone".
    it("leaves the image alone when the patch carries it as undefined", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { description: "Fresh blurb", image: undefined });
      expect(updates[0]).not.toHaveProperty("image");
    });
  });

  // The column has a now() default and no trigger, so the repo layer is what
  // keeps it moving — without this it would record creation time forever.
  describe("updated_at", () => {
    it("stamps the write", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", { description: "Fresh blurb" });
      expect(Date.parse(updates[0].updated_at as string)).not.toBeNaN();
    });

    it("does not stamp a patch that changes nothing", async () => {
      const { updates } = makeWriteSupabaseMock({
        selectSingle: { data: existing, error: null },
        updateSingle: { data: existing, error: null },
      });

      await updateRecipeRow("r1", {});
      expect(updates).toHaveLength(0);
    });
  });

  beforeEach(() => {
    mockGenerateEmbedding.mockReset().mockResolvedValue(null);
  });

  it("writes the name column and never a name back into the blob", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: existing, error: null },
      updateSingle: { data: existing, error: null },
    });

    await updateRecipeRow("r1", { name: "Renamed" });

    expect(updates[0]).toMatchObject({ name: "Renamed" });
    expect((updates[0].metadata as { schema: object }).schema).not.toHaveProperty(
      "name",
    );
  });

  // The column is NOT NULL and a listing has nothing else to show, so an empty
  // title box has to degrade to "no change" rather than to a nameless row.
  it("ignores a blank name rather than clearing the column", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: existing, error: null },
      updateSingle: { data: existing, error: null },
    });

    await updateRecipeRow("r1", { name: "   ", description: "Fresh blurb" });
    expect(updates[0]).not.toHaveProperty("name");
  });

  // The markdown's first two blocks are the title and the blurb, so either
  // changing has to re-render `content` the way a servings change does.
  it("recomputes content when only a promoted scalar changes", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: existing, error: null },
      updateSingle: { data: existing, error: null },
    });

    await updateRecipeRow("r1", { name: "Renamed" });
    expect(updates[0].content).toContain("# Renamed");
  });

  it("recomputes content as the markdown of the merged schema on any schema change", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: existing, error: null },
      updateSingle: { data: existing, error: null },
    });

    await updateRecipeRow("r1", { description: "Fresh blurb" });

    expect(updates[0]).toMatchObject({
      content: recipeToMarkdown({
        ...markdownDoc("Original", { description: "Fresh blurb" }),
        // The row's own count, untouched by this patch — the markdown always
        // describes the recipe as saved.
        servings_amount: existing.servings_amount,
        servings_unit: existing.servings_unit,
      }),
    });
  });

  it("sets the embedding from the merged schema when generation succeeds", async () => {
    mockGenerateEmbedding.mockResolvedValueOnce([0.5, 0.5]);
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: existing, error: null },
      updateSingle: { data: existing, error: null },
    });

    await updateRecipeRow("r1", { schema: { description: "Fresh blurb" } });

    expect(updates[0]).toMatchObject({ embedding: "[0.5,0.5]" });
  });

  it("leaves the embedding column untouched when generation fails (null)", async () => {
    mockGenerateEmbedding.mockResolvedValueOnce(null);
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: existing, error: null },
      updateSingle: { data: existing, error: null },
    });

    await updateRecipeRow("r1", { schema: { description: "Fresh blurb" } });

    expect(updates[0]).not.toHaveProperty("embedding");
  });

  it("does not touch name/content/embedding when schema patch omits the schema field", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: existing, error: null },
      updateSingle: { data: existing, error: null },
    });

    await updateRecipeRow("r1", { status: "archived" });

    expect(updates[0]).not.toHaveProperty("name");
    expect(updates[0]).not.toHaveProperty("content");
    expect(updates[0]).not.toHaveProperty("embedding");
    expect(updates[0]).toMatchObject({ status: "archived" });
    expect(mockGenerateEmbedding).not.toHaveBeenCalled();
  });

  // ── Ingredients: the reconcile and the four-statement write ──────────────
  //
  // Normalization guesses associations for lines that lack them, so the only
  // thing that gives it work is a line appearing or disappearing. Every other
  // edit — reword, reorder, regroup — leaves the rows (and the curation on
  // them) where they are.

  const cuminRow = makeRecipeIngredientRow("r1", 0, {
    id: "ri-0",
    raw_text: "1 tsp cumin",
    quantity: 1,
    unit: "tsp",
    name_text: "cumin",
    ingredient_id: "ing-cumin",
    match_status: "manual",
  });
  const riceRow = makeRecipeIngredientRow("r1", 1, {
    id: "ri-1",
    raw_text: "2 cups rice",
    quantity: 2,
    unit: "cup",
    name_text: "rice",
  });
  const withLines = {
    ...existing,
    ingredients: [{ name: "Rub", ingredients: ["ri-0"] }, { ingredients: ["ri-1"] }],
  };

  function mockLines(rows = [cuminRow, riceRow]) {
    mockGetRecipeIngredients.mockResolvedValue(rows);
    return makeWriteSupabaseMock({
      selectSingle: { data: withLines, error: null },
      updateSingle: { data: withLines, error: null },
    });
  }

  it("leaves the rows alone when the patch omits ingredients", async () => {
    mockLines();

    await updateRecipeRow("r1", { schema: { description: "Fresh blurb" } });

    expect(mockInsertRecipeIngredientRows).not.toHaveBeenCalled();
    expect(mockUpdateRecipeIngredientRows).not.toHaveBeenCalled();
    expect(mockDeleteRecipeIngredientRows).not.toHaveBeenCalled();
    expect(mockScheduleNormalization).not.toHaveBeenCalled();
  });

  it("renders the current lines into the searchable text on a schema-only patch", async () => {
    const { updates } = mockLines();

    await updateRecipeRow("r1", { schema: { description: "Fresh blurb" } });

    expect(updates[0].content).toContain("### Rub");
    expect(updates[0].content).toContain("- 1 tsp cumin");
    expect(updates[0].content).toContain("- 2 cups rice");
  });

  // The save keeps the association and hands the row to the run: a reworded
  // line's stored match answers for different words, and the matcher is what
  // replaces it. Nothing here nulls it in the meantime, so the line keeps
  // answering with nutrition until a better answer exists.
  it("rewords a line in place: re-parses its row, keeps its match, sends it for re-matching", async () => {
    const { updates } = mockLines();

    await updateRecipeRow("r1", {
      ingredients: [
        { name: "Rub", ingredients: [{ id: "ri-0", raw_text: "2 tsp ground cumin" }] },
        { ingredients: [{ id: "ri-1", raw_text: "2 cups rice" }] },
      ],
    });

    expect(mockUpdateRecipeIngredientRows).toHaveBeenCalledWith("r1", [
      expect.objectContaining({
        id: "ri-0",
        raw_text: "2 tsp ground cumin",
        quantity: 2,
        name_text: "ground cumin",
        ingredient_id: "ing-cumin",
        match_status: "manual",
      }),
    ]);
    expect(mockInsertRecipeIngredientRows).toHaveBeenCalledWith([]);
    expect(mockDeleteRecipeIngredientRows).toHaveBeenCalledWith("r1", []);
    expect(updates[0].ingredients).toEqual(withLines.ingredients);
    expect(updates[0].content).toContain("- 2 tsp ground cumin");
    expect(mockScheduleNormalization).toHaveBeenCalledWith("r1", ["ri-0"]);
  });

  // Only the reworded row is re-matchable. A line added in the same save has
  // no association to overrule, and the untouched line keeps its own.
  it("names only the reworded rows when a save also adds a line", async () => {
    mockLines();

    await updateRecipeRow("r1", {
      ingredients: [
        { name: "Rub", ingredients: [{ id: "ri-0", raw_text: "2 tsp ground cumin" }] },
        {
          ingredients: [
            { id: "ri-1", raw_text: "2 cups rice" },
            { raw_text: "1 tbsp butter" },
          ],
        },
      ],
    });

    expect(mockScheduleNormalization).toHaveBeenCalledWith("r1", ["ri-0"]);
  });

  it("reorders and regroups by rewriting the column alone", async () => {
    const { updates } = mockLines();

    await updateRecipeRow("r1", {
      ingredients: [
        { ingredients: [{ id: "ri-1", raw_text: "2 cups rice" }, { id: "ri-0", raw_text: "1 tsp cumin" }] },
      ],
    });

    expect(updates[0].ingredients).toEqual([{ ingredients: ["ri-1", "ri-0"] }]);
    expect(mockUpdateRecipeIngredientRows).toHaveBeenCalledWith("r1", []);
    expect(mockScheduleNormalization).not.toHaveBeenCalled();
  });

  it("adds a line: inserts its row, names it in the column, schedules normalization", async () => {
    const { updates } = mockLines();

    await updateRecipeRow("r1", {
      ingredients: [
        { name: "Rub", ingredients: [{ id: "ri-0", raw_text: "1 tsp cumin" }] },
        { ingredients: [{ id: "ri-1", raw_text: "2 cups rice" }, { raw_text: "1 tsp salt" }] },
      ],
    });

    const inserted = mockInsertRecipeIngredientRows.mock.calls[0][0];
    expect(inserted).toEqual([
      expect.objectContaining({ recipe_id: "r1", raw_text: "1 tsp salt", match_status: "unmatched" }),
    ]);
    expect(updates[0].ingredients).toEqual([
      { name: "Rub", ingredients: ["ri-0"] },
      { ingredients: ["ri-1", inserted[0].id] },
    ]);
    // No reworded row, so nothing the run may re-answer — a fresh row has no
    // association to overrule.
    expect(mockScheduleNormalization).toHaveBeenCalledWith("r1", []);
  });

  it("removes a line: prunes its row after the recipe row lands, schedules normalization", async () => {
    const { client } = mockLines();

    await updateRecipeRow("r1", {
      ingredients: [{ name: "Rub", ingredients: [{ id: "ri-0", raw_text: "1 tsp cumin" }] }],
    });

    expect(mockDeleteRecipeIngredientRows).toHaveBeenCalledWith("r1", ["ri-1"]);
    // Order is load-bearing: rows in, THEN the recipe row (the commit point —
    // the column is the index), THEN the prune. A crash before the recipe row
    // leaves unreferenced rows; after it, orphans. Neither loses anything a
    // reader can see.
    const recipeUpdate = (
      client.from.mock.results[1].value as { update: ReturnType<typeof vi.fn> }
    ).update;
    expect(mockInsertRecipeIngredientRows.mock.invocationCallOrder[0]).toBeLessThan(
      recipeUpdate.mock.invocationCallOrder[0],
    );
    expect(mockUpdateRecipeIngredientRows.mock.invocationCallOrder[0]).toBeLessThan(
      recipeUpdate.mock.invocationCallOrder[0],
    );
    expect(mockDeleteRecipeIngredientRows.mock.invocationCallOrder[0]).toBeGreaterThan(
      recipeUpdate.mock.invocationCallOrder[0],
    );
    expect(mockScheduleNormalization).toHaveBeenCalledWith("r1", []);
  });

  // A prune failing after the save landed must not fail the save — the rows
  // are unreferenced either way.
  it("does not fail the save when the prune fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockLines();
    mockDeleteRecipeIngredientRows.mockRejectedValueOnce(new Error("boom"));

    await expect(
      updateRecipeRow("r1", {
        ingredients: [{ name: "Rub", ingredients: [{ id: "ri-0", raw_text: "1 tsp cumin" }] }],
      }),
    ).resolves.toBeDefined();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  // A writer that carries no ids (a re-scrape, an agent posting bare text)
  // must not recreate every row: a line claims the row that says the same
  // thing, and the curation on it survives.
  it("carries an id-less line over to the row with the same text", async () => {
    const { updates } = mockLines();

    await updateRecipeRow("r1", {
      ingredients: [{ ingredients: [{ raw_text: "1 tsp cumin" }, { raw_text: "2 cups rice" }] }],
    });

    expect(mockInsertRecipeIngredientRows).toHaveBeenCalledWith([]);
    expect(mockDeleteRecipeIngredientRows).toHaveBeenCalledWith("r1", []);
    expect(updates[0].ingredients).toEqual([{ ingredients: ["ri-0", "ri-1"] }]);
    expect(mockScheduleNormalization).not.toHaveBeenCalled();
  });

  it("returns the recipe hydrated from the rows it just wrote, catalog attached", async () => {
    mockLines();
    mockGetCatalogForRows.mockResolvedValue(
      new Map([["ing-cumin", ingredientRowFixtures[0]]]),
    );

    const saved = await updateRecipeRow("r1", {
      ingredients: [
        { name: "Rub", ingredients: [{ id: "ri-0", raw_text: "2 tsp cumin" }] },
        { ingredients: [{ id: "ri-1", raw_text: "2 cups rice" }] },
      ],
    });

    expect(saved.ingredients[0].ingredients[0]).toMatchObject({
      id: "ri-0",
      raw_text: "2 tsp cumin",
      quantity: 2,
      ingredient_id: "ing-cumin",
    });
    expect(saved.ingredients[0].ingredients[0].ingredient).toBe(ingredientRowFixtures[0]);
  });

  it("never writes the dead recipeIngredient key back into the blob", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: {
        data: {
          ...existing,
          metadata: { schema: { recipeCuisine: "Thai", recipeIngredient: ["frozen"] } },
        },
        error: null,
      },
      updateSingle: { data: existing, error: null },
    });

    await updateRecipeRow("r1", {
      schema: { keywords: "weeknight", recipeIngredient: ["stray"] } as never,
    });

    const blob = (updates[0].metadata as { schema: object }).schema;
    expect(blob).not.toHaveProperty("recipeIngredient");
    // A dropped key is stripped on the same pass, though for the opposite
    // reason: nothing rebuilds it at an edge because nothing wants it.
    expect(blob).not.toHaveProperty("keywords");
    // What the blob is still the source of survives.
    expect(blob).toMatchObject({ recipeCuisine: "Thai" });
  });
});

// ---------------------------------------------------------------------------
// The 0019 hydrate/extract seam. The columns are the source of truth; the
// metadata.schema copies are dead artifacts, and the repo layer is the only
// thing that knows it. Every test here fixes a way that could quietly stop
// being true — a missed read exit, or a write that repopulates the artifact.
// ---------------------------------------------------------------------------
describe("recipe time columns", () => {
  // The blob says 999 minutes; the columns say 20/35/55 minutes, in seconds.
  // A row shaped like this exists for real: the backfill copied the times
  // forward and then the user edited them, leaving the blob frozen at its
  // pre-0019 value.
  const staleBlobRow = {
    id: "r1",
    url: "https://example.com",
    source: "example.com",
    status: "published",
    prep_time: 1200,
    cook_time: 2100,
    total_time: 3300,
    ingredients: [],
    instructions: [],
    metadata: {
      schema: {
        name: "Enchiladas",
        prepTime: "PT999M",
        cookTime: "PT999M",
        totalTime: "PT999M",
      },
    },
  };

  beforeEach(() => {
    mockGenerateEmbedding.mockReset().mockResolvedValue(null);
  });

  it("deletes the blob's time keys at the read exit and answers with the columns", async () => {
    makeSupabaseMock({ singleData: structuredClone(staleBlobRow) });

    const row = await getRecipeById("r1");

    // Nothing above this module reads a time off the blob, so the three keys
    // are dead — and a dead key has to be GONE rather than merely stale,
    // because the MCP server JSON-stringifies whole rows.
    expect(row?.metadata.schema).not.toHaveProperty("prepTime");
    expect(row?.metadata.schema).not.toHaveProperty("cookTime");
    expect(row?.metadata.schema).not.toHaveProperty("totalTime");
    expect(row).toMatchObject({ prep_time: 1200, cook_time: 2100, total_time: 3300 });
  });

  it("leaves nothing behind for a reader to find when a column is null", async () => {
    makeSupabaseMock({
      singleData: { ...structuredClone(staleBlobRow), cook_time: null },
    });

    const row = await getRecipeById("r1");

    // The dangerous shape: a cleared column beside a frozen 999 in the blob.
    // Nothing can reach the 999.
    expect(row?.metadata.schema).not.toHaveProperty("cookTime");
    expect(row?.cook_time).toBeNull();
  });

  it("scrubs every row in a list query, not just single reads", async () => {
    makeSupabaseMock({ data: [structuredClone(staleBlobRow)], count: 1 });

    const { data } = await getRecipes();

    expect(data[0].metadata.schema).not.toHaveProperty("totalTime");
    expect(data[0].total_time).toBe(3300);
  });

  it("writes times to columns and keeps them out of the blob on create", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Enchiladas", prepTime: "PT20M", totalTime: "PT1H30M" },
    });

    expect(inserts[0]).toMatchObject({
      prep_time: 1200,
      cook_time: null,
      total_time: 5400,
    });
    const blob = (inserts[0].metadata as { schema: object }).schema;
    expect(blob).not.toHaveProperty("prepTime");
    expect(blob).not.toHaveProperty("totalTime");
  });

  it("still puts the times in the searchable markdown on create", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Enchiladas", prepTime: "PT20M" },
    });

    // The columns are where times LAND; that is not a reason for the text that
    // gets embedded to stop mentioning them.
    expect(inserts[0].content).toContain("Prep: 20 min");
  });

  it("clears a column when the patch sends an explicit null", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: structuredClone(staleBlobRow), error: null },
      updateSingle: { data: structuredClone(staleBlobRow), error: null },
    });

    await updateRecipeRow("r1", { times: { cook: null } });

    expect(updates[0]).toMatchObject({ cook_time: null });
  });

  it("leaves the other two times alone when one is patched", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: structuredClone(staleBlobRow), error: null },
      updateSingle: { data: structuredClone(staleBlobRow), error: null },
    });

    // Each member of `times` is independently three-way: naming one must not
    // touch the columns the caller said nothing about.
    await updateRecipeRow("r1", { times: { prep: 2700 } });

    expect(updates[0]).toMatchObject({ prep_time: 2700 });
    expect(updates[0]).not.toHaveProperty("cook_time");
    expect(updates[0]).not.toHaveProperty("total_time");
  });

  it("re-renders the searchable markdown for a times-only patch", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: structuredClone(staleBlobRow), error: null },
      updateSingle: { data: structuredClone(staleBlobRow), error: null },
    });

    // The markdown prints a Prep/Cook/Total line, so a time change has to
    // re-render it for the same reason a servings change does. When the times
    // travelled inside `schema` this fell out of the schema branch; as their
    // own patch field they need naming, or the embedded text keeps describing
    // the times the recipe just stopped having.
    await updateRecipeRow("r1", { times: { prep: 2700 } });

    expect(updates[0].content).toContain("Prep: 45 min");
    expect(updates[0].content).not.toContain("Prep: 20 min");
  });

  it("does not touch a time column a patch said nothing about", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: structuredClone(staleBlobRow), error: null },
      updateSingle: { data: structuredClone(staleBlobRow), error: null },
    });

    // A patch with no `times` leaves all three columns ABSENT from the write
    // rather than restating them. Nothing re-derives a time column from the
    // blob, so the frozen 999 cannot reach one.
    await updateRecipeRow("r1", { description: "Fresh blurb" });

    expect(updates[0]).not.toHaveProperty("prep_time");
    expect(updates[0]).not.toHaveProperty("cook_time");
    expect(updates[0]).not.toHaveProperty("total_time");
    // The markdown still has to describe the row this write leaves behind, so
    // it reads the times off `current`'s columns — never the blob's 999.
    expect(updates[0].content).toContain("Prep: 20 min · Cook: 35 min · Total: 55 min");
  });

  it("never writes time keys back into the blob on update", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: structuredClone(staleBlobRow), error: null },
      updateSingle: { data: structuredClone(staleBlobRow), error: null },
    });

    await updateRecipeRow("r1", { times: { prep: 2700 } });

    expect(updates[0]).toMatchObject({ prep_time: 2700 });
    const blob = (updates[0].metadata as { schema: object }).schema;
    expect(blob).not.toHaveProperty("prepTime");
    // The frozen 999s the row arrived with are stripped too, not merely left
    // un-refreshed: every write strips the whole dead-key list.
    expect(blob).not.toHaveProperty("cookTime");
    expect(blob).not.toHaveProperty("totalTime");
  });
});

// ---------------------------------------------------------------------------
// The 0021 instructions seam. `recipes.instructions` IS the app's shape, so
// there is nothing to join; what the repo layer owes is the dead blob key
// deleted on read, stripped on write, and the column written in canonical
// form with the markdown rendered from it.
// ---------------------------------------------------------------------------
describe("recipe instructions column", () => {
  const stored = [
    makeInstructionGroup("Sauce", [makeStep("Simmer.", { name: "Simmer", seconds: 330 })]),
  ];
  // A row shaped like this exists for real: the blob's copy is frozen at its
  // backfill value while the column moved on.
  const staleBlobRow = {
    id: "r1",
    url: "https://example.com",
    source: "example.com",
    status: "published",
    prep_time: null,
    cook_time: null,
    total_time: null,
    ingredients: [],
    instructions: stored,
    metadata: {
      schema: { name: "Curry", recipeInstructions: [{ "@type": "HowToStep", text: "STALE" }] },
    },
  };

  beforeEach(() => {
    mockGenerateEmbedding.mockReset().mockResolvedValue(null);
  });

  it("reads the column and deletes the blob's dead recipeInstructions key", async () => {
    makeSupabaseMock({ singleData: structuredClone(staleBlobRow) });

    const row = await getRecipeById("r1");

    expect(row?.instructions).toEqual(stored);
    expect(row?.metadata.schema).not.toHaveProperty("recipeInstructions");
  });

  it("does the same on a list read", async () => {
    makeSupabaseMock({ data: [structuredClone(staleBlobRow)], count: 1 });

    const { data } = await getRecipes();

    expect(data[0].instructions).toEqual(stored);
    expect(data[0].metadata.schema).not.toHaveProperty("recipeInstructions");
  });

  it("writes the column in canonical form and renders the steps into content on create", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      schema: { name: "Curry" },
      instructions: [
        { steps: [{ text: " Chop. ", seconds: 60 }] },
        { name: "Sauce", steps: [{ text: "Simmer.", name: "Simmer", seconds: 330 }] },
      ],
    });

    expect(inserts[0].instructions).toEqual([makeInstructionGroup(undefined, ["Chop."]), ...stored]);
    expect(inserts[0].content).toContain("## Instructions\n- Chop.\n\n## Sauce\n- Simmer.");
  });

  it("strips a stray recipeInstructions key out of the blob on create", async () => {
    const { inserts } = makeWriteSupabaseMock({
      insertSingle: { data: { id: "x", ingredients: [], instructions: [] }, error: null },
    });

    await createRecipeRow({
      url: "https://example.com",
      source: "example.com",
      // The zod schema is passthrough, so an agent can still send the dead key.
      schema: { name: "Curry", recipeInstructions: [{ text: "x" }] } as never,
    });

    expect((inserts[0].metadata as { schema: object }).schema).not.toHaveProperty(
      "recipeInstructions",
    );
    expect(inserts[0].instructions).toEqual([]);
  });

  it("replaces the column and recomputes content when the patch carries instructions", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: structuredClone(staleBlobRow), error: null },
      updateSingle: { data: structuredClone(staleBlobRow), error: null },
    });

    await updateRecipeRow("r1", { instructions: makeSteps([" Plate. "]) });

    expect(updates[0].instructions).toEqual(makeSteps(["Plate."]));
    expect(updates[0].content).toContain("- Plate.");
    expect(updates[0].content).not.toContain("Simmer.");
  });

  it("leaves the column alone and renders the stored steps when the patch has none", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: structuredClone(staleBlobRow), error: null },
      updateSingle: { data: structuredClone(staleBlobRow), error: null },
    });

    await updateRecipeRow("r1", { schema: { description: "Fresh blurb" } });

    expect(updates[0]).not.toHaveProperty("instructions");
    expect(updates[0].content).toContain("## Sauce\n- Simmer.");
    expect(updates[0].content).not.toContain("STALE");
  });

  it("never writes recipeInstructions back into the blob on update", async () => {
    const { updates } = makeWriteSupabaseMock({
      selectSingle: { data: structuredClone(staleBlobRow), error: null },
      updateSingle: { data: structuredClone(staleBlobRow), error: null },
    });

    await updateRecipeRow("r1", {
      schema: { recipeInstructions: [{ text: "x" }] } as never,
    });

    const blob = (updates[0].metadata as { schema: object }).schema;
    expect(blob).not.toHaveProperty("recipeInstructions");
  });
});

// ---------------------------------------------------------------------------
// The 0016 ingredients seam. `recipes.ingredients` holds groups of row ids;
// the repo layer joins them to the recipe_ingredients rows at every read exit
// so everything above it sees RecipeIngredientGroup[].
// ---------------------------------------------------------------------------
describe("recipe ingredients hydration", () => {
  const cumin = ingredientRowFixtures[0];
  const storedRow = {
    id: "r1",
    url: "https://example.com",
    source: "example.com",
    status: "published",
    prep_time: null,
    cook_time: null,
    total_time: null,
    ingredients: [
      { name: "Rub", ingredients: ["ri-b", "ri-a"] },
      { ingredients: ["ri-c"] },
    ],
    instructions: [],
    metadata: { schema: { name: "Curry" } },
  };
  const rows = [
    makeRecipeIngredientRow("r1", 0, { id: "ri-a", raw_text: "1 tsp salt" }),
    makeRecipeIngredientRow("r1", 1, {
      id: "ri-b",
      raw_text: "2 tsp cumin seed",
      ingredient_id: cumin.id,
      match_status: "matched",
    }),
    makeRecipeIngredientRow("r1", 2, { id: "ri-c", raw_text: "2 cups rice" }),
  ];

  it("joins a single read to its rows AND the catalog, in column order", async () => {
    makeSupabaseMock({ singleData: structuredClone(storedRow) });
    mockGetRecipeIngredients.mockResolvedValue(rows);
    mockGetCatalogForRows.mockResolvedValue(new Map([[cumin.id, cumin]]));

    const recipe = await getRecipeById("r1");

    expect(mockGetRecipeIngredients).toHaveBeenCalledWith("r1");
    expect(mockGetCatalogForRows).toHaveBeenCalledWith(rows);
    expect(recipe?.ingredients).toHaveLength(2);
    expect(recipe?.ingredients[0].name).toBe("Rub");
    expect(recipe?.ingredients[0].ingredients.map((i) => i.raw_text)).toEqual([
      "2 tsp cumin seed",
      "1 tsp salt",
    ]);
    expect(recipe?.ingredients[0].ingredients[0].ingredient).toBe(cumin);
    expect(recipe?.ingredients[0].ingredients[1].ingredient).toBeNull();
    expect(recipe?.ingredients[1]).not.toHaveProperty("name");
    // The entity is the row minus what only the table cares about.
    expect(recipe?.ingredients[1].ingredients[0]).not.toHaveProperty("recipe_id");
  });

  it("joins a list read to its rows in one batch and skips the catalog", async () => {
    makeSupabaseMock({ data: [structuredClone(storedRow)], count: 1 });
    mockGetRecipeIngredientsByRecipeIds.mockResolvedValue(new Map([["r1", rows]]));

    const { data } = await getRecipes();

    expect(mockGetRecipeIngredientsByRecipeIds).toHaveBeenCalledWith(["r1"]);
    expect(mockGetCatalogForRows).not.toHaveBeenCalled();
    expect(data[0].ingredients[1].ingredients[0].raw_text).toBe("2 cups rice");
    // Not loaded, as opposed to unmatched — the key is absent, not null.
    expect(data[0].ingredients[0].ingredients[0]).not.toHaveProperty("ingredient");
  });

  // Card nutrition badges need each line's catalog row. One fetch covers the
  // page: a per-recipe one would be 24 round trips on a full listing.
  it("fetches the catalog once for the whole page when asked for it", async () => {
    const otherRow = { ...structuredClone(storedRow), id: "r2" };
    const r2Rows = [makeRecipeIngredientRow("r2", 0, { id: "ri-d" })];
    makeSupabaseMock({
      data: [structuredClone(storedRow), otherRow],
      count: 2,
    });
    mockGetRecipeIngredientsByRecipeIds.mockResolvedValue(
      new Map([
        ["r1", rows],
        ["r2", r2Rows],
      ]),
    );
    mockGetCatalogForRows.mockResolvedValue(new Map([[cumin.id, cumin]]));

    const { data } = await getRecipes({ catalog: true });

    expect(mockGetCatalogForRows).toHaveBeenCalledTimes(1);
    expect(mockGetCatalogForRows).toHaveBeenCalledWith([...rows, ...r2Rows]);
    expect(data[0].ingredients[0].ingredients[0].ingredient).toBe(cumin);
    // A line the catalog can't answer for is unmatched, not "not loaded".
    expect(data[0].ingredients[0].ingredients[1].ingredient).toBeNull();
  });

  it("deletes the blob's dead recipeIngredient key at the read exit", async () => {
    makeSupabaseMock({
      singleData: {
        ...structuredClone(storedRow),
        metadata: { schema: { name: "Curry", recipeIngredient: ["frozen copy"] } },
      },
    });
    mockGetRecipeIngredients.mockResolvedValue(rows);

    const recipe = await getRecipeById("r1");

    expect(recipe?.metadata.schema).not.toHaveProperty("recipeIngredient");
    expect(recipe?.ingredients[0].ingredients).toHaveLength(2);
  });

  // `metadata` is nullable and holds whatever was written: a failed scrape
  // stores its diagnosis there and no `schema` at all. RecipeRow promises
  // consumers a `metadata.schema` they can read without a guard, so the read
  // exit is what makes that true. One such row exists; without this the detail
  // page throws on `schema.prepTime` before rendering anything.
  it("gives a row whose blob has no schema an empty one, keeping what is there", async () => {
    makeSupabaseMock({
      singleData: {
        ...structuredClone(storedRow),
        metadata: { error: "Behind paywall", is_complete: false },
      },
    });
    mockGetRecipeIngredients.mockResolvedValue(rows);

    const recipe = await getRecipeById("r1");

    expect(recipe?.metadata.schema).toEqual({});
    // The diagnosis is data someone wrote; nothing here is entitled to drop it.
    expect(recipe?.metadata).toMatchObject({ error: "Behind paywall" });
  });

  it("survives a null metadata column", async () => {
    makeSupabaseMock({
      singleData: { ...structuredClone(storedRow), metadata: null },
    });
    mockGetRecipeIngredients.mockResolvedValue(rows);

    await expect(getRecipeById("r1")).resolves.toMatchObject({
      metadata: { schema: {} },
    });
  });

  // The yield is column-backed and the nutrition is derived from the catalog,
  // so both of the blob's copies are frozen artifacts. The read exit is what
  // keeps them from reaching a consumer — the MCP server stringifies whole rows.
  it("deletes the blob's dead recipeYield and nutrition at the read exit", async () => {
    makeSupabaseMock({
      singleData: {
        ...structuredClone(storedRow),
        servings_amount: 4,
        servings_unit: "servings",
        metadata: {
          schema: {
            recipeCuisine: "Thai",
            recipeYield: "99 portions",
            nutrition: { calories: "300 kcal", servingSize: "1 frozen copy" },
          },
        },
      },
    });
    mockGetRecipeIngredients.mockResolvedValue(rows);

    const recipe = await getRecipeById("r1");

    expect(recipe?.metadata.schema).not.toHaveProperty("recipeYield");
    expect(recipe?.metadata.schema).not.toHaveProperty("nutrition");
    // What the blob is still the source of survives the same pass.
    expect(recipe?.metadata.schema.recipeCuisine).toBe("Thai");
    expect(recipe?.servings_amount).toBe(4);
  });

  it("renders a recipe short rather than failing when an id has no row", async () => {
    makeSupabaseMock({ singleData: structuredClone(storedRow) });
    mockGetRecipeIngredients.mockResolvedValue(rows.slice(0, 2));

    const recipe = await getRecipeById("r1");

    expect(recipe?.ingredients[1].ingredients).toEqual([]);
  });
});

// db/migrations/0025. Relevance ranks a match by how much of the recipe it is,
// which depends on the query — so SQL owns the ordering, the paging and the
// count, and the rows come back through the same typed select as every other
// read.
describe("getRecipes — relevance ranking", () => {
  const row = (id: string) => ({
    id,
    url: `u/${id}`,
    source: "s",
    ingredients: [],
    instructions: [],
    metadata: { schema: { name: id } },
  });

  beforeEach(() => {
    mockFeatures.filterByOwnSource = false;
    mockFeatures.filterByStatus = false;
  });

  it("asks SQL to rank, and passes the page window through", async () => {
    const { client } = makeSupabaseMock({
      ranked: [{ id: "a", score: 1, total_count: 7 }],
      data: [row("a")],
    });

    await getRecipes({ query: "onion", sort: "relevance", page: 2, limit: 10 });

    expect(client.rpc).toHaveBeenCalledWith("search_recipes_ranked", {
      p_query: "onion",
      p_source: null,
      p_status: null,
      p_published_only: false,
      p_sort: "newest",
      p_limit: 10,
      p_offset: 10,
    });
  });

  // `.in()` answers in whatever order it likes, so the ranking has to be
  // re-applied from the ids or the page arrives shuffled.
  it("returns the rows in the order SQL ranked them", async () => {
    makeSupabaseMock({
      ranked: [
        { id: "heavy", score: 0.6, total_count: 3 },
        { id: "light", score: 0.01, total_count: 3 },
      ],
      // deliberately the other way round
      data: [row("light"), row("heavy")],
    });

    const result = await getRecipes({ query: "beef", sort: "relevance" });

    expect(result.data.map((r) => r.id)).toEqual(["heavy", "light"]);
  });

  it("takes the total from the window count SQL returned", async () => {
    makeSupabaseMock({
      ranked: [{ id: "a", score: 1, total_count: 42 }],
      data: [row("a")],
    });

    const result = await getRecipes({ query: "onion", sort: "relevance" });

    expect(result.count).toBe(42);
  });

  it("reports no matches without reading rows", async () => {
    const { client } = makeSupabaseMock({ ranked: [] });

    const result = await getRecipes({ query: "zzz", sort: "relevance" });

    expect(result).toEqual({ data: [], count: 0 });
    expect(client.from).not.toHaveBeenCalled();
  });

  it("hands the logged-out gate to SQL, and never a caller's status with it", async () => {
    mockFeatures.filterByStatus = true;
    const { client } = makeSupabaseMock({
      ranked: [{ id: "a", score: 1, total_count: 1 }],
      data: [row("a")],
    });

    await getRecipes({ query: "onion", sort: "relevance", status: "draft" });

    expect(client.rpc).toHaveBeenCalledWith(
      "search_recipes_ranked",
      expect.objectContaining({ p_published_only: true, p_status: null }),
    );
  });

  // Relevance has nothing to rank without a query, so the plain column query
  // still answers — the RPC is never reached.
  it("falls back to the column query when there is no query to rank", async () => {
    const { client, builder } = makeSupabaseMock();

    await getRecipes({ sort: "relevance" });

    expect(client.rpc).not.toHaveBeenCalled();
    expect(builder.order).toHaveBeenCalledWith("created_at", { ascending: false });
  });

  it("leaves an explicitly chosen sort alone", async () => {
    const { client, builder } = makeSupabaseMock();

    await getRecipes({ query: "onion", sort: "name-asc" });

    expect(client.rpc).not.toHaveBeenCalled();
    expect(builder.order).toHaveBeenCalledWith("name", {
      ascending: true,
    });
  });

  it("returns nothing when the ranking query fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    makeSupabaseMock({ rankedError: { message: "boom" }, ranked: [] });

    expect(await getRecipes({ query: "onion", sort: "relevance" })).toEqual({
      data: [],
      count: 0,
    });
    expect(errorSpy).toHaveBeenCalledWith("Supabase error ranking recipes:", {
      message: "boom",
    });
    errorSpy.mockRestore();
  });
});
