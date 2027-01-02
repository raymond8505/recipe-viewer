import type {
  RecipeDocument,
  RecipeIngredientGroup,
  SchemaRecipe,
} from "@/types/recipe";
import type { IngredientNutrition } from "@/types/ingredient";
import {
  convertAmountForDisplay,
  formatMeasureAmount,
  formatParsedAmount,
  getUnitDisplay,
  otherSystem,
  parseIngredient,
  readAmountInSystem,
  readAsMeasure,
  type ParsedAmount,
  type ParsedIngredient,
} from "./units";
import { DEFAULT_BASE_SERVINGS, singularServingUnit } from "./format";
import {
  NUTRIENT_FIELDS,
  normalizedTotalToPerServing,
  type NutrientValues,
} from "./nutritionMath";

/**
 * Normalized ingredient nutrition for a recipe, supplied to the ScalableRecipe
 * constructor (its only consumer). `total` is the whole-recipe sum;
 * `fullyCovered` gates whether `nutrition()` will serve it at all — the
 * ingredient catalog is the only source, so an incompletely covered list means
 * no nutrition rather than a fallback.
 */
export interface NormalizedNutrition {
  total: IngredientNutrition;
  fullyCovered: boolean;
}

export interface ScalableRecipeState {
  /** Multiplier on every ingredient amount. 1 = base. */
  ingredientScale: number;
  /**
   * When set, nutrition is shown per this many portions instead of per scaled serving.
   * null = nutrition shows as "per serving" at the current scale.
   */
  nutritionPortions: number | null;
  /**
   * Per-ingredient overrides for range sources that have been directly edited.
   * Key = ingredient index. Value = the original midpoint, used as the new
   * single-value base. Editing a range collapses it to single; subsequent
   * portion changes or other anchors still scale this base normally.
   * Invariant: a key exists iff the source ingredient is a range AND it has
   * been anchored by the user.
   */
  rangeAnchors: Record<number, number>;
}

export interface ScaledIngredient {
  /** Position in reading order (group by group, line by line). */
  index: number;
  /** The `RecipeIngredient.id` — the line's identity across scaling, editing and reordering. */
  id: string;
  /** The name of the group the line sits in; undefined in the nameless group. */
  group?: string;
  /** The line's text as the recipe says it. */
  original: string;
  /** Pre-scale parse, or null for unparseable strings like "salt to taste". */
  parsed: ParsedIngredient | null;
  /** Post-scale amount, or null when parsed is null. */
  scaledAmount: ParsedAmount | null;
  unit: string | null;
  /** Pass-through from parsed.rest; falls back to the raw string when unparseable. */
  rest: string;
  /**
   * The matched catalog row's density, which is the one input that lets this
   * line be restated across the volume/weight boundary — `unitOptions` and
   * `convertAmountForDisplay` both take it. Null when the line is unmatched,
   * when the catalog row has no density, or on a drafted line with no row yet
   * (a re-scrape under review), and each of those means the same thing to a
   * reader: offer this line's own group and nothing across the boundary.
   */
  densityGPerMl: number | null;
}

/** One ingredient group's scaled lines; `heading` is null for the nameless group. */
export interface ScaledIngredientGroup {
  heading: string | null;
  items: ScaledIngredient[];
}

export type IngredientRef = number | { index: number };

/**
 * Object-valued resolved nutrition: every nutrient is a `NutrientValue`
 * (numbers internally, full precision). Nutrients ONLY — the serving descriptor
 * is `servingSizeLabel`, derived from the servings columns, and carrying free
 * text here instead would put a non-nutrient on a numeric type. Stringified
 * only at the boundaries via
 * `nutrientValuesToSchema` / `formatNutrientDisplay`.
 */
export type ScaledNutrition = NutrientValues;

// ─── Private helpers (used by ScalableRecipe below) ───────────────────────

function scaleParsedAmount(a: ParsedAmount, scale: number): ParsedAmount {
  return a.kind === "single"
    ? { kind: "single", value: a.value * scale }
    : { kind: "range", min: a.min * scale, max: a.max * scale };
}

function midpoint(a: ParsedAmount): number {
  return a.kind === "single" ? a.value : (a.min + a.max) / 2;
}

function refIndex(ref: IngredientRef): number {
  return typeof ref === "number" ? ref : ref.index;
}

interface InternalEntry {
  index: number;
  id: string;
  group?: string;
  text: string;
  parsed: ParsedIngredient | null;
  densityGPerMl: number | null;
}

