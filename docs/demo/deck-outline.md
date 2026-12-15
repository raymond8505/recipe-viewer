# Deck outline — "Recipes are fun to think about and miserable to write"

Internal demo for the Okta marketing universal-design-system team. 10-minute slot: sub-60s video
(see [video-script.md](video-script.md)) then this deck, ~8.5 minutes, casual, speaker notes only.
No imagery yet.

Speaker notes follow the dev-log entry shape so each slide is one decision arc:
**Trigger** · **Decision** (what / why / tradeoffs / alternatives) · **Outcome** · **Hindsight**.
Every claim names its source (PR number, file, or doc) so the deck can be checked.

Audience facts that shaped it: already deep in agentic workflows; shares Next.js/React/TS, Storybook,
Vitest/RTL/Playwright with this project; differs on styled-components (this app is Tailwind on shadcn),
Figma→tokens pipeline, monorepo with published packages, and Vercel hosting.

Eleven slides. Timing guide: slides 1, 4, 7, 8, 10, 11 ≈ 1 min each; the rest ≈ 30 s. Video 1 min.
Total ≈ 9.5 min, questions after slide 11.

---

## 1. Recipes are fun to think about and miserable to write

**On slide**
- "Thinking about recipes is fun. Writing them isn't."
- An agent handles the details; I focus on the food.
- Plus: a toolset for the kitchen, and the data massaging to track recipes accurately.
- recipe-viewer: a self-hostable recipe catalog + kitchen toolset + agent surface. raymonds.recipes is one instance.

**Notes**
- *Trigger:* I develop recipes by talking them through. The writing-down part (structured ingredients,
  steps with times, yields, nutrition) is drudgery, and the data has to be right or every downstream
  number is wrong. Nine months of commits, 95 PRs, one contributor, all of it paired with an agent.
- *Decision:* build the app as the thing an agent writes into, not an app that happens to have AI in it.
  Three pillars in the order they arrived: a catalog I control, a cooking-mode toolset that works on a
  counter, and an MCP surface so the agent does the clerical work.
- *Outcome:* the video you're about to see. The recipe in it was created from a chat.
- Set expectations: casual, decisions over features, questions anytime.

## 2. The video

**On slide**
- (play video, under 60 seconds)

**Notes**
- Three movements: ask the agent → cook it → trust the numbers.
- Tease: the video came out of pr-video, a separate app, not a screen recorder. Slide 11.
- Everything in it is real production data. The chat segments are Claude Desktop talking to the app's own
  MCP server. Watch for the coin with two sides: the agent writes the recipe through MCP, and the human
  sees and could edit the same recipe in RecipeDetail. Same capability, two users.

## 3. What a recipe app has to get right

**On slide**
- Authoring: structured ingredients, grouped steps with times, yields, and nutrition, without a spreadsheet.
- In the kitchen, on a touch device: scale by portions or pin one ingredient and scale around it · convert between units and read amounts in familiar measures · labelled timers pulled from the steps · notes while cooking · a shopping list across a meal.
- The agent takes the authoring side, cooking mode takes the kitchen side, and one data model has to serve both.

**Notes**
- *Authoring:* the drudgery list from the README's "Why this exists": write the ingredients down in a
  structure, give the steps their times, set the yield, know the macros without filling a spreadsheet per
  recipe or curating an ingredient database by hand. That is the side the agent and the normalization
  pipeline take over (slides 6 and 8).
