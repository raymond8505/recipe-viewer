# Handoff: build the deck in Google Slides

For a Claude Code session in this repo **with the Google Slides connector turned on** (this chat had
only Google Drive, which can create a deck but not edit one). Source of truth for content:
[deck-outline.md](deck-outline.md). Twelve slides, speaker notes per slide, no images yet.

## Before the first tool call

1. Confirm the Slides editor tools are present (search deferred tools for "slides presentation update";
   the Drive-only tool set is `mcp__claude_ai_Google_Drive__*`). If only Drive is present, stop and ask
   the user to enable the connector; do not build a `.pptx` instead.
2. Load the `anthropic-skills:google-workspace` skill and read its `references/slides.md` in full:
   positions are in EMU, element size is size × scale, an unmasked read can exceed 150 KB, Slides never
   shrinks text to fit.
3. Read `deck-outline.md` once, whole.

## Build

1. Create the deck with Drive `create_file`, `contentMimeType: application/vnd.google-apps.presentation`,
   title `Recipe Viewer — how it was built (Okta internal demo)`. Note the file id.
2. Read the presentation (masked, include `revisionId`), then for each slide in the outline, in one
   batch per logical step with `writeControl.requiredRevisionId` from a read taken after the previous
   write:
   - a `TITLE_AND_BODY` layout slide; title = the `## N.` heading without the number;
   - body = the **On slide** bullets, verbatim (keep them short; the outline already trims them);
   - slide 6 is a two-column table (the markdown table in the outline), not bullets;
   - speaker notes = the full **Notes** block for that slide, converted from markdown to plain text
     (keep the *Trigger / Decision / Outcome / Hindsight* labels as leading words of each paragraph).
3. Re-read after each batch and check the result before moving on. Slides edits may not appear in an
   open deck until reloaded; say so if the user reports a blank slide.
4. No images, no theme changes, no charts. Imagery is a separate pass once the content is approved.
5. Finish by linking the deck in the reply inside the sentence that says what was built. The link
   stays the same on later edits.

## Content rules the slides must keep

- Every factual claim keeps its source marker (PR number, file name, or doc) in the notes, so it stays
  checkable from the stage.
- Slide 6's "Not built" row is the honest list; do not soften it.
- Quotes attributed to PR bodies are verbatim from those PRs (#14, #17, #22, #25, #27, #42, #43, #92).
- Raymond's founding-why quote on slide 1 is verbatim from the planning survey.

## After building

- Mention that the deck was built from `docs/demo/deck-outline.md` on the `demo` branch, so content
  edits should go to the outline first and be re-applied, or be made in the deck and back-ported.
- Offer, don't do: a pass to add imagery (screenshots from the video, the route-policy table, the
  LangGraph diagram).