/**
 * Immutable wrapper around a recipe's schema and ingredient groups, owning
 * three scaling dimensions:
 *   - ingredientScale: multiplier applied to every ingredient amount
 *   - nutritionPortions: divisor for nutrition; null = per scaled serving
 *
 * Anchor operations resolve to changes in these fields; they do not introduce
 * new state. Every mutation method returns a new instance; the schema and the
 * groups are never modified.
 */
export class ScalableRecipe {
  /**
   * The whole document, not a schema plus loose extras. Every field promoted to
   * a column travels on it, so a future promotion needs no new constructor
   * argument — and cannot be forgotten at one of the six call sites.
   */
  readonly document: RecipeDocument;
  readonly state: ScalableRecipeState;
  /**
   * The serving count the recipe is scaled against: `servings_amount`, or
   * `DEFAULT_BASE_SERVINGS` when the recipe states none — so every recipe can
   * scale by servings, and an uncounted recipe's nutrition is per whole recipe.
   * `baseServingsIsDefault` says which.
   */
  readonly baseServings: number;
  /**
   * Normalized ingredient nutrition, or null when the recipe isn't normalized.
   * Internal input to `ingredientsNutrition()`/`nutrition()` — consumers read
   * those instead of this.
   */
  readonly normalized: NormalizedNutrition | null;
  private readonly _entries: ReadonlyArray<InternalEntry>;

  constructor(
    document: RecipeDocument,
    state?: Partial<ScalableRecipeState>,
    normalized?: NormalizedNutrition | null,
  ) {
    this.document = document;
    const ingredients = document.ingredients;
    this.baseServings = document.servings_amount ?? DEFAULT_BASE_SERVINGS;
    this.normalized = normalized ?? null;
    this.state = Object.freeze({
      ingredientScale: state?.ingredientScale ?? 1,
      nutritionPortions: state?.nutritionPortions ?? null,
      rangeAnchors: state?.rangeAnchors ?? {},
    });
    const entries: InternalEntry[] = [];
    for (const group of ingredients) {
      for (const ing of group.ingredients) {
        entries.push({
          index: entries.length,
          id: ing.id,
          group: group.name,
          text: ing.raw_text,
          parsed: parseIngredient(ing.raw_text),
          // A number, so the catalog row itself stays out of this module and
          // out of every component the line reaches.
          densityGPerMl: ing.ingredient?.density_g_per_ml ?? null,
        });
      }
    }
    this._entries = Object.freeze(entries);
  }

  get schema(): SchemaRecipe {
    return this.document.schema;
  }

  get ingredientGroups(): readonly RecipeIngredientGroup[] {
    return this.document.ingredients;
  }

  /** What the recipe counts servings in, as stored — null when unnamed. */
  get servingsUnit(): string | null {
    return this.document.servings_unit;
  }

  /** True when the recipe states no serving count and `baseServings` is the default. */
  get baseServingsIsDefault(): boolean {
    return this.document.servings_amount == null;
  }

  private with(state: ScalableRecipeState): ScalableRecipe {
    return new ScalableRecipe(this.document, state, this.normalized);
  }

  scalePortionsTo(targetServings: number): ScalableRecipe {
    // The column has no CHECK, so a stored 0 is reachable and would divide by it.
    if (this.baseServings <= 0) return this;
    if (!Number.isFinite(targetServings)) return this;
    const clamped = Math.max(1, targetServings);
    const newScale = clamped / this.baseServings;
    if (newScale === this.state.ingredientScale) return this;
    return this.with({ ...this.state, ingredientScale: newScale });
  }

  /**
   * Scale every amount to `factor` times the recipe as written — relative to
   * the base, not to the current scale, so applying it twice is applying it
   * once. Portions and range anchors are kept.
   */
  scaleBy(factor: number): ScalableRecipe {
    if (!Number.isFinite(factor) || factor <= 0) return this;
    if (factor === this.state.ingredientScale) return this;
    return this.with({ ...this.state, ingredientScale: factor });
  }

  splitPortions(portions: number): ScalableRecipe {
    if (!Number.isFinite(portions)) return this;
    const clamped = Math.max(1, Math.round(portions));
    if (clamped === this.state.nutritionPortions) return this;
    return this.with({ ...this.state, nutritionPortions: clamped });
  }