- *Kitchen:* the app is used on a tablet or phone with wet hands, so 44 px targets, no hover, bold
  affordances (`.claude/docs/cooking-mode.md`). Scaling is by portions, or tap an amount and type what
  you actually have and the whole recipe re-anchors to it. The unit is an inline picker with the other
  system's reading beside it, and amounts read like a measuring set (slide 9). Timers are seeded, paused,
  from every step that has a name and a duration (`stepTimers` in `CookingMode.tsx`); the companion skill
  teaches the agent to write steps that carry them. Cooking notes are one small login-only feature of
  cooking mode: jot what to change next time, and the agent reads it when you iterate (agent-read-only,
  #25). Tapping ingredients builds a shopping list across a meal session of several recipes.
- *Point:* these are specific problems, not generic CRUD. Every decision in the rest of the deck is in
  service of one of them.

## 4. The stack, and where it overlaps yours

**On slide**
- Same shelf: Next.js · React · TypeScript · Storybook (+ addon-mcp) · Vitest + Testing Library · Playwright (in pr-video, the separate video pipeline)
- Different shelf: Tailwind on shadcn primitives, tokens hand-rolled in `globals.css` · Postgres on Supabase + pgvector · Gemini (embeddings, Flash-Lite structured output) · LangGraph · Docker on a VPS, with GitHub Actions CI that mirrors Vercel's per-PR previews
- Where we differ: styled-components vs Tailwind on shadcn · Figma→tokens vs hand-rolled tokens · published packages vs one app

**Notes**
- *Overlap:* the component layer would feel familiar. shadcn primitives in `src/components/ui/`, feature
  components compose them, Storybook is the visual doc, vitest holds the assertions
  (`.claude/docs/storybook.md`: "if removing a play() makes the story less visually informative, keep it;
  if it only makes it less tested, delete it").
- *Styling:* you are on styled-components; this app is Tailwind utility classes over shadcn primitives,
  with the tokens in `globals.css`. The component boundary is the same shape, the styling layer isn't.
- *Tokens, honestly:* `src/app/globals.css` is the whole design system. Decisions worth naming: the warm
  neutral remap of the entire `gray-*` scale to stone oklch literals in a plain `@theme` block (moving it to
  `@theme inline` breaks it silently); the radius scale flattened so every `rounded-*` is 2px and only
  `rounded-full` escapes; buttons and badges are pills; inputs are underline fields. These are "global
  shape re-themes tokens can't express", so they live in the generated primitives and get re-applied if
  the registry regenerates (`.claude/docs/styling.md`). A Figma pipeline would make half of this a config
  file. The other half (the gray remap gotcha, the cursor doctrine after Tailwind v4 dropped
  `cursor: pointer` from preflight) is the stuff you only learn by owning the CSS.
- *Hosting:* Docker standalone output on a VPS; GitHub Actions tests, builds, deploys and health-checks
  (`.github/workflows/deploy.yml`). The CI mirrors the Vercel features that matter for review: per-PR
  previews at `<branch>.new.raymonds.recipes`, surfaced as GitHub Deployments, "the same mechanism
  Vercel uses" (PR #22). Tradeoff: I own the deploy flakiness in exchange for a shared production
  Supabase and zero platform bill.
- *Database:* Postgres on Supabase. Recipes are rows with typed columns; pgvector holds the embeddings
  behind semantic search and ingredient matching. Why columns and not a document is slide 5.

## 5. Decision: Schema.org is an edge, columns are the truth

**On slide**
- Schema.org Recipe is the standard the web already speaks: search engines require it for rich snippets, so every recipe site, scraper and agent already produces and consumes it.
- Before: one `metadata.schema` JSON-LD blob, read by the UI and written by agents and scrapers.
- After: typed columns (`ingredients`, `instructions`, servings, the three `*_time` columns). Schema.org only at the edges: JSON-LD in, MCP in, image webhook out.

**Notes**
- *Why Schema.org at all:* it is the known standard and an SEO requirement for rich snippets, so existing
  platforms and tools already speak it: a scraped page carries it, search engines read it back out of the
  rendered page, and an agent can produce it from training data alone. That is why it stays the
  interchange format even after it stopped being the storage format.
- *Trigger:* the blob was convenient for a scraper and terrible for everything else: the UI read Schema.org
  spellings, agents wrote whatever a page carried, and odd stored shapes kept tempting me to widen the
  validated edge to match them.
- *Decision:* make the Schema.org vocabulary an external translation (`toSchemaOrgJsonLd`,
  `fromSchemaOrgIngredients`, `fromSchemaOrgInstructions`) and give every field a recipe owns its own
  column. Rule now in `CLAUDE.md`: "a new field a recipe has is a column". Alternatives: keep the blob and
  index into it (fast, but every reader re-derives shape); a document store (same problem with a nicer API).
- *Outcome:* the three-arm search (keyword trigram, semantic, ingredient match) runs on columns; the
  editor and the MCP tools share one repo layer; the blob decays on write.
- *Hindsight:* should have started with columns. And a rule I now carry everywhere: "stored shapes aren't
  contracts". When a row holds an odd shape, find the writer, don't widen the edge.

## 6. Decision: the app is an MCP server

**On slide**
- 14 tools over JSON-RPC at `/api/mcp/server`: recipes (8), ingredient catalog (5), `get_token`.
- MCP and the RecipeDetail editor are two sides of one coin: the same capability built for two users, an agent and a human. Both reach the same repo layer, so both get the same validation and sanitization.
- Two front doors for creating a recipe (#92): `create_recipe_detailed` for editors, `create_recipe_from_schema` for "here is a page's JSON-LD".
- A companion skill rides with the server: how to write timed, labelled steps, settle an amount by consensus, and when to create a catalog ingredient. Tools stay thin; the skill carries the opinions.
- Lesson from the first week: tool *names* anchor model behavior.

**Notes**
- *Trigger:* the first agent integration was an n8n workflow with a tool called `insert_recipe`. It upserted.
  The model, reading "insert", reached for raw SQL on every update and bypassed the embedding side effects.
  Dev log, March 2026: renamed to `upsert_recipe`, rewrote the description to surface side effects and name
  the anti-pattern. "Tool definitions are read at the moment of decision; memory rules aren't."
- *Decision (two sides, one layer):* the editor and the MCP tools are the same capability with two front
  ends, one for a human and one for an agent. Every tool is a thin mapping onto the repo functions the
  UI's API routes call (`createRecipeRow`, `updateRecipeRow`, the upload route). Zod validates both
  inputs, the nutrition key is stripped on every write whichever door it came through, and normalization
  is scheduled in the repo layer, so a chat-created recipe gets exactly the treatment a typed one does.
- *Decision (companion skill):* the tool descriptions are the API, but the house style lives in a skill
  the agent loads alongside the server: how to write steps so timers fall out of them, how to settle an
  amount or a gram weight by consensus, when to create a catalog ingredient (README: "Companion skill
  instructs your agent how to extract timed steps and create labelled timers from instructions").
  Putting that in the tool descriptions would bloat every call; putting it in a skill keeps the tools
  thin and lets the opinions change without a deploy.
- *Decision (two doors):* `create_recipe_detailed` assumes the caller knows the app's internals (the wrapper
  object, QuantitativeValue yields, HowToSection objects, ~1,500 characters of rules). A small model handed a
  page's JSON-LD can't produce that payload and each failure costs a round trip. Loosening the rich tool
  would make one tool mean two things. So: a second tool whose arguments *are* a Schema.org Recipe, shapes
  settled against real bbcgoodfood JSON-LD. It is a mapping onto the same `createRecipeRow`, not a second
  implementation.
- *Outcome:* the recipe in the video was created from a chat; its image was uploaded by the agent through
  `upload_recipe_image`.
- *Hindsight:* descriptions are the API. The repo now has an MCP skill whose rule is "references to code
  must be live".

## 7. Auth: the problems Auth0 solves, and how I solved them here

**On slide** (table)

| Problem Auth0 sells a solution to | What this app does |
|---|---|
| Hosted login + consent (Universal Login) | Password session cookie; `/oauth/authorize` consent page a logged-in owner must approve |
| Dynamic Client Registration | RFC 7591 at `/api/oauth/register`: HTTPS any host or HTTP loopback only (#14) |
| Resource-scoped tokens, Token Vault ("the agent never holds the root key") | `get_token`: 5-minute capability token bound to one recipe id (#17) |
| Fine-grained authorization | `routePolicy.ts`: every route declares who may call it, with a rationale. A test fails the build on an unregistered route, hits every protected route anonymously, and proves the dev-only door is shut in production: an agent-written endpoint can't ship ungated |
| M2M / API audience | JWTs with issuer `MCP_PUBLIC_URL`, audience `mcp`, PKCE S256, refresh tokens |

**Notes**
- Framing: Auth for MCP went GA in May 2026 and covers sign-in, discovery, client registration,
  resource-scoped tokens and token exchange; Token Vault keeps downstream credentials out of the agent.
  I built the subset I needed by hand, mostly in June 2026, because the only client was Claude Desktop and
  the only resource owner was me. Here's what each piece taught me about what the product is for.
- *DCR (#14):* Claude Desktop's remote MCP registers with `https://claude.ai/api/mcp/auth_callback`. My
  loopback-only policy rejected it: "Couldn't register with Recipe Viewer's sign-in service." Fix was the
  OAuth 2.1 best-practice matrix (RFC 8252 §7.3, §8.4), 13 tests. The registry note still says the endpoint
  is unbounded and rate limiting sits in the prevention backlog. That's a day of work I'd rather buy.
- *Capability tokens (#17):* the trigger was QA of the documented curl upload fast-path exposing that the
  whole write surface was unauthenticated, and recipe UUIDs leak through public URLs. The agent must never
  hold the OAuth token that authenticates the MCP session; reusing it on HTTP would have leaked it into
  model-visible curl commands. So an authenticated agent mints a token bound to the one recipe it's working
  on. A leaked token is one recipe for five minutes. Same shape as Token Vault's pitch: short-lived,
  task-scoped, root key never in the agent's hands. Also: per-route guards, not middleware, because Next.js
  middleware is not a security boundary (CVE-2025-29927).
- *Authorization as a test, the guardrail lens:* a coding agent adds an endpoint in minutes, and the
  failure mode is an endpoint that works and is open. `src/lib/api/routePolicy.ts` plus
  `route-auth-policy.test.ts` make "who may call this" a required declaration. Four gates: coverage (every
  `src/app/api/**/route.ts` found on disk must have a registry entry and vice versa, so a new route can't
  ship unclassified); behavioral (every protected route is invoked with no credentials and must answer
  401/403, so a route declared protected that forgets the guard fails too); containment (routes carrying
  the dev-only door are re-invoked with NODE_ENV stubbed to production and must still reject); declaration
  (the set of files using an `*OrDev` guard must equal the set registered with a dev-bypass policy).
  Anonymous routes are an explicit allowlist with a rationale each. When the CRUD API landed (#43) the
  gate generalized to every HTTP method and immediately caught that the MCP server's spec-required
  GET/DELETE stubs answer 405. It isn't FGA, it's a build-breaking policy registry, and it is the reason I
  can let an agent write API routes.
- *Hindsight:* writing an authorization server teaches you exactly what you'd pay someone else for.

## 8. Decision: let a state machine do the data massaging

**On slide**
- "Accurately track recipes in detail" means every ingredient line becomes a catalog row with grams.
- Purpose: Gemini takes the low-hanging fruit of normalization; the UI keeps the tools to intervene when it guesses wrong (re-match a line, type the grams, zero a line out).
- LangGraph normalization (#42): parse (Flash-Lite structured output, deterministic fallback) → match (embedding top-5; auto-accept ≥ 0.85, Flash-Lite adjudicates 0.60–0.85) → mint novel ingredients from USDA FoodData Central → persist with a fingerprint guard.
- Failure asymmetry: Gemini degrades, USDA leaves lines unmatched, a broken match query aborts.
- Scheduled on every create/update in the repo layer, so UI and MCP writes get it for free.

**Notes**
- *Trigger:* nutrition is only as good as the per-line gram estimate and the catalog match behind it. Doing
  that by hand per recipe is exactly the drudgery the project exists to remove.
- *Decision (agent for the easy part, UI for the rest):* the graph only fills gaps. It never rewrites the
  line text, never overwrites a curated match, and a re-run from the UI touches only the rows it is
  handed. The nutrition breakdown screen (`/recipes/[id]/ingredients`) is the intervention surface: change
  a line's catalog match, type a gram weight, set it to 0 to say "don't count this", or follow the link
  into the ingredient manager to fix the catalog row itself.
- *Decision (graph, plain functions):* LangGraph for the state machine (typed channels, conditional edges,
  an errors reducer), no LangChain model wrappers. Gemini and USDA go through the same raw-fetch clients as
  the rest of the codebase, so nodes unit-test with plain `vi.mock`.
- *Decision (asymmetry):* a failed parse falls back to the deterministic parser; a failed adjudication
  persists the line unmatched ("an unverified guess is worse than no association"); a USDA outage leaves
  lines unmatched but the run completes and is retryable; a failed match RPC aborts the whole run, because
  reading "no matches" from a broken query would classify every line as novel and mint duplicate catalog
  rows. The persist node re-reads the recipe and aborts if the ingredient fingerprint changed mid-run, so
  two rapid saves resolve to the newer one.
- *Decision (vocabulary):* novel ingredients are stored under the parsed name ("cumin seed"), not USDA's
  ("Spices, cumin seed"), because future matching embeds recipe language; the USDA description is kept as
  an alias for provenance.
- *Outcome:* the nutrition panel in the video filled itself when the agent created the recipe.
- *Hindsight:* thresholds were guesses "until the backfill provides real match-quality data". After the
  USDA-canonical refactor the match distribution compressed and the adjudicator started confirming bad
  candidates, so normalization is now human-in-the-loop and never bulk-run. The graph was right; the
  constants weren't.

## 9. Decision: amounts read like a measuring set

**On slide**
- A cook works from a fixed set of measures, and precision is rarely the point: ½ cup, not 0.47 cup.
- Snap bounded at an eighth; the stored figure stays exact on the line, so nutrition math is untouched.
- Read in the unit the kitchen owns, labelled as a glyph; flip the hint to the other system (#94, #95).

**Notes**
- *Trigger:* scaling 4 servings to 3 produced numbers no one can measure. This is a cooking problem, not a
  math problem: a cook works from the cups and spoons in the drawer, and for most lines precision isn't
  the priority. A kitchen app that says 0.47 cup has told you it doesn't cook.
- *Decision:* read an amount as the nearest size a measuring set actually holds, in whichever unit reads
  closest, and show the glyph rather than the decimal. Snapping is bounded at an eighth so a scaled quantity
  can't drift; the exact figure is still the one on the line, so nutrition math is untouched.
- *Outcome:* tiny feature, disproportionate trust signal. It's the beat in the video where the app looks
  like it was made by someone who cooks.
- *Hindsight:* this came in month nine. It should have come in month two; it's the kind of detail an agent
  will never propose unprompted because it's a kitchen fact, not a code fact.

## 10. How the repo is set up for agents

**On slide**
- `CLAUDE.md` is an *index*: repo-wide conventions, then "read the doc when the trigger fires" → `.claude/docs/*` (cooking mode, timers, recipe schema, api routes, data layer, nutrition, styling, storybook, fixtures, deployment, testing, parallel checkouts).
- Guardrails as tests: the route-policy gate; `Assert<Assignable<…>>` pins in source.
- Parallel checkouts with per-checkout ports: the same pattern I use at Okta (the TypeScript-in-tests follow-up ran in its own checkout).
- `@storybook/addon-mcp` (#3): the agent reads your stories. Story-vs-test discipline: Storybook = visual doc, vitest = assertions.
- CodeGraph MCP (#8): callers / callees / impact instead of grep and cat when building context.

**Notes**
- *Trigger:* an agent re-derives the codebase every session. Anything it has to rediscover, it will
  rediscover differently.
- *Decision (index + triggers):* the top-level file holds only rules that constrain any file you might open;
  everything scoped to a subsystem is a one-line trigger pointing at a doc, read when the trigger fires,
  not before. Keeps the always-loaded context small and the subsystem contracts complete.
- *Decision (guardrails as tests):* the route-policy registry fails the build on an unlisted route;
  `Assert<Assignable<>>` pins a hand-mirrored type union in source (tsconfig excludes tests, so an assertion
  in a test file checks nothing, learned in #76 review).
- *Decision (parallel checkouts):* each checkout gets its own ports and env
  (`.claude/docs/parallel-checkouts.md`), so two agent sessions work two branches at once without
  stepping on each other. Same pattern as at Okta: the TypeScript-in-tests follow-up branch lived in a
  second checkout while the main one kept moving.
- *Decision (Storybook addon, #3):* your design system already has the stories; the agent can open them,
  which is how the component rules in `.claude/docs/storybook.md` got enforced.
- *Decision (CodeGraph, #8):* the win isn't speed, it's context. Callers, callees and impact answer "what
  does this touch" in one call, where grep and cat loops dump whole files into the context window to find
  out (#8: "grep/Read loops are no longer the fastest way to navigate"). Config committed, 2MB index
  ignored.
- *Hindsight:* the rules that stuck are the ones with the incident attached ("PR #26 review", "PR #76
  review"). A rule without its story gets argued with.

## 11. App code → marketing asset

**On slide**
- pr-video is a separate app: it turns a PR and its preview URL into a narrated product clip.
- Flow: story (faithful extractor, then narrator) → Playwright specs (LLM authoring loop) → recorded clips → ElevenLabs voice per beat → Remotion composition → out.mp4
- The output doesn't have to be a final video: it can stop at the Remotion project, so a cut is tweaked in code after generation instead of regenerated.
- Gates between every stage; a human reviews the story and any spec that never goes green.
- For this video: hand-authored story through the existing gate; one extension for external clips (the Claude Desktop segments).

**Notes**
- *Trigger:* a PR's user-visible change is already described in the PR; the demo of it shouldn't be a
  separate chore. First target was recipe-viewer PR #2 (the timer card redesign); the agent got from PR URL
  plus preview URL to a navigated, narrated clip with no other input.
- *Decision (two LLM passes):* a neutral extractor that must stay faithful to the diff and invent nothing,
  then a narrator persona ("Max", upbeat product evangelist) that writes one spoken line per on-screen beat.
  Separating them is the anti-hallucination layer: facts are reviewable apart from voice.
- *Decision (beats as the sync unit):* the spec logs a marker before each beat's action; record captures
  marker timings; voice renders one mp3 per beat; render drops each line where its action happened.
  Voiceover duration is the source of truth per scene.
- *Decision (gates):* `script` stops for story review, `author` leaves unresolved highlights for a human,
  a smaller video beats a broken one. The agent skill drives the CLI so the human never touches JSON.
- *Decision (Remotion as the artifact):* the render stage is a Remotion project with the clips, the
  per-beat audio and the marker timings as data, so the deliverable can be the project rather than the
  mp4: re-time a beat, swap a line, change the caption overlay, and re-render without touching the
  pipeline.
- *What changed for a marketing cut:* the extractor wants a diff; a product tour has none. So the story was
  written by hand (with the agent) and seeded through the existing `--from-story` gate; direction notes in
  the PR description name the recipe and turn the caption overlay off. The chat segments can't be
  Playwright, so highlights gained a `clipSource: "external"` with hand-written marker timings.
- *Hindsight:* the pipeline's value is the gates, not the automation. Every "fully automatic" stage I
  built later grew a review step.
- Close here: offer the repo and the pipeline, both are public, then questions.
