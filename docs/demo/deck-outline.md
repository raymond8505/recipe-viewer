# Deck outline — "Recipes are fun to think about and miserable to write"

Internal demo for the Okta marketing universal-design-system team. 10-minute slot: sub-60s video
(see [video-script.md](video-script.md)) then this deck, ~8.5 minutes, casual, speaker notes only.
No imagery yet.

Speaker notes follow the dev-log entry shape so each slide is one decision arc:
**Trigger** · **Decision** (what / why / tradeoffs / alternatives) · **Outcome** · **Hindsight**.
Every claim names its source (PR number, file, or doc) so the deck can be checked.

Audience facts that shaped it: already deep in agentic workflows; shares Next.js/React/TS, Storybook,
Vitest/RTL/Playwright with this project; differs on Figma→tokens pipeline, headless CMS, monorepo with
published packages, and Vercel hosting.

Timing guide: slides 1, 3, 6, 7, 9, 11 ≈ 1 min each; the rest ≈ 30 s. Video 1 min. Total ≈ 9.5 min.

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
- Tease: the video itself came out of a pipeline, not a screen recorder. Slide 11.
- Everything in it is real production data. The chat segments are Claude Desktop talking to the app's own
  MCP server.

## 3. The stack, and where it overlaps yours

**On slide**
- Same shelf: Next.js 16.3 · React 18 · TypeScript · Tailwind 4 · shadcn (radix-nova) · Storybook 10 (+ addon-mcp) · Vitest + Testing Library · Playwright (in the video pipeline)
- Different shelf: Supabase + pgvector · Gemini (embeddings, Flash-Lite structured output) · LangGraph · Docker + Traefik on a VPS, per-PR staging via GitHub Deployments
- Where we differ: hand-rolled tokens in `globals.css` vs Figma→tokens · rows in Postgres vs a headless CMS · one app vs published packages · VPS vs Vercel