  anchorIngredientAmount(ref: IngredientRef, amount: number): ScalableRecipe {
    if (!Number.isFinite(amount) || amount <= 0) return this;
    const idx = refIndex(ref);
    const entry = this._entries[idx];
    if (!entry || !entry.parsed) return this;
    const sourceAmount = entry.parsed.amount;
    const base = midpoint(sourceAmount);
    if (base <= 0) return this;
    const newScale = amount / base;
    const wasRange = sourceAmount.kind === "range";
    const alreadyAnchored = this.state.rangeAnchors[idx] != null;
    if (
      newScale === this.state.ingredientScale &&
      (!wasRange || alreadyAnchored)
    ) {
      return this;
    }
    const rangeAnchors = wasRange
      ? { ...this.state.rangeAnchors, [idx]: base }
      : this.state.rangeAnchors;
    return this.with({ ...this.state, ingredientScale: newScale, rangeAnchors });
  }

  reset(): ScalableRecipe {
    if (
      this.state.ingredientScale === 1 &&
      this.state.nutritionPortions == null &&
      Object.keys(this.state.rangeAnchors).length === 0
    ) {
      return this;
    }
    return new ScalableRecipe(this.document, undefined, this.normalized);
  }

  get ingredients(): ScaledIngredient[] {
    const scale = this.state.ingredientScale;
    const anchors = this.state.rangeAnchors;
    return this._entries.map((entry) => {
      const overrideBase = anchors[entry.index];
      const baseAmount: ParsedAmount | null =
        entry.parsed == null
          ? null
          : overrideBase != null && entry.parsed.amount.kind === "range"
            ? { kind: "single", value: overrideBase }
            : entry.parsed.amount;
      return {
        index: entry.index,
        id: entry.id,
        group: entry.group,
        original: entry.text,
        parsed: entry.parsed,
        scaledAmount: baseAmount ? scaleParsedAmount(baseAmount, scale) : null,
        unit: entry.parsed?.unit ?? null,
        rest: entry.parsed?.rest ?? entry.text,
        densityGPerMl: entry.densityGPerMl,
      };
    });
  }

  /**
   * The scaled lines in their groups, as the recipe stores them: one entry per
   * group in order, `heading` null for the nameless group. A recipe with no
   * ingredients yields no groups.
   */
  get groupedIngredients(): ScaledIngredientGroup[] {
    const items = this.ingredients;
    let offset = 0;
    return this.ingredientGroups.map((group) => {
      const slice = items.slice(offset, offset + group.ingredients.length);
      offset += group.ingredients.length;
      return { heading: group.name ?? null, items: slice };
    });
  }

  get currentServings(): number {
    return Math.max(1, Math.round(this.baseServings * this.state.ingredientScale));
  }

  /** The portion count that the nutrition panel is currently displaying. */
  get displayPortions(): number {
    return this.state.nutritionPortions ?? this.currentServings;
  }

  get nutritionLabel(): "per serving" | "per portion" {
    if (this.state.nutritionPortions == null) return "per serving";
    if (this.state.nutritionPortions === this.currentServings) return "per serving";
    return "per portion";
  }

  /**
   * The factor applied to each nutrition value at the current scale/split.
   * = currentServings / displayPortions (i.e. total food / portion count).
   */
  get nutritionMultiplier(): number {
    const dp = this.displayPortions;
    if (dp <= 0) return 1;
    return this.currentServings / dp;
  }

  /**
   * Raw weight/volume of one displayed portion, from the whole-recipe weight
   * columns. Scales with `ingredientScale` and divides by `displayPortions`, so
   * at rest it equals total_weight_amount / baseServings (e.g. 454 g / 4 =
   * 113.5). null when the recipe carries no weight or the numbers can't support
   * the division.
   */
  get servingWeight(): { value: number; unitText: string } | null {
    const amount = this.document.total_weight_amount;
    if (amount == null || amount <= 0) return null;
    if (this.baseServings <= 0) return null;
    const dp = this.displayPortions;
    if (dp <= 0) return null;
    return {
      value: (amount * this.state.ingredientScale) / dp,
      unitText: this.document.total_weight_unit ?? "",
    };
  }

  /**
   * The nutrition panel's unit label. With a yield valueReference present it
   * reads e.g. "per 114 g serving" (weight rounded to a whole unit); otherwise
   * it falls back to the plain "per serving" / "per portion" from
   * `nutritionLabel`. The noun follows the split state.
   */
  get nutritionUnitLabel(): string {
    const w = this.servingWeight;
    if (!w) return this.nutritionLabel;
    const noun = this.nutritionLabel === "per portion" ? "portion" : "serving";
    return ["per", String(Math.round(w.value)), w.unitText, noun]
      .filter(Boolean)
      .join(" ");
  }

