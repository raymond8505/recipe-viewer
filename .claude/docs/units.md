# Units, Readings, and the Unit Dropdown

Everything here lives in `src/lib/units.ts`, which is pure and client-safe. Its UI consumers are
`IngredientItem` (the amount and the hint on every recipe line, in the detail view and in cooking
mode alike) and the `UnitSelector` dropdown it renders; `nutritionMath` and `usda` are its other
callers.

## A unit belongs to one of three groups, and a length crosses to nothing

`UNIT_DEFS` holds volume (base ml), weight (base g) and **length** (base mm) — a length because
recipes write "2-inch piece ginger", where the number is the size of one object rather than how much
of it there is. A volume and a weight convert into each other through the food's density. A length
converts only to other lengths, however much the catalog knows: no density answers what a piece that
big weighs, because that depends on the food's shape. That prohibition is asserted in three places
(`convertWithDensity`, `unitOptions`, `gramsForLine`) and each has a test; it is not an oversight to
be generalized away.

## Two converters, with opposite failure semantics

This is the thing to get right before editing anything else here.

| | across groups | unknown / null unit | length pairing |
| --- | --- | --- | --- |
| `convert(amount, from, to)` | returns `amount` **unchanged** | returns `amount` unchanged | returns `amount` unchanged |
| `convertWithDensity(amount, from, to, density)` | converts, or **null** with no usable density | **null** | **null** |

`convert`'s passthrough is load-bearing and stays: it is precisely the behaviour that
`isWeightUnit` / `isVolumeUnit` are asked **positively** to guard against, and `readAsMeasure`'s
group test too — reached with a length, a `g` conversion would weigh 2 inches of ginger as 2 grams.
`units.test.ts` pins `convert(1, "cup", "oz") === 1` beside its `convertWithDensity` sibling so the
pair reads as a pair.

**Prefer `convertWithDensity` wherever a passthrough would be a wrong answer** — anywhere a figure is
shown to someone, or fed back into the recipe's scale. Both directions go through ml/g with the same
constant, so a round trip returns the original to float precision.

A density of **0, negative, or non-finite is no density** (`hasDensity`). The column is a bare
`numeric` with no CHECK and the USDA import writes `deriveDensity`'s median through
`createIngredientRow` without passing through the zod `.positive()`, so this is a real input. A line
that weighed exactly 0 g would read as `measured`, satisfy `fullyCovered`, and put an untraceable
total in front of a reader — the 0-gram answer belongs to a curator's `estimated_grams` alone (see
[nutrition.md](nutrition.md)).

`convertWithDensity` is also the identity when `from === to`, including when both are null. That one
line is why a unitless line ("3-5 cloves garlic") can still anchor: its typed amount is in the same
nothing the recipe states it in.

## Amounts are read onto the sizes a kitchen owns

`MEASURING_SIZES_PER_UNIT` is the lattice: cup in quarters, thirds, halves and two-thirds; tbsp in
halves only; tsp down to an eighth. Every other volume (ml, fl oz, pt, qt, gal, L) and every weight
has no lattice at all — a pound is not measured in customary fractions, and 3.04 ml really is 3.04 ml.
An eighth cup is deliberately absent: a cook writes that amount "2 tbsp".

- `snapToMeasuringSize(value, unit, tolerance?)` → the nearest size and its relative `drift`, or null
  past the tolerance / for a unit with no lattice. Snapping to the **lattice** rather than to a
  decimal grid is what tells conversion residue from a real half: 2.5 tbsp is itself a lattice point
  while 3.0433's nearest point is 3, and no decimal threshold draws that line.
- `readAsMeasure(value, storedUnit, tolerance?)` → the unit an amount reads best in, trying cup, tbsp
  then tsp, largest first. `MAX_SCOOPS` caps how many of a unit a cook counts out (tbsp 8, tsp 6)
  and applies **only here** — to the automatic reading. A unit asked for from the dropdown is
  answered in that unit however many scoops it comes to.
- `READING_TOLERANCE` (0.15) is how far a size may sit from the amount and still stand in for the
  recipe's figure; `HINT_TOLERANCE` (0.25) is the looser bar for a hint beside that figure.
- **Guard it stays volume-only.** `readAsMeasure`'s `isVolumeUnit(storedUnit)` check is the only
  thing stopping a weight line from auto-reading as a measuring size. With a density in scope the
  tempting "improvement" is to drop it, and then "454 g lean ground chicken" renders as "2 cup" by
  default. Two tests in `IngredientItem.test.tsx` pin the default reading in both directions.

A glyph (`formatMeasure`, `MEASURE_GLYPHS`) is a **label**, and only a size the lattice actually
holds gets one — a glyph on screen is the claim that the number is something in a drawer. The amount
itself stays the number every other reader operates on, which is why the editor seeds decimals.

## The display ladder

**What a line shows is `readScaledIngredient(ing, selectedUnit)`** (`src/lib/ScalableRecipe.ts`):
the headline amount and unit, and the hint beside them, with `ingredientReadingText` as the same
reading in one string. `IngredientItem` renders it. Change the reading there, never in a caller.

**MCP `scale_recipe` states lines its own way** (`readScaledLine`, `src/lib/scaleReading.ts`), and
on two points deliberately differs from the page — kept to the tool until the page is decided:

- **A line's own equivalent is scaled, not repeated.** 372 stored lines state one in parentheses
  ("6 pounds (2.75kg) brisket"). The page leaves it in the line's text, so a scaled line reads
  "4 lb (≈ 1.8 kg) (2.75kg)" — the second figure still the one for 6 lb. The tool lifts it out
  (`splitStatedEquivalent`: a parenthetical whose whole content parses as amount + unit), scales
  it, and shows it as the hint in place of its own conversion. One right after a bare count is a
  single item's size ("1 (113g) log", "2 (15 oz) cans") and stays put.
- **A scaled figure is not the recipe's figure.** `readAsMeasure` gives the stored unit drift 0,
  which is right at 1× and why the page shows ⅔ cup × ⅔ as "0.44 cup". The tool's default
  `rounded` mode reads a scaled volume with `readComputedAsMeasure` instead, where the stored unit
  competes on its lattice like any other (→ 7 tbsp), and notes the exact figure; `exact` mode states
  the line's own unit unrounded. Counts round to the nearest half, whole from 10.

`scale_recipe` drives `ScalableRecipe` through the reducer in `src/lib/scaleRecipe.ts`, whose
`anchor_ingredient` converts a figure in another unit back to the line's own exactly as
`commitEdit` does (below) — and refuses, rather than anchoring, when `convertWithDensity` has no
path.

`convertAmountForDisplay(amount, fromUnit, toUnit, densityGPerMl)` is the whole of what a line
shows, in four branches:

1. **the unit it is already in** → the amount verbatim. This case exists to show the recipe's own
   figure, so it must not multiply and divide by one constant and land back only by luck.
2. **another unit in the same group** → converted, then read onto the measuring sizes.
3. **across the density boundary** → the same reading where the unit has a lattice, and a
   glance-rounded figure (`roundForGlance`: whole numbers from 10 up, one decimal below) where it has
   none. **Snap before round, never after** — rounding a size that landed on the lattice is exactly
   what takes its glyph away, turning 1⅔ into 1.7.
4. **anything that cannot convert** → null, and the caller falls back to the recipe's own unit.

A cross-group figure is approximate several times over: the rounding, the reading, and the density's
own spread (flour is 120–145 g per cup depending on how it was scooped). Nothing marks it, because
`IngredientItem` keeps the recipe's own figure on the line beside it whenever the display unit is not
the stored one. **That hint is what makes an inexact headline safe** — it is not optional decoration,
and the `≈` sign belongs to the cross-*system* hint, never to the recipe's own stored figure.

## The dropdown

`unitOptions(unit, density)` returns the groups in the order they are offered: the line's own group
first (restating a volume as another volume is the common ask), then the group across the boundary.
`label` is null when there is only one group, so a length line and an unknown unit render exactly the
markup they always did.

`UnitSelector` is the dropdown: a controlled component that takes the stored `unit` and
`densityGPerMl`, works out the options itself, and reports a pick through `onChange`. The pick
belongs to `IngredientItem`, which keeps it as the sticky `selectedUnit` and falls back to the
recipe's unit when the pick can't convert. The option rules below are tested in
`UnitSelector.test.tsx`, and its stories show each case with a live `convertAmountForDisplay`
readout.

A group the line cannot reach is **still returned**, marked `convertible: false` and labelled
`Weight (no density)` (`NO_DENSITY_NOTE`). `UnitSelector` renders it as a disabled `<optgroup>`
with disabled `<option>`s — the group is what a screen reader announces the reason from, the options
are what a test reads it off. Two reasons it is disabled rather than dropped: a cook who came looking
for grams learns the catalog cannot answer, where silence says nothing; and the control stays the
same width as its neighbours, where a group that came and went would move the text beside it.

A closed `<select>` is sized by its widest **option**, not by its optgroup labels (measured in
headless Chrome) — so the label text is free, and the width cost of this feature is "fl oz" arriving
in every weight line's list.

## How a line gets its density

`ScaledIngredient.densityGPerMl` carries it, filled in `ScalableRecipe`'s constructor from
`ing.ingredient?.density_g_per_ml ?? null` — the hydrated catalog row the entity already holds
(`getRecipeById` loads it; see [supabase-data-layer.md](supabase-data-layer.md)). Null means
unmatched, or a catalog row with no density, or a drafted line with no row yet, and all three mean
the same thing to a reader.

**Nothing threads it as a prop.** `IngredientList` → `IngredientGroup` → `IngredientListItem` each
pass the whole `ScaledIngredient` down, so the field arrives on the object `IngredientItem` already
receives. Do not add a density prop to that chain, and do not add a `variant`-style flag to turn
cross-group conversion on or off.

## Editing an amount in a converted unit

`IngredientItem.commitEdit` converts what was typed **back** to the recipe's own unit with
`convertWithDensity` and anchors nothing when that returns null — `convert` would hand the typed
figure back unchanged, and anchoring grams as cups rescales the whole recipe by the density and the
cup constant together.

The `editBaseline` no-op guard keeps a commit of an *unedited* input a true no-op, which it must,
because `anchorIngredientAmount` re-derives the whole recipe's scale from whatever is committed. A
tablespoon of olive oil displays as 14 g against a true 13.604, so without the guard reopening and
closing that editor would move every other line by 2.9%. That guard is also what frees the display
to round for legibility rather than for round-tripping.

A sticky `selectedUnit` outlives a reword, because `IngredientGroup` keys rows by `ingredient.id` —
a line switched to grams and then reworded into "2-inch piece ginger" arrives holding a pick its new
unit cannot reach, which is the null-fallback case in branch 4 above.