**Notes**
- *Overlap:* the component layer would feel familiar. shadcn primitives in `src/components/ui/`, feature
  components compose them, Storybook is the visual doc, vitest holds the assertions
  (`.claude/docs/storybook.md`: "if removing a play() makes the story less visually informative, keep it;
  if it only makes it less tested, delete it").
- *Tokens, honestly:* `src/app/globals.css` is the whole design system. Decisions worth naming: the warm
  neutral remap of the entire `gray-*` scale to stone oklch literals in a plain `@theme` block (moving it to
  `@theme inline` breaks it silently); the radius scale flattened so every `rounded-*` is 2px and only
  `rounded-full` escapes; buttons and badges are pills; inputs are underline fields. These are "global
  shape re-themes tokens can't express", so they live in the generated primitives and get re-applied if
  the registry regenerates (`.claude/docs/styling.md`). A Figma pipeline would make half of this a config
  file. The other half (the gray remap gotcha, the cursor doctrine after Tailwind v4 dropped
  `cursor: pointer` from preflight) is the stuff you only learn by owning the CSS.
- *Hosting:* Docker standalone output behind Traefik on a VPS; GitHub Actions tests, builds, SSHes, health
  checks (`.github/workflows/deploy.yml`). Per-PR previews at `<branch>.new.raymonds.recipes` surfaced as
  GitHub Deployments, "the same mechanism Vercel uses" (PR #22). Tradeoff: I own the SSH flakiness
  (the deploy job's `dial tcp :22 i/o timeout` is chronic) in exchange for a shared production Supabase
  and zero platform bill.
- *CMS:* recipes are rows with typed columns, not documents. That decision is slide 4.

## 4. Decision: Schema.org is an edge, columns are the truth

**On slide**
- Before: one `metadata.schema` JSON-LD blob, read by the UI and written by agents and scrapers.
- After: typed columns (`ingredients`, `instructions`, `servings_amount/unit`, three `*_time` columns). Schema.org only at the edges: JSON-LD in, MCP in, image webhook out.
- Three migrations: ingredients (#76, Sep 2026), instructions (#78, Sep 2026), the rest of the blob (#93, Nov 2026). Blob now holds exactly two fields, awaiting tagging.

**Notes**
- *Trigger:* the blob was convenient for a scraper and terrible for everything else: the UI read Schema.org
  spellings, agents wrote whatever a page carried, and odd stored shapes kept tempting me to widen the
  validated edge to match them.
- *Decision:* make the Schema.org vocabulary an external translation (`toSchemaOrgJsonLd`,
  `fromSchemaOrgIngredients`, `fromSchemaOrgInstructions`) and give every field a recipe owns its own
  column. Rule now in `CLAUDE.md`: "a new field a recipe has is a column". Alternatives: keep the blob and
  index into it (fast, but every reader re-derives shape); a document store (same problem with a nicer API).
- *Tradeoffs:* three migrations with backfills, a hydrate/reconcile dance between `recipes.ingredients`
  and `recipe_ingredients` rows, and the servings cutover refusing quantity yields like "300ml" (17 rows
  needed a human to type a count).
- *Outcome:* the three-arm search (keyword trigram, semantic, ingredient match) runs on columns; the
  editor and the MCP tools share one repo layer; the blob decays on write.
- *Hindsight:* should have started with columns. And a rule I now carry everywhere: "stored shapes aren't
  contracts". When a row holds an odd shape, find the writer, don't widen the edge.

## 5. Decision: the app is an MCP server

**On slide**
- 14 tools over JSON-RPC at `/api/mcp/server`: recipes (8), ingredient catalog (5), `get_token`.
- Two front doors for creating a recipe (#92): `create_recipe_detailed` for editors, `create_recipe_from_schema` for "here is a page's JSON-LD".
- `cookingNotes` is agent-read-only (#25): strip and warn, don't reject.
- Lesson from the first week: tool *names* anchor model behavior.

**Notes**
- *Trigger:* the first agent integration was an n8n workflow with a tool called `insert_recipe`. It upserted.
  The model, reading "insert", reached for raw SQL on every update and bypassed the embedding side effects.
  Dev log, March 2026: renamed to `upsert_recipe`, rewrote the description to surface side effects and name
  the anti-pattern. "Tool definitions are read at the moment of decision; memory rules aren't."
- *Decision (two doors):* `create_recipe_detailed` assumes the caller knows the app's internals (the wrapper
  object, QuantitativeValue yields, HowToSection objects, ~1,500 characters of rules). A small model handed a
  page's JSON-LD can't produce that payload and each failure costs a round trip. Loosening the rich tool
  would make one tool mean two things. So: a second tool whose arguments *are* a Schema.org Recipe, shapes
  settled against real bbcgoodfood JSON-LD. It is a mapping onto the same `createRecipeRow`, not a second
  implementation.
- *Decision (cookingNotes):* users author it in cooking mode; agents shouldn't overwrite it. Rejecting the
  whole call when a model includes it in a full schema is hostile, so the field is stripped with a warning
  in the response, and clearing gets its own explicitly scoped tool.
- *Outcome:* the recipe in the video was created from a chat; its image was uploaded by the agent through
  `upload_recipe_image`.
- *Hindsight:* descriptions are the API. The repo now has an MCP skill whose rule is "references to code
  must be live".

## 6. Auth: the problems Auth0 solves, and how I solved them here

**On slide** (table)

| Problem Auth0 sells a solution to | What this app does |
|---|---|
| Hosted login + consent (Universal Login) | Password session cookie; `/oauth/authorize` consent page a logged-in owner must approve |
| Dynamic Client Registration | RFC 7591 at `/api/oauth/register`: HTTPS any host or HTTP loopback only (#14) |
| Resource-scoped tokens, Token Vault ("the agent never holds the root key") | `get_token`: 5-minute capability token bound to one recipe id (#17) |
| Fine-grained authorization | `routePolicy.ts`: every route declares its exposure with a written rationale; a test fails the build if a route is missing and hits every protected route anonymously |
| M2M / API audience | JWTs with issuer `MCP_PUBLIC_URL`, audience `mcp`, PKCE S256, refresh tokens |
| MFA, CIBA async approval, JWKS rotation, DCR rate limits, revocation UI, multi-user | Not built. This is the buy list. |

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
- *Authorization as a test:* `src/lib/api/routePolicy.ts` plus `route-auth-policy.test.ts`. Anonymous
  routes are an explicit allowlist with a rationale each; the test invokes every protected route with no
  credentials and asserts 401/403, and proves the dev-only door is shut under production. When the CRUD
  API landed (#43) the gate generalized to every HTTP method and immediately caught that the MCP server's
  spec-required GET/DELETE stubs answer 405. It isn't FGA, it's a build-breaking policy registry. For one
  tenant that's the right size.
- *Not built:* MFA; async user approval (CIBA) for an agent acting while I'm away; key rotation (HS256 with
  one shared secret, no JWKS); DCR rate limiting; a way to see and revoke clients; multi-user accounts
  (the `better-auth` branch has users and sessions with scrypt, unmerged). Each of those is where the
  product earns its price, and the first one I'd swap in is Auth for MCP as the authorization server with
  the app as the resource server.
- *Hindsight:* writing an authorization server teaches you exactly what you'd pay someone else for.

## 7. Decision: let a state machine do the data massaging

**On slide**
- "Accurately track recipes in detail" means every ingredient line becomes a catalog row with grams.
- LangGraph normalization (#42): parse (Flash-Lite structured output, deterministic fallback) → match (embedding top-5; auto-accept ≥ 0.85, Flash-Lite adjudicates 0.60–0.85) → mint novel ingredients from USDA FoodData Central → persist with a fingerprint guard.
- Failure asymmetry: Gemini degrades, USDA leaves lines unmatched, a broken match query aborts.
- Scheduled on every create/update in the repo layer, so UI and MCP writes get it for free.

**Notes**
- *Trigger:* nutrition is only as good as the per-line gram estimate and the catalog match behind it. Doing
  that by hand per recipe is exactly the drudgery the project exists to remove.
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

## 8. Decision: amounts read like a measuring set

**On slide**
- ½ cup, not 0.47 cup. Snap bounded at an eighth; the stored figure stays exact on the line.
- Read in the unit the kitchen owns, labelled as a glyph; flip the hint to the other system (#94, #95).

**Notes**
- *Trigger:* scaling 4 servings to 3 produced numbers no one can measure. A kitchen app that says 0.47 cup
  has told you it doesn't cook.
- *Decision:* read an amount as the nearest size a measuring set actually holds, in whichever unit reads
  closest, and show the glyph rather than the decimal. Snapping is bounded at an eighth so a scaled quantity
  can't drift; the exact figure is still the one on the line, so nutrition math is untouched.
- *Outcome:* tiny feature, disproportionate trust signal. It's the beat in the video where the app looks
  like it was made by someone who cooks.
- *Hindsight:* this came in month nine. It should have come in month two; it's the kind of detail an agent
  will never propose unprompted because it's a kitchen fact, not a code fact.

## 9. How the repo is set up for agents

**On slide**
- `CLAUDE.md` is an *index*: repo-wide conventions, then "read the doc when the trigger fires" → `.claude/docs/*` (cooking mode, timers, recipe schema, api routes, data layer, nutrition, styling, storybook, fixtures, deployment, testing, parallel checkouts).
- Guardrails as tests: the route-policy gate; `Assert<Assignable<…>>` pins in source; husky pre-push runs the whole suite.
- Reasoning lives in the PR body: "Why this approach / Why this behavior / Why here / Why now".
- Stacked review branches; parallel checkouts with per-checkout ports; CodeGraph instead of grep loops (#8); Storybook MCP addon (#3).

**Notes**
- *Trigger:* an agent re-derives the codebase every session. Anything it has to rediscover, it will
  rediscover differently.
- *Decision (index + triggers):* the top-level file holds only rules that constrain any file you might open;
  everything scoped to a subsystem is a one-line trigger pointing at a doc, read when the trigger fires,
  not before. Keeps the always-loaded context small and the subsystem contracts complete.
- *Decision (PR bodies as the dev log):* every PR body answers why this approach, why this behavior, why
  here, why now. Those sections are why this deck exists: the slides are quotes from #17, #22, #25, #27,
  #42, #43, #92 rearranged. Show one: #42's failure-asymmetry paragraph.
- *Decision (guardrails as tests):* the route-policy registry fails the build on an unlisted route;
  `Assert<Assignable<>>` pins a hand-mirrored type union in source (tsconfig excludes tests, so an assertion
  in a test file checks nothing, learned in #76 review).
- *Decision (CodeGraph, #8):* "the codebase has enough cross-file structure that grep/Read loops are no
  longer the fastest way to navigate". Config committed, 2MB index ignored.
- *Hindsight:* the rules that stuck are the ones with the incident attached ("PR #26 review", "PR #76
  review"). A rule without its story gets argued with.

## 10. Devtools worth stealing

**On slide**
- `@storybook/addon-mcp`: the agent reads your stories. Story-vs-test discipline: Storybook = visual doc, vitest = assertions.
- CodeGraph MCP: callers / callees / impact in sub-millisecond reads.
- husky pre-push runs the full suite (installed from `postinstall`, because Yarn 4 never runs `prepare`).
- `validate-deploy-env.sh`: keeps deploy and staging env lists in sync. Was dormant for months: gitignored by `*.sh`.
- `yarn stop`: frees this checkout's ports and nothing else.
- Headless Chrome *measures* a layout defect; nobody diagnoses "it shrinks" from class names.

**Notes**
- Pick two to dwell on: the Storybook addon (your design system already has the stories; the agent can
  open them, which is how the component rules in `.claude/docs/storybook.md` got enforced) and the env
  validator story (a guardrail that silently didn't run because the hook was ignored by a wildcard; the
  fix was the file, the lesson was "verify the guardrail fires").
- The CSS rule is a workflow rule, not a tool: any sizing defect gets measured in headless Chrome before
  anyone theorizes. It ended a class of "I think it's the flex child" conversations.

## 11. App code → marketing asset

**On slide**
- pr-video: PR + preview URL → story (faithful extractor, then narrator) → Playwright specs (LLM authoring loop, 5 attempts, ARIA snapshot fed back on failure) → clips → ElevenLabs per beat → Remotion with beat markers → out.mp4
- Gates between every stage; a human edits `story.json` and hand-debugs specs that never go green.
- Three gotchas: stale artifacts; spec filename must equal highlight id; normalize VFR webm to CFR mp4 before Remotion.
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
- *What changed for a marketing cut:* the extractor wants a diff; a product tour has none. So the story was
  written by hand (with the agent) and seeded through the existing `--from-story` gate; direction notes in
  the PR description name the recipe and turn the caption overlay off. The chat segments can't be
  Playwright, so highlights gained a `clipSource: "external"` with hand-written marker timings.
- *Hindsight:* the pipeline's value is the gates, not the automation. Every "fully automatic" stage I
  built later grew a review step.

## 12. What's next, and three things to carry over

**On slide**
- Next: Auth for MCP as the authorization server; the tagging system that retires the last two blob fields; tour mode as a first-class pr-video input.
- Carry over: docs as triggers · guardrails as tests · PR bodies as the dev log.
- Questions.

**Notes**
- Auth swap is the obvious one for this room: keep the resource server and the capability-token idea,
  hand the client registration, consent and key management to a product.
- The three carry-overs are workflow, not stack. They'd apply to a design-system monorepo unchanged: a
  per-package index with triggers, a test that fails the build when a component ships without a story, and
  PR templates that ask why.
- Offer the repo and the pipeline; both are public.