  /**
   * What one serving IS, for the wire: "1 serving", "1 kebab", "1 portion".
   * Schema.org's `nutrition.servingSize` is DERIVED here rather than stored,
   * because the servings columns already say the same thing — one stored copy
   * beside them is a second spelling free to disagree. The noun follows
   * `nutritionLabel`'s split rule so the published value and the panel's own
   * label always match.
   *
   * Nothing in the UI renders this — it exists for JSON-LD and MCP `get_recipe`,
   * which publish nutrition numbers that need a denominator.
   */
  get servingSizeLabel(): string {
    const noun =
      this.nutritionLabel === "per portion"
        ? "portion"
        : singularServingUnit(this.servingsUnit);
    return `1 ${noun}`;
  }

  /**
   * Apply `nutritionMultiplier` to a per-serving nutrition base. Returns null
   * when the base is absent or carries no nutrient value.
   */
  private scaleNutrition(base: ScaledNutrition | undefined): ScaledNutrition | null {
    if (!base || !NUTRIENT_FIELDS.some((k) => !!base[k])) return null;
    const mult = this.nutritionMultiplier;
    const result: ScaledNutrition = {};
    for (const k of NUTRIENT_FIELDS) {
      const v = base[k];
      if (v == null) continue;
      result[k] = mult === 1 ? v : { value: v.value * mult, unit: v.unit };
    }
    return result;
  }

  /**
   * The nutrition computed from the normalized ingredient list (per serving,
   * at the current scale/split), or null when the recipe isn't normalized or
   * its stored serving count is not positive. Deliberately NOT gated on `fullyCovered` —
   * this is the explicit ingredients view; `nutrition()` applies the trust gate.
   */
  ingredientsNutrition(): ScaledNutrition | null {
    if (!this.normalized) return null;
    if (this.baseServings <= 0) return null;
    return this.scaleNutrition(
      normalizedTotalToPerServing(this.normalized.total, this.baseServings),
    );
  }

  /**
   * The single nutrition view to display/serialize, or null when the recipe
   * has none. The ingredient catalog is the only source: the values are served
   * when every line is covered (an uncounted recipe is one serving), and otherwise
   * nothing is — `schema.nutrition` is stored but deliberately never read back
   * as nutrition, so a half-normalized recipe reports no data rather than a
   * number nobody can trace to an ingredient. Nothing rides along from the
   * schema any more: the serving descriptor is `servingSizeLabel`.
   */
  nutrition(): ScaledNutrition | null {
    if (!this.normalized?.fullyCovered) return null;
    return this.ingredientsNutrition();
  }

  get hasNutrition(): boolean {
    return this.nutrition() != null;
  }
}

function amountsEqual(a: ParsedAmount, b: ParsedAmount): boolean {
  if (a.kind === "single" && b.kind === "single") return a.value === b.value;
  if (a.kind === "range" && b.kind === "range")
    return a.min === b.min && a.max === b.max;
  return false;
}

/**
 * Render a `ScaledIngredient` back to source-shaped text ("2 cups flour" at 2×
 * → "4 cups flour"). Used by the shopping-list copy so the clipboard reflects
 * the amounts on screen rather than the base recipe.
 *
 * Two cases return `original` untouched: unparseable lines ("salt to taste"),
 * and lines still sitting at their base amount. The latter guard matters —
 * rebuilding is *not* an identity even at 1×, because `formatParsedAmount`
 * renders ½ as "0.5". Comparing amounts rather than reading `ingredientScale`
 * also covers an anchored range, which collapses `range` → `single` and so
 * compares unequal even when the scale happens to land back on 1.
 *
 * The unit is the recipe's own wording; it deliberately does not reproduce
 * the on-screen reading (`readScaledIngredient`, 8 tsp → "2.67 tbsp") or a
 * line's dropdown pick, which lives in IngredientItem's local state.
 */
export function formatScaledIngredient(ing: ScaledIngredient): string {
  const { parsed, scaledAmount, rest, original } = ing;
  if (!parsed || !scaledAmount) return original;
  if (amountsEqual(parsed.amount, scaledAmount)) return original;
  const parts = [formatParsedAmount(scaledAmount)];
  if (parsed.unitText) parts.push(parsed.unitText);
  if (rest) parts.push(rest);
  return parts.join(" ");
}

/**
 * A scaled line as a reader sees it: the headline amount in the unit it reads
 * best in, and the second figure beside it. One reading feeds the recipe line
 * on screen (IngredientItem) and the MCP `scale_recipe` answer, so an agent
 * quotes exactly the figure a cook is looking at.
 */
