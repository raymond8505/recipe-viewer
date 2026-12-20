# Recipe Viewer — Project Instructions

This file is an **index**: repo-wide conventions that constrain any file you might open, then
triggers pointing at the doc for each subsystem. Detail lives in `.claude/docs/` — read the doc when
its trigger fires, not before. When adding an instruction, decide which of the two it is; anything
scoped to one component, subsystem or workflow is a trigger + a doc, however short.

## Repo-wide conventions

**Pure functions must not live inside component files** (PR #26 review). Two homes:
- **Recipe-wide pure logic** → `src/lib/format.ts` (e.g. `formatMS`/`parseMS` sit beside `formatDuration`/`parseDurationToSeconds`). `format.ts` is client-safe — importable from `"use client"` components.
- **Editor-specific pure logic** (drag/group-tree math) → co-located `*Helpers.ts` / `dragIds.ts` in `src/components/editor/` (e.g. `groupHelpers.ts`'s `findGroupIndexByItem`/`containerIndexOf`).

Unit tests follow the code: helpers moved into `format.ts` are tested in `format.test.ts`; component files keep only component tests.

**A shared component takes no `variant`/mode prop named after its callers** (e.g. `"detail" | "cook"`). Whatever differs between call sites is its own explicit prop the parent sets — sizes as `…ClassName` props, behavior by which callbacks are passed (`onAnchor` present ⇒ amounts editable; `onToggleStep` present ⇒ steps completable). `IngredientList`/`InstructionList` and their groups and items are the worked example: the six read-only list components in `src/components/` never name a view.

**All icon components live in `src/components/icons/`** — one file per icon, barrel at `src/components/icons/index.ts`. Import from `@/components/icons`. Do not define icon components inline in feature files.

**`invisible` not conditional render — anything whose presence would move the layout stays in the DOM.** Two shapes: a control that comes and goes (the copy button beside a heading is always rendered, Tailwind `invisible` when disabled), and a control that *swaps* for another (`IngredientAutocomplete` keeps its closed label rendered-invisible as a sizer while the editor is open, both states from one shared node, so the cell can't collapse when a wrapped name becomes a single-line input). A `min-h-*` floor is not a substitute — the height to hold is whatever the content wrapped to.

**UI fetches to `/api/recipes/*` go through `src/lib/api/recipes.ts`** (pattern: `src/lib/api/auth.ts`). No naked fetch in components. Known follow-up: RecipeDetail's `/rescrape` and `/regenerate-image` fetches are still naked, not yet wrapped.

**Read a recipe's own fields off `RecipeRow` / `RecipeDocument`, never off `metadata.schema`.** Its name, image, description, notes and cooking notes are columns of those names; its ingredients are `RecipeIngredientGroup[]` of `RecipeIngredient` entities, its instructions `RecipeInstructionGroup[]` of `RecipeStep`s, its times the three `*_time` columns in seconds, and its servings `servings_amount` / `servings_unit`. The Schema.org spellings (`recipeIngredient`, `recipeInstructions`, `recipeYield`, `nutrition`, `prepTime`/`cookTime`/`totalTime`, `@context`/`@type`) exist only at the external edges — JSON-LD, the image webhook, scraped input, MCP `update_recipe.times` — and `SchemaRecipe` has none of them. The blob holds EXACTLY `recipeCuisine` and `recipeCategory` (awaiting the tagging system, which archives and drops the column) and nothing else, ever: a new field a recipe has is a column.

**Never import `@/env` in a client component** — t3-env throws on server-var access in the browser. Server components read it and thread the value down as a prop.

**A type a client module needs lives in `src/types/*` or `src/lib/schemas/*`, never in a repo module** (PR #76 review). `@/lib/recipes` reaches `@/env` through Supabase and the embedding client, so importing a type from it makes the `type` keyword load-bearing punctuation: drop it in a later edit and the service-role client lands in the browser bundle with no compile error. Declare the type somewhere with no server runtime and let the repo module re-export it for its own callers — that is why `RecipeStatus` sits beside its zod enum in `lib/schemas/recipe.ts` and `SortOption` in `types/recipe.ts`. Where a pure `src/types` union hand-mirrors a schema one, pin them with `Assert<Assignable<…>>` from `@/lib/exhaustive`, **in source** — tsconfig excludes `src/__tests__`, so an assertion written there checks nothing.

## Read the doc when the trigger fires

- **Running `next dev` / Storybook, stopping them (`yarn stop`), or setting up a fresh clone** (ports, `.env.yarn`, `MCP_PUBLIC_URL`, what's shared between checkouts) → [docs/parallel-checkouts.md](docs/parallel-checkouts.md)
- **Touching cooking mode** — touch-first tap-target rules, meal sessions, the shopping list → [docs/cooking-mode.md](docs/cooking-mode.md)
- **Touching the cooking-mode timer UI** (`TimerCard`, `DraggableRibbon`, `TimerColumn`) → [docs/timers.md](docs/timers.md)
- **Reading or writing `SchemaRecipe`, a recipe's ingredients or its instructions** — `RecipeIngredientGroup`/`RecipeIngredient`, `RecipeInstructionGroup`/`RecipeStep`, the Schema.org edges (`toSchemaOrgJsonLd`/`fromSchemaOrgIngredients`/`fromSchemaOrgInstructions`), the servings columns and `parseYield` → [docs/recipe-schema.md](docs/recipe-schema.md)
- **Adding or changing anything under `src/app/api/**`, or calling one from the UI** — the auth gate, the dev-only nutrition door, response validation, image upload → [docs/api-routes.md](docs/api-routes.md)
- **Querying Supabase, adding a column, or writing a migration** — `selectColumns<Row>()`, the `src/lib/recipes.ts` repo layer, `recipes.ingredients` + `recipe_ingredients` (hydrate/reconcile, the write order), `recipes.instructions` (canonical form, the dead blob keys), the servings columns (no hydrate-back), derived `content`/`embedding` → [docs/supabase-data-layer.md](docs/supabase-data-layer.md)
- **Touching unit conversion, the measuring-size readings, or the unit dropdown (`UnitSelector`)** — the two converters and their opposite failure semantics, the lattice and its glyphs, the cross-group display ladder, how a line gets its density → [docs/units.md](docs/units.md)
- **Working on nutrition** — the ingredient catalog, row identity, normalization, USDA, `ScalableRecipe.nutrition()`, NutritionDetail → [docs/nutrition.md](docs/nutrition.md)
- **Working on the Nutrition Facts label** (`NutritionFactsLabel`, `labelRows.ts`, `NutrientRowTr`) → [docs/nutrition-label.md](docs/nutrition-label.md)
- **Any visual/CSS work** — theme tokens, fonts, badges, shadcn primitives, the radius doctrine → [docs/styling.md](docs/styling.md)
- **Writing or editing a story** — story-vs-test discipline, nav structure, `main.ts` config → [docs/storybook.md](docs/storybook.md)
- **Writing, rewriting, or migrating any story or test file** — every shaped or repeated object in it (a `RecipeRow`/`SchemaRecipe`, a `makeX` factory, a Supabase or fetch mock) → [docs/fixtures.md](docs/fixtures.md)
- **Touching `deploy.yml`, `staging.yml`, a compose file, or adding an env var** → [docs/deployment.md](docs/deployment.md)
- **A test times out at 5000ms, or you're loading modules inside a test body** → [docs/testing.md](docs/testing.md)
- **A test fails to *collect* with `Failed to resolve import "../../../c:/…"`** (relative path with an embedded drive letter, usually from the husky pre-push hook, passing when run directly) — known-flaky, usually clears on re-push → [troubleshooting/vite-glob-drive-letter.md](troubleshooting/vite-glob-drive-letter.md)
