# Nutrition — Ingredient Manager, Catalog, and Resolution

A recipe's ingredients are `recipe_ingredients` rows (`RecipeIngredient` entities, grouped as `RecipeIngredientGroup[]` — see [recipe-schema.md](recipe-schema.md)); each row optionally links to a canonical `ingredients` catalog row (per-100g nutrition + `density_g_per_ml` for volume↔weight conversion, USDA FoodData Central-sourced). The density serves two readers: this math, and the unit dropdown on every recipe line — see [units.md](units.md).

**Ownership invariant:** `recipe_ingredients.raw_text` **is** the recipe's ingredient text. Normalization never rewrites it — it only fills in `ingredient_id` / `match_status` / `confidence` / `estimated_grams`. Nothing may feed catalog data back into the line text.

## Catalog and matching

**`ingredients.embedding` is NOT NULL** (migration 0006): `CreateIngredientInput.embedding` is required and `UpdateIngredientPatch.embedding` can replace but never clear. Rationale: an embedding-less row is invisible to matching → every line resolving to it would be misclassified as novel.

**`ingredients.last_checked` is asserted, never derived** (migration 0026). It records when a row's
data was last *verified against a source* — USDA, a package label, an agent's consensus check —
which `updated_at` cannot answer, because that moves on any write including a rename or an alias.
Nothing computes it: MCP `create_ingredient`/`update_ingredient` take it as an explicit ISO
timestamp (`z.iso.datetime({ offset: true }).nullish()` — null clears it), and the ingredient
manager's **Mark checked** button PATCHes the current time. A plain row save deliberately does
**not** stamp it, which is why it is absent from `useIngredientRowEditor`'s `Draft`: people edit
rows for reasons that are not checks, so the assertion stays a separate act. The button is disabled
while its row is dirty — the PATCH remounts the row (`${id}-${updated_at}` key) and would discard
the draft. NULL means never checked, and no backfill invented one. The Last checked column is the
ingredients table's alone; the nutrition breakdown does not show it.

**A patch that changes a row's data demotes `source` to `manual`; one that only stamps
`last_checked` does not.** A row carrying hand-edited values is `manual`: those values are the
editor's, not USDA's. The `fdc_id` stays either way, and that is the provenance trail. A *check*,
by contrast, confirms the stored values — a USDA row verified against USDA is still a USDA row. `updateIngredientRow` makes
that call, at the chokepoint the HTTP route and the MCP tool both funnel through, so the two can
never disagree; `last_checked` and `embedding` are the excluded keys (neither changes what the row
says). This is why `ingredientUpdateInputSchema` must override `source` to a plain `.optional()`:
`.partial()` keeps create's `.default()`, so without it every patch would rewrite the column and
Mark checked would demote a row for confirming it was right.

**The nutrition basis and the portion list are different kinds of thing, and the field shapes say so.**
`nutrition_basis_g` (MCP create/update) is a plain number of grams: the weight the `nutrition` values
are measured against, which the tool divides by to reach the per-100g storage form
(`scalePortionNutritionToPer100g`). It writes nothing. `food_portions` is the stored column — the
named weights a food is commonly measured in ("1/4 package" at 85 g) — and it is the **only** field
that reaches that column, on create exactly as on update. The shapes carry that distinction: a
number and a list of objects cannot be swapped for one another, and nothing copies the basis into
the list, so a caller sending the same weight in both fields stores one portion. Uniqueness is
enforced on input by `normalizeFoodPortions` (`src/lib/foodPortions.ts`):
an exactly repeated portion collapses, one label at two weights is **rejected** naming the label,
and one weight under two labels is fine. Labelled portions key on label + amount; unlabelled ones
key on their weight, since "100 g" and "85 g" read as distinct servings with no name to contradict.
The rule sits on the zod schema, **not** the repo chokepoint, because `ingredientImport.ts` writes
USDA's own `foodPortions` straight through `createIngredientRow` and USDA legitimately ships one
label at several weights — that payload is an audit trail recorded verbatim, while this rule governs
what a caller may assert. `FOOD_PORTION_UNIQUE_RULE` and `NUTRITION_BASIS_REQUIRED` are each one
constant behind the raised error and both model-facing descriptions, pinned by
`mcp.descriptions.test.ts`.