export interface IngredientReading {
  /** The headline amount, unrounded — `amountText` is its rendering. */
  amount: ParsedAmount;
  /** The unit the headline is in; null for a unitless line ("3 eggs"). */
  unit: string | null;
  amountText: string;
  /**
   * The figure the headline is not: the recipe's own when the headline moved
   * unit, else the same amount in the other measuring system — `approximate`
   * marks that second case, which is a conversion rather than a figure.
   */
  hint: { text: string; approximate: boolean } | null;
}

/**
 * Read a scaled line the way the recipe shows it, or null for a line with no
 * amount to read ("salt to taste").
 *
 * @param selectedUnit A unit picked from the line's dropdown, or null to let
 *   the amount read in the unit that suits it. A pick that cannot convert
 *   falls back to the recipe's own unit.
 */
export function readScaledIngredient(
  ing: ScaledIngredient,
  selectedUnit: string | null = null,
): IngredientReading | null {
  const { parsed, scaledAmount, unit, densityGPerMl } = ing;
  if (!parsed || !scaledAmount) return null;

  // The unit the amount reads best in, which is rarely the unit it is stored in:
  // readAsMeasure picks it and carries the measuring size the amount reads as.
  // A range keeps its source unit, because its midpoint can straddle a unit
  // boundary (1.5 tsp ≈ 7.4 ml) and "0.3-0.7 tbsp" reads worse than the
  // "1-2 tsp" it came from. A pick from the dropdown overrides the choice and is
  // sticky, so anyone can ask for a unit the amount reads badly in.
  const reading =
    selectedUnit === null && scaledAmount.kind === "single"
      ? readAsMeasure(scaledAmount.value, unit)
      : null;
  const pickedUnit = selectedUnit ?? reading?.unit ?? unit;

  // Converted from the unrounded scaled value: rounding before the conversion
  // would feed it the ¼ → 0.3 precision loss, and every reading downstream
  // inherits it. Rounding is the last thing that happens to an amount.
  //
  // Null means the pick cannot convert, which a dropdown restricted to
  // convertible units does not offer — but `selectedUnit` is sticky and
  // IngredientGroup keys rows by id, so a line switched to grams and then
  // reworded into "2-inch piece ginger" arrives here holding a pick its new unit
  // cannot reach. The recipe's own unit always can.
  const converted: ParsedAmount | null = reading
    ? { kind: "single", value: reading.value }
    : convertAmountForDisplay(scaledAmount, unit, pickedUnit, densityGPerMl);
  const displayUnit = converted ? pickedUnit : unit;
  const displayAmount: ParsedAmount = converted ?? scaledAmount;
  // The second figure on the line is whichever one the headline is not:
  //
  //   - headline in a unit the recipe does not use — the recipe's own figure,
  //     exactly as stored. A reading may sit a seventh away, so it is a measure
  //     of its own rather than what the recipe says, and what it says stays on
  //     the line.
  //   - headline in the recipe's own unit — the same amount in the other
  //     measuring system, because otherwise nothing on the line answers "what do
  //     I reach for". It is a conversion of the figure beside it rather than the
  //     figure itself, which is what the approximate sign marks.
  const storedFigure =
    unit && displayUnit !== unit
      ? `${formatMeasureAmount(scaledAmount)} ${getUnitDisplay(unit)}`
      : null;
  const crossSystem =
    unit && displayUnit === unit
      ? readAmountInSystem(scaledAmount, unit, otherSystem(unit))
      : null;
  const hint = storedFigure
    ? { text: storedFigure, approximate: false }
    : crossSystem
      ? {
          text: `${formatMeasureAmount(crossSystem.amount)} ${getUnitDisplay(crossSystem.unit)}`,
          approximate: true,
        }
      : null;

  return {
    amount: displayAmount,
    unit: displayUnit,
    amountText: formatMeasureAmount(displayAmount),
    hint,
  };
}

/**
 * A reading as one line of text, the way the recipe line reads aloud:
 * "⅓ cup sugar (5⅓ tbsp)", "2 cup flour (≈ 480 ml)". An unparseable line is
 * its own text. The `≈` is the glyph IngredientItem shows a sighted reader.
 */
export function ingredientReadingText(ing: ScaledIngredient, selectedUnit: string | null = null): string {
  const reading = readScaledIngredient(ing, selectedUnit);
  if (!reading) return ing.original;
  const parts = [reading.amountText];
  if (reading.unit) parts.push(getUnitDisplay(reading.unit));
  if (reading.hint) {
    parts.push(`(${reading.hint.approximate ? "≈ " : ""}${reading.hint.text})`);
  }
  if (ing.rest) parts.push(ing.rest);
  return parts.join(" ");
}

export type { ParsedAmount, ParsedIngredient };
