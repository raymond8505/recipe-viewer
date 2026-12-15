# Demo video script (under 60 seconds)

A marketing video for recipe-viewer aimed at home cooks who develop and manage their own recipe
catalog. raymonds.recipes is one instance of the app. Produced with the pr-video pipeline
(`C:\projects\pr-video`); the machine-readable version is [story.json](story.json), the production
procedure is [handoff-video.md](handoff-video.md).

## Budget

pr-video targets ~3.5 s of speech per beat (one ~9-word line in Max's voice). The cut below is
15 beats ≈ 52 s plus crossfades, so it lands under 60 s. If a highlight runs long, cut from H3 first.

Narrator: "Max", pr-video's fixed persona (upbeat product evangelist, ElevenLabs voice "Will").
Caption overlay: off (`direction.overlay = false`); this is a marketing cut, not release notes.

## Three movements

**Ask → Cook → Trust.** An idea becomes a structured recipe through the agent; the recipe is cooked
from a counter; the numbers behind it are shown to be real.

## Recording surfaces

| Highlight | How it is captured | Why |
|---|---|---|
| H1a, H1c | Hand-recorded screen capture of Claude Desktop (+ a browser refresh at the end of H1c) | A chat with Claude can't be driven by the app's Playwright specs; pr-video needs the external-clip extension (see handoff) |
| H1b, H2, H3 | Playwright specs authored by pr-video against a **local dev server** (`http://127.0.0.1:3000`, `NODE_ENV=development`) on production Supabase | H3's ingredient-match screen is behind the login/dev door (`session-or-dev` in `routePolicy.ts`); the dev server opens it without a login step in the spec. Playwright recordings have no browser chrome, so the host is invisible. Data is production either way (parallel-checkouts doc: Supabase is shared). |

Anonymous-only surfaces are used everywhere else on purpose: the recipe grid, RecipeDetail, Cooking Mode
(including MealSearch and timers), the nutrition panel. Cooking notes are **login-only** in Cooking Mode
(`isLoggedIn` gate in `CookingMode.tsx`), so no beat touches them.

## Highlights and beats

### H1a — Ask the agent (external clip, 2 beats)
Claude Desktop, the Recipe Viewer MCP connector already authorized.

| # | On screen | Max says |
|---|---|---|
| 1 | Type: "I want a weeknight miso-ginger noodle bowl, four servings, under thirty minutes." | Start with the idea, not the spreadsheet. |
| 2 | Claude replies with the plan and calls `create_recipe_detailed`; the tool result shows the new recipe's URL. | Your agent writes the recipe straight into your catalog. |

### H1b — See it in the app (Playwright, 3 beats)

| # | On screen | Max says |
|---|---|---|
| 1 | Recipe grid; the new recipe card is there (no image yet). | And there it is, already in your collection. |
| 2 | Open RecipeDetail: grouped ingredients, numbered steps with times, servings. | Ingredients grouped, steps timed, servings set. Structure, not a wall of text. |
| 3 | Scroll to the nutrition panel: already populated. | Nutrition is already worked out, line by line. |

### H1c — The agent takes the photo (external clip, 2 beats)

| # | On screen | Max says |
|---|---|---|
| 1 | Back in Claude: "Give it a photo." Claude calls `upload_recipe_image` with a generated image. | Ask for a photo, and the agent handles that too. |
| 2 | Refresh the browser: the card now shows the image. | Now it looks as good as it sounds. |

### H2 — Cook it (Playwright, tablet-width viewport, 4 beats)

| # | On screen | Max says |
|---|---|---|
| 1 | From RecipeDetail, tap "Cook"; Cooking Mode opens: big steps, big targets. | Cooking Mode is built for a counter, not a desk. |
| 2 | Change servings from 4 to 3; amounts re-read as measuring-set sizes (½ cup, ¾ tsp), not decimals. | Scale it, and the amounts read like your measuring cups. |
| 3 | Tap a step's timer; it starts in the timer ribbon. | Timers live right where the steps are. |
| 4 | Search for a side dish in MealSearch and add it; a second meal tab appears, timers share one place. | Add a side, and the whole meal cooks together. |

### H3 — Trust the numbers (Playwright, 4 beats)

| # | On screen | Max says |
|---|---|---|
| 1 | Back on RecipeDetail, tap an amount: the hint flips to the other measuring system (grams ↔ cups). | Every amount can speak metric or imperial. |
| 2 | Open the nutrition breakdown: each ingredient line matched to a catalog row with its USDA source badge. | Each ingredient is matched to real food data, not guessed. |
| 3 | The Nutrition Facts label, per serving. | So the label is one you can actually trust. |
| 4 | Return to the grid; search "something with miso"; results carry ingredient-match badges. | And search understands food, not just keywords. |

Closing frame: the grid with the search results. No end card yet (imagery is a later pass).

## Direction notes (go in the PR description that keys the run)

- Use the recipe the agent creates live on recording day; publish it so anonymous surfaces show it.
- No caption overlay over the video.
- Tablet-width viewport for H2; default desktop for the rest.
- Prefer `.first()` on selectors; the app has no test ids (accessible selectors only).

## Open questions for recording day

- Does the agent-created recipe need a manual nutrition check before H1b beat 3? Normalization is
  human-in-the-loop (memory: thresholds compressed); if a line is unmatched, fix it in NutritionDetail
  before recording.
- H2 beat 2 depends on at least one volumetric ingredient scaling to a snapped reading; choose amounts in
  the recipe prompt that do (e.g. 1 cup stock → ¾ cup at 3 servings).