**`match_ingredients` is hybrid keyword + semantic** (migration 0007): pg_trgm trigram similarity over `name` + each alias (best-of), fused with pgvector cosine via Reciprocal Rank Fusion (`rrf_k=50`, per-signal weights, all defaulted in SQL). Returns `semantic_similarity`, `keyword_similarity`, `score`. **Never threshold on `score`** — RRF is rank-only; threshold on the raw similarities (keyword ~1.0 = near-exact name/alias hit). Trigram was chosen over tsvector deliberately: ingredient names are 1–4 words where `ts_rank_cd` is meaningless and stemmed FTS misses typos. The single scored-CTE seq scan is intentional at catalog scale; the Supabase docs' two-limited-CTE + trgm/hnsw-index shape is the upgrade path if the catalog grows large.

**A unit belongs to one of three groups, and only a weight converts to grams by itself.**
`UNIT_DEFS` (`src/lib/units.ts`) holds volume, weight and **length** — a length because recipes
write "2-inch piece ginger", where the number is the size of one object and not how much of it
there is. `gramsForLine` accepts a weight, which converts on its own, or a volume backed by a
density; it is `convertWithDensity` under the name this math uses, and the strictness lives there —
null for a length, for an unknown unit, and for a density that is absent or not positive. A density
of 0 is **no density** and never a food that weighs nothing: a 0-gram line would read as `measured`
and satisfy `fullyCovered` with a total nobody can trace, and that answer belongs to a curator's
`estimated_grams` alone (below). `convert` itself still returns its input unchanged between groups,
which is why everything *else* that reaches for grams asks `isWeightUnit` **positively** — reached
with a length it would weigh 2 inches of ginger as 2 grams. The full contract of the two converters
is in [units.md](units.md). So `gramsForLine` returns null for a length and the line reports
`no_weight_for_size` — its own exclusion reason, because no catalog field answers it (a density
converts a volume; what a piece that big weighs depends on the food's shape). Only a typed or
estimated weight, or a `(30g)` annotation in the line, settles one. The deterministic parser
also drops the object a dimension sizes — the `piece` in `2-inch piece ginger` — because the
catalog holds foods, not objects, and a name of "piece ginger" matches nothing; a word that
genuinely names the food survives ("cinnamon stick"), and the same word is left alone where it
IS the amount ("2 sticks butter"). The LLM parse prompt carries the same three rules, since its
reading is the one that lands on the row.

**`recipe_ingredients.resolved_grams` is the nutrition math's answer, persisted** (0024). The
column is `resolveLineGrams` — now the single grams resolver, which `computeLineNutrition` also
calls — stamped at `insertRecipeIngredientRows` / `updateRecipeIngredientRows`, so search ranks on
exactly the weight nutrition counts. It is **write-only** (absent from `RecipeIngredientRow`, so
`selectColumns` keeps it off every read): nothing above the repo layer reads a stored weight, and
the math resolving its own from the hydrated line is what keeps a drafted line — a re-scrape under
review, with no row yet — computing the same as a saved one. Improving a line's weight therefore
improves search ranking for free, and the two can never drift apart.

**Recipe search has three arms, ranked in precedence order.** A query is a case-insensitive
substring tried against the recipe's `name`; the catalog `name`/`aliases` of the ingredients its
lines resolve to (`ingredient_catalog_text`, db/migrations/0023 — see
[supabase-data-layer.md](supabase-data-layer.md)); and the parsed `name_text` of its own ingredient
lines (`ingredient_line_text`, db/migrations/0027). `search_recipes_ranked` tiers them in that
order — a name hit outranks a catalog hit outranks a line-wording hit — and within a tier orders by
the matching lines' share of the recipe **by weight**, keeping a zero-weight match visible below
the weighted ones. 0029 is the live definition of that function; edit it there. The tiering runs on
the `relevance` sort ONLY — every other sort takes the same three-arm membership and orders by its
own column, so a sort choice silently decides whether relevance applies at all.

**Catalog coverage decides synonym reach, not reach.** The line arm makes an unmatched line
findable by the words the recipe itself uses, so a thin result is not evidence of a catalog gap.
What that arm cannot do is bridge wording: it is a substring test, so "cilantro" reaches a line
reading "fresh coriander" only through the catalog arm's aliases, and only for a line that has an
`ingredient_id`. At the time of writing 290 of 6,493 lines are associated, spread over **23 of 578
recipes** — so when QA'ing the catalog arm specifically, pick terms from the data (`select i.name,
count(distinct ri.recipe_id) ... group by`), because an intuitive term like "butter" can add zero
recipes through that arm while still matching plenty of line wording.

## Line identity, data layer, normalization

**Line identity is the `recipe_ingredients` row's own primary key — never text or position.** `RecipeIngredient.id` IS the row (`db/migrations/0016`); `recipes.ingredients` points straight at it. Array position is *display data*, and so is text for everything except the one question of which food the line names. So:
- **A run re-guesses an association only for the rows it is handed.** `runNormalization(recipeId, rematchIds)` fills gaps for every line, and re-answers only the rows in `rematchIds`; given none it cannot touch an existing `ingredient_id`, whatever the matcher thinks. The manual re-run endpoint and `createRecipeRow` pass none, so "re-normalize" from the UI never overwrites curation.
- **A reword is the one thing that puts a row in `rematchIds`.** `reconcileRecipeIngredients` (`src/lib/recipeIngredientReconcile.ts`) puts a row in `updates` on a text change and nothing else, and `updateRecipeRow` hands exactly those ids to the run. The association answers which food the line means, and a reworded line names it in different words — so the matcher re-answers it, **including a `manual` pick**, and a re-match that comes back empty leaves the line unmatched rather than pointing at a food the line does not name. The save itself changes no association; the run it schedules does. Because an agent cannot tell which lines a save reworded, **MCP `update_recipe` answers with no match on any line** — no `ingredient_id`, `match_status`, `confidence` or `ingredient` (`withoutMatches`, `src/lib/mcp/tools.ts`); `get_recipe` is where a settled match is read.
- **Reordering and regrouping schedule nothing.** Those carry the same words, so the reconcile reports neither a set change nor an update. A reworded row's `updates` entry is also a deterministic re-parse of `raw_text`/`quantity`/`unit`/`name_text` with no model and no catalog read, dropping `estimated_grams` only when `quantity`/`unit` actually moved (a stored weight overrides the density-derived value, so a stale one would silently win).
- **A line with no usable id claims an unclaimed row with identical text, else it is a new line.** The text fallback exists for writers that carry no ids — a re-scrape, an MCP create tool, an agent posting bare strings — because without it a re-scrape with unchanged text recreates every row and drops every curated match. Each row is claimed once, and a line naming its id wins over a text match.
- **Every line is a row from the moment it is saved**, so there is no "never normalized" state to render: a line the matcher has not seen is simply unmatched. Normalization writes rows back by id (`updateRecipeIngredientRows`, upsert on the primary key) and never creates or prunes — the reconcile owns the row set.
- The dead columns `line_id` and `position` stay in the table and off the types; nothing reads or writes them. `scripts/sync-ingredient-columns.ts` reads `line_id` once, to bring a blob-edited recipe's rows up to its blob.

**Data layer:**
- DDL records: `db/migrations/0002`–`0005` (numbering continues the better-auth branch's `0001`), `0016`–`0018` — applied out-of-band via Supabase MCP `apply_migration`; the files are review records, there is no runner.
- `ingredients` / `recipe_ingredients` are **RLS-locked with no policies** (service-role-only, like `users`). All access goes through `src/lib/ingredients.ts` on `getSupabaseAdminClient()` — the anon client sees nothing. `ingredients.embedding` is write-only (queried via the `match_ingredients` RPC; similarity = 1 − cosine distance).
- `IngredientRepoError` kinds worth respecting: `conflict` = lower(name) unique-index collision (re-match, don't duplicate); `match_failed` = the RPC broke — **never** treat it as "no matches" (that would classify every line as novel and mint duplicate catalog rows).

**Normalization workflow** (`src/lib/normalization/graph.ts`, LangGraph; nodes are plain async fns over the raw-fetch Gemini/USDA clients — no LangChain model wrappers):
- parse (Flash-Lite structured output; deterministic `parseIngredient` fallback) → embed+match (pgvector top-5; `SIM_AUTO_ACCEPT`/`SIM_NOVEL_FLOOR` exported constants — tune there, nowhere else) → adjudicate ambiguous (Flash-Lite; no verdict → unmatched, never a guessed match) → fetch novel from USDA (catalog name = the PARSED name; USDA description kept as an alias) → persist.
- Failure asymmetry: Gemini fails → degrade; USDA fails → line unmatched but the run completes; `match_failed` → run fails **without persisting**.
- Trigger: `scheduleNormalization` via Next `after()` from `createRecipeRow`/`updateRecipeRow` — only when the reconcile reports `lineSetChanged`. The graph module loads via dynamic import inside the callback: route modules must not pull `@langchain/langgraph` statically (the auth-gate test cold-loads every route graph) — this is also why the deterministic parser lives in `normalization/parseLine.ts` rather than `graph.ts`. Two rapid saves still resolve deterministically: persist aborts if the recipe's ingredient-text fingerprint (`ingredientFingerprint(ingredientTexts(recipe.ingredients))`, `src/lib/normalization/fingerprint.ts`) moved mid-run.
- Recovery: `POST /api/recipes/[id]/normalize` (session-or-recipe-token) re-runs for the current lines; `yarn backfill:normalization [--limit=N]` processes every recipe whose stored fingerprint differs from its current lines (resumable — completed rows self-skip via the fingerprint).

**USDA client** (`src/lib/usda.ts`): the detail fetch uses `format=abridged` — **load-bearing**: the default full format 404s every Foundation record (upstream USDA regression since 2026-07, reproduced with USDA's own DEMO_KEY sample; don't "fix" it back to full). Abridged nutrients are FLAT, keyed by legacy NDB `number` (a string — sugars is 269 on SR Legacy but 269.3 on Foundation; kJ energy sits under 268 and must never win over 208 kcal) and carry NO `foodPortions`, so `food_portions` persists as null and `density_g_per_ml` falls back to a best-effort Gemini estimate (`estimateDensity`, sibling of `estimateLineGrams`; plausibility-capped, null when it declines). `fdc_id` stays on rows, so a re-import can backfill real portions if full format returns. `deriveDensity` (median g/ml over volume portions; SR Legacy hides portion units in `modifier` with `measureUnit` "undetermined") is retained for portion-bearing data. Real abridged payload fixtures in `src/fixtures/usda.ts` lock the shapes in. Search data types pinned to `Foundation,SR Legacy` (per-100g analytical; Branded/FNDDS are label/serving-based). Requires `USDA_API_KEY` (free data.gov key, 1,000 req/hr — the app crashes at startup without it per the env-enforcement design).

## Nutrition resolution

**The ingredient catalog is the ONLY source of nutrition** (PR #76 review). Nothing stores a nutrition block: `SchemaRecipe` has no `nutrition` field, the zod and MCP schemas don't declare one, and the repo layer strips the key from every write and deletes it at every read exit, so a scrape or an agent can still send one and it reaches nothing. Older rows carry a frozen copy that no reader can see. There is deliberately **no fallback**: a recipe whose lines aren't fully matched shows no nutrition at all rather than a number nobody can trace to an ingredient, and the fix is to normalize the ingredients. Don't re-add a fallback "just for recipes without ingredients"; that is the thing that was removed.

**`ScalableRecipe` is the single interface** (`src/lib/ScalableRecipe.ts`; constructed from `(document, state?, normalized?)` — the whole `RecipeDocument`, so a field promoted to a column travels with it rather than becoming a fourth argument someone forgets): `nutrition()` returns `ScaledNutrition | null` — the catalog values when `fullyCovered`, else null — an uncounted recipe is one serving (`DEFAULT_BASE_SERVINGS`, see [recipe-schema.md](recipe-schema.md)), so its values are the whole recipe's. `ScaledNutrition` is nutrients ONLY — nothing rides along from `schema.nutrition`. The serving descriptor is `servingSizeLabel`, derived from the servings columns as `1 <singular servings_unit>`, and it is set at the two wire boundaries that publish nutrition (RecipeDetail's JSON-LD, MCP `get_recipe`) rather than carried on the nutrition type. Never re-introduce per-field merging or a parallel resolver: the panel, RecipeDetail's JSON-LD (a **default-state** instance, memoized, so user scaling never leaks into serialization), MCP `get_recipe` and `scale_recipe` (the same construction, so the two agree at rest), and the recipe cards' `recipeNutritionBadges` all resolve through `nutrition()`. The normalized input comes from `recipeNormalizedNutrition(recipe)` (`src/lib/nutritionMath.ts`) — pure, client-safe, computed straight off the hydrated entities (each line's `ingredient` is its catalog row; absent and null both mean "no data"). Each client holder of a document (RecipeDetail, CookingMode) derives it from its own `doc.ingredients`, memoized on the groups, and hands it straight to the constructor; nothing threads it as a prop and nothing gates it on document identity. That is what keeps nutrition through a save — the `/update` echo is hydrated, catalog rows and all — while a drafted line (a re-scrape under review) or a newly added one has no row, so the recipe shows no nutrition until normalization lands and the page reloads. **Internally nutrition is object-valued**: `ScaledNutrition` fields are `NutrientValue` (`{ value: number; unit: string }`, full precision) — Schema.org `"value unit"` strings exist only at the wire boundaries (JSON-LD, MCP output). `parseNutrientValue` (nutritionMath.ts) is the only string→value parser and `formatNutrientString` the only wire formatter (1dp, via `nutrientValuesToSchema` — used by RecipeDetail's JSON-LD and MCP `get_recipe`); `formatNutrientDisplay` (format.ts) is the display formatter (values > 1 → integer, ≤ 1 → 2dp). `parseNutrientValue`/`schemaNutritionToValues` run in no display path at all — they are purely the inbound half of the wire boundary, and their only callers are fixtures and the label tests. Never re-introduce regex parsing of nutrition strings outside `parseNutrientValue`, or build `"${value} ${unit}"` strings outside those two formatters.

**`SCHEMA_NUTRITION_MAP` bounds what can ever be displayed.** It maps the catalog's nutrient columns to Schema.org fields, and it has no `unsaturated_fat_g` (the catalog has no such column) — so `unsaturatedFatContent` is unreachable and the label's Unsaturated Fat row can never fill, however many catalog nutrients a recipe's lines resolve. calcium/iron/potassium are tracked by the catalog but have no Schema.org slot, which is why `recipeNutritionRows` returns `micros: []`. Adding any of them is a change to that map plus the label adapters, not a fallback.

**Recipe cards get their nutrition as badge elements, not as a prop the card understands.** `recipeNutritionBadges(recipe, fields?)` (`src/components/RecipeNutritionBadge.tsx`) resolves through `nutrition()` and returns one `RecipeNutritionBadge` per field the recipe carries — calories and protein by default (`DEFAULT_CARD_NUTRIENTS`) — or `[]` when the recipe resolves none, which is the common case. `RecipeGrid` calls it as the default for its `badges` prop; `RecipeCard` takes `ReactNode[]` and knows nothing about nutrition, so which badges a card shows stays a decision of whatever renders the grid. **A list row only resolves nutrition if it was read with `getRecipes({ catalog: true })`** — see [supabase-data-layer.md](supabase-data-layer.md); without it the badges are silently empty, which is the same non-answer a half-normalized recipe gives.

**NutritionPanel's summary/label toggle is a layout swap, not a second source.** The panel's `view` state (`"summary" | "label"`, session-only, defaults to `"summary"`) picks between the curated six-stat grid and the shared `NutritionFactsLabel`. Both render the *same* `nutrition()!` values on the *same* basis (`nutritionUnitLabel` + the portion stepper); the label shows every `NutrientField` the recipe carries, where the grid shows a fixed six. Never give the label its own derivation, its own basis, or whole-recipe totals.

**`/ingredients?q=` is a load-bearing deep link.** Every matched line in the NutritionDetail table renders an external-link icon to `/ingredients?q=<catalog name>` (new tab — the include-toggle lens below is session state), so a bad catalog row gets fixed in the ingredient manager's own editor instead of a second one grown here. The manager's page reads `q` into `getIngredients({ query })` **and** seeds `useIngredientsTable`'s `query` state via `IngredientsTable`'s `initialQuery` — both halves matter: filter without seeding leaves a filtered list under an empty search box, and the seed must not trigger a client re-fetch of what the server already sent. The link is gated on the *resolved* `CatalogIngredientSummary`, not on `ingredient_id`: an unresolvable id renders "(unknown ingredient)" and has no name to search with.

**NutritionDetail's include toggles are a local what-if lens, not a nutrition source.** Every line and every ingredient group on `/recipes/[id]/ingredients` carries a checkbox; unchecking one drops it from that table's "Recipe total" / "Per portion" rows so a user can ask "what are the macros if I skip the pasta?". State is a `Set<string>` of row ids in `useNutritionDetail` — **session-only by design**, and it must stay inside that hook. Do not thread it into `ScalableRecipe`, `normalizedNutrition`, the JSON-LD, or MCP output: a partial recipe is not the recipe, and it would fight `nutrition()`'s all-or-nothing `fullyCovered` gate. The `excludedCount` warning is scoped to *enabled* lines — it flags contributions silently missing from the tally, and a deliberately switched-off line isn't silent. The hook's state is the recipe's groups themselves; the inline text edit PATCHes `/api/recipes/[id]/ingredients` by row id and swaps in the groups the server returns, and an association, estimate or grams change replaces one entity by id.

**The breakdown screen fills the viewport, and the table is its only scrollport.** "Nutrition breakdown" is the user-facing name for the `NutritionDetail` screen — the page `<h1>`, its metadata title and NutritionPanel's link all say it; the code family and the `/recipes/[id]/ingredients` route keep the older `NutritionDetail`/ingredients spelling. The page's section, `NutritionDetail`'s root (via its `className` prop) and the scroll box are each `flex min-h-0 flex-1 flex-col`, a chain that resolves against the shell's `<main>` — see [styling.md](styling.md); the box's `max-h-[100dvh]` only bounds it where no such parent exists (a story, a test). `/ingredients` + `IngredientsTable` are the same arrangement. A second scrollbar beside the table's own is the failure this shape exists to prevent, so anything added above the table costs the table height rather than the page — re-check that the page itself still doesn't scroll. The "Recipe total" / "Per portion" rows live in a `<tfoot>` that pins as one block; sticky per cell would mean hardcoding a row height as the other row's offset. It pins only under the `tall:` variant (`min-height: 500px`, globals.css) — on a short viewport the band costs about two rows, and there the ingredients are worth more than a running total. **Everything in that band must be opaque and border-free**: a collapsed table border is painted by the `<table>`, which doesn't travel with the sticky footer, so a row border arrives at the pinned position as a 1px transparent line with the scrolling body running through it (`NutritionSummaryRow` carries `border-b-0`, and the tints are `bg-muted`, never `bg-muted/50`).

**A per-line `estimated_grams` of 0 means "don't count this line" — and it is the one exclusion mechanism that IS persisted.** Some ingredients can't reasonably be weighed ("salt to taste", "oil for frying"); they parse quantity-less, and `fullyCovered`'s zero-exclusions gate means one of them holds the *whole* recipe off its ingredient-derived total. Zero is both the signal and the mechanism: `computeLineNutrition` ranks a stored estimate first on `!= null` (never a falsy check — do not "tidy" that), so the line computes as `ok` at 0 g and `scaleNutritionToGrams` contributes nothing. Deliberately unlike NutritionDetail's include toggles, this one is *supposed* to travel: it satisfies `fullyCovered`, so it reaches the JSON-LD and MCP output. That is the point — a curator saying "this line is nothing" is a fact about the recipe, where a what-if toggle is a question about it. The grams field (`recipeIngredientGramsPatchSchema` is `.nonnegative()`; negatives 400) renders on **every** line. `NutritionGramsCell` marks a 0 "not counted" rather than "est.": both are stored estimates, but 0 is a decision about the line, not a guess at its weight.

**A 0 also overrides the two catalog blockers, `unmatched` and `no_nutrition`** (`ZeroableReason`) — some lines ("a pinch of saffron", a garnish nobody stocks) are never going to match, and while unmatched was checked first, one of them held the whole recipe off its total with no way out at all. The 0 answers the *total* ("this is nothing") without answering the *catalog*, so `computeLineNutrition` returns `ok` while reporting the overridden blocker as `zeroedOver`, and the contribution is `{}` rather than zero-per-key: with no catalog row there is no key sparsity to borrow, and a line contributing nothing must not mint a nutrient key in `sumNutrition`. The open question is not swallowed — NutritionDetailRow keeps the row flagged, in `text-muted-foreground` instead of `text-amber-500`, since amber means "this needs doing" and a decided line doesn't. The grams-less reasons are deliberately outside `ZeroableReason`: they can't arise on a zeroed line, because 0 *is* its grams.

**Known follow-up:** normalization status (`recipes.normalization_status` etc., migration 0004) is not yet read into `RECIPE_COLUMNS`/`RecipeRow` or surfaced in RecipeDetail — the planned status chip + "Re-normalize" button. The client wrapper (`normalizeRecipe` in `src/lib/api/recipes.ts`) already exists.

**Working on the Nutrition Facts label specifically → [nutrition-label.md](./nutrition-label.md).**
