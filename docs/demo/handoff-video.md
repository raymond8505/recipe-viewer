# Handoff: produce the demo video with pr-video

For a Claude Code session in `C:\projects\pr-video`, driven by its `pr-video` skill
(`.claude/skills/pr-video/SKILL.md`). Script and beats: [video-script.md](video-script.md); the
machine-readable story is [story.json](story.json). Target: under 60 seconds.

## 1. One pipeline extension: external clips

pr-video records every clip with Playwright against the preview URL. Two highlights in this video are
Claude Desktop screen captures (`Ask the agent`, `The agent takes the photo`), which Playwright cannot
produce. Add the smallest change that lets a highlight bring its own clip:

- `src/manifest.ts`: extend `ManifestHighlightSchema` with
  `clipSource: z.enum(["playwright", "external"]).default("playwright")` and, for `external`,
  `externalClipPath: z.string()` (path to a hand-recorded mp4, relative to the run dir).
- `src/pipeline/story.ts`: `StoryFileSchema` accepts the same two optional fields on a highlight and
  `seedManifest` copies them through (the story file is the only input that can declare them).
- `src/pipeline/author.ts`: skip `external` highlights (status straight to `authored`, no spec).
- `src/pipeline/record.ts`: for `external`, copy `externalClipPath` to `clips/<id>.webm` or `.mp4` and
  read `clips/<id>.beats.json` if present (hand-written marker seconds, same shape the clip reporter
  writes); then reconcile status to `recorded` like any other clip. Keep the "clip predates this run"
  guard from firing on these (the mtime is the recording, not a stale run).
- `normalize`, `voice`, `render`: unchanged. Normalize already converts any input to CFR mp4; render
  already falls back to sequential beat placement when markers are missing.
- Tests: one for the schema default, one for `record` picking up an external clip and its markers.
  Update `README.md` and the skill's stage table.

Why this and not driving claude.ai with Playwright: a logged-in third-party UI is fragile to automate
and not something the pipeline should own. Why not splice by hand in Remotion: the beat-marker sync and
voice stages are the value; the external clip should flow through them.

## 2. Key the run on a real PR

The run dir and the story stage are keyed on a PR number. Open a PR from the `demo` branch
(`docs: demo script, deck outline and handoffs`). Its description must carry the direction notes from
`story.json` (`direction.notes`) and the sentence "no caption overlay over the video", because the
extractor (commit 0171e6d) reads direction from the PR body if `script` is ever run without
`--from-story`.

## 3. Prerequisites on recording day

1. Start recipe-viewer locally on a distinct host: `PORT=3000` in `.env.yarn`, browse at
   `http://127.0.0.1:3000`, `MCP_PUBLIC_URL` pointing at the same host:port (see
   `.claude/docs/parallel-checkouts.md`). `NODE_ENV=development` opens the nutrition breakdown without a
   login; data is production Supabase. Playwright records no browser chrome, so the host is invisible.
2. In Claude Desktop, with the Recipe Viewer MCP connector authorized against production, create the
   recipe live: "a weeknight miso-ginger noodle bowl, four servings, under thirty minutes", with at
   least one volumetric amount that snaps cleanly at 3 servings (1 cup stock → ¾ cup). Record this as
   `clips/ask-the-agent.mp4` while it happens. Publish the recipe (`update_recipe` status) so anonymous
   pages show it.
3. Check the nutrition breakdown: normalization is human-in-the-loop (thresholds compressed after the
   USDA-canonical refactor). Fix any unmatched line in NutritionDetail before recording H3.
4. Record `clips/the-agent-takes-the-photo.mp4`: ask for a photo, `upload_recipe_image` runs, refresh
   the grid. Write `clips/<id>.beats.json` for both external clips with the second each beat's action
   starts (two entries each).

## 4. Run the pipeline

```
yarn pr-video init <pr> --preview-url http://127.0.0.1:3000
copy docs/demo/story.json  → runs/raymond8505-recipe-viewer-pr<N>/story.json
yarn pr-video script <pr> --from-story
yarn pr-video probe <pr>
yarn pr-video author <pr>          # hand-debug any unresolved highlight per the skill
yarn pr-video record <pr>
yarn pr-video normalize <pr>
yarn pr-video voice <pr>
yarn pr-video render <pr>
```

Highlight ids are slugs of the titles: `ask-the-agent`, `see-it-in-the-app`,
`the-agent-takes-the-photo`, `cook-it`, `trust-the-numbers`. Spec filename must equal the id.

Spec notes for the author stage (feed them in as direction, or hand-fix):
- H2 runs at a tablet-width viewport (`page.setViewportSize`), the rest at desktop.
- Cooking Mode entry is the "Cook" control on RecipeDetail; servings change through the
  `ServingsControl`; MealSearch is the search field inside Cooking Mode; timers start from a step.
- H3's "nutrition breakdown" link only renders for callers allowed to curate; under the dev server it
  is present. If it is not, the dev door is shut: check `NODE_ENV`.
- Assert what the viewer sees (visible text), never widget internals.

## 5. Check before shipping

- Total duration under 60 s (`clips/*.mp4` durations in `manifest.json` plus crossfades). Cut from
  `trust-the-numbers` first if long.
- Every beat's line lands on its action (`markerSec`); nudge with `voOffsetSec` at the render gate.
- Nothing in frame shows a login state, a draft badge, or the localhost URL.
- Write one dev-log entry for pr-video (project `pr-video`): the external-clip decision, the tour-mode
  input, and the measured duration (no invented metrics).
