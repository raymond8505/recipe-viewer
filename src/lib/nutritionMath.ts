// Line-contribution nutrition math for the NutritionDetail screen: convert a
// parsed recipe line (quantity + unit) to grams, scale the matched catalog
// ingredient's per-100g nutrition to that mass, and aggregate.
//
// Client-safe and pure — no supabase, no env.

import {
  convert,
  convertWithDensity,
  isLengthUnit,
  isWeightUnit,
  roundDecimal,
  unitKeyForAlias,
} from "./units";
import { flattenIngredients } from "./recipeIngredients";
import { NUTRITION_FIELDS as NUTRITION_KEYS } from "./nutritionFields";
import type {
  IngredientNutrition,
  IngredientRow,
  RecipeIngredientRow,
} from "@/types/ingredient";
import type {
  RecipeIngredient,
  RecipeRow,
  SchemaNutrition,
} from "@/types/recipe";

/** The Schema.org NutritionInformation shape. A wire type: nothing stores one
 *  — see its declaration. Re-exported because the math is its only consumer. */
export type { SchemaNutrition };

/** A catalog row reduced to what the line math needs. */
export type CatalogNutritionSource = Pick<
  IngredientRow,
  "nutrition" | "density_g_per_ml"
>;

// Why a line is excluded from nutrition totals. Every line is a row (its id IS
// the row), so there is no "never normalized" state to name: a line the
// matcher has not seen yet is simply unmatched.
export type ExclusionReason =
  | "unmatched"
  | "no_quantity"
  | "no_unit"
  | "no_density"
  // The line states a size. Its own reason because no catalog field answers
  // it: a density converts a volume, but what a 2-inch piece weighs depends
  // on the shape of the food, so only a weight settles it.
  | "no_weight_for_size"
  | "no_nutrition";

// The blockers a stored 0 can override. The grams-less reasons aren't here
// because they can't arise on a zeroed line — 0 IS its grams. These two can:
// they are facts about the catalog, and a curator saying "this line counts for
// nothing" answers the recipe's total without answering them.
export type ZeroableReason = Extract<ExclusionReason, "unmatched" | "no_nutrition">;

// Where a line's grams came from. "estimated" = a stored per-line estimate
// (LLM or user-typed), "measured" = parsed quantity+unit conversion (weight
// direct, or volume × density), "annotation" = an explicit "(45g)"-style weight
// in the raw text.
export type GramsProvenance = "estimated" | "measured" | "annotation";

export type LineComputation =
  | {
      kind: "ok";
      grams: number;
      gramsSource: GramsProvenance;
      nutrition: IngredientNutrition;
      /**
       * Set only on a zeroed line that would otherwise have been excluded: the
       * blocker the 0 overrode. The line counts (as nothing), but the catalog
       * question is still open, so the UI keeps flagging it — quietly.
       */
      zeroedOver?: ZeroableReason;
    }
  | { kind: "excluded"; reason: ExclusionReason };

/**
 * What a parsed quantity + unit weighs — the nutrition math's name for a
 * conversion into grams, which `convertWithDensity` performs: a weight converts
 * on its own, a volume through the ingredient's density.
 *
 * Returns null when the line can't be converted: no quantity, no unit (count
 * lines like "2 eggs"), a volume unit without a usable density, or a unit that
 * measures neither (a dimension — "2-inch piece ginger" states a size, and what
 * that weighs depends on the food). A density of 0 or less is no density: the
 * column is unconstrained and the USDA import does not pass through the zod
 * `.positive()`, and a line weighing exactly nothing would satisfy
 * `fullyCovered` with a total nobody can trace — the 0-gram answer belongs to a
 * curator's `estimated_grams` alone (see nutrition.md).
 *
 * `quantity` for parsed ranges is the midpoint (normalization stores
 * (min+max)/2), so totals inherit that approximation.
 */
export function gramsForLine(
  quantity: number | null,
  unit: string | null,
  densityGPerMl: number | null,
): number | null {
  if (quantity == null) return null;
  return convertWithDensity(quantity, unit, "g", densityGPerMl);
}

const PAREN_RE = /\(([^)]*)\)/g;
const AMOUNT_UNIT_RE = /^\s*(\d+(?:\.\d+)?)\s*([a-z]+(?:\s[a-z]+)?)\s*$/i;

/**
 * Extract an explicit weight annotation from a recipe line's text — the
 * "(45g)" in "3 tablespoons gochujang paste (45g)" or the "15g" in
 * "3 garlic cloves (minced, 15g)". Parentheticals are split on commas and
 * semicolons so the weight is found among prep notes. Only weight-unit
 * amounts count: volume parentheticals still need a density, and bare
 * amounts outside parentheses are the parser's job. Returns grams, or null
 * when no parenthetical converts.
 */
export function explicitWeightGrams(text: string): number | null {
  for (const [, inner] of text.matchAll(PAREN_RE)) {
    for (const segment of inner.split(/[,;]/)) {
      const match = segment.match(AMOUNT_UNIT_RE);
      if (!match) continue;
      const unitKey = unitKeyForAlias(match[2]);
      if (!isWeightUnit(unitKey)) continue;
      const grams = convert(parseFloat(match[1]), unitKey, "g");
      if (grams > 0) return grams;
    }
  }
  return null;
}

/**
 * Scale per-100g nutrition to a gram amount. Only keys present on the input
 * appear on the output — key sparsity is meaningful (absent ≠ zero).
 */
export function scaleNutritionToGrams(
  per100g: IngredientNutrition,
  grams: number,
): IngredientNutrition {
  const scaled: IngredientNutrition = {};
  for (const key of NUTRITION_KEYS) {
    const value = per100g[key];
    if (value != null) scaled[key] = (value * grams) / 100;
  }
  return scaled;
}

/**
 * Inverse of scaleNutritionToGrams: take nutrition entered against a portion of
 * `portionGrams` and scale it up to the per-100g basis the catalog stores. The
 * create form lets a user type values for, say, a 30 g serving; this converts
 * them to per-100g before persisting so matching and the rest of nutritionMath
 * keep their single per-100g contract. Entering against a 100 g portion is an
 * identity transform (values already at ≤2 dp stay untouched). Results are
 * rounded to 2 dp — hand-entered nutrition carries no meaningful precision
 * beyond that, and it keeps the stored catalog value free of float noise
 * (e.g. 7 g protein in a 32 g serving → 21.88, not 21.875). Key sparsity is
 * preserved (absent ≠ zero); a non-positive `portionGrams` yields an empty
 * object rather than dividing by zero.
 */
export function scalePortionNutritionToPer100g(
  entered: IngredientNutrition,
  portionGrams: number,
): IngredientNutrition {
  const per100g: IngredientNutrition = {};
  if (portionGrams <= 0) return per100g;
  for (const key of NUTRITION_KEYS) {
    const value = entered[key];
    if (value != null) per100g[key] = roundDecimal((value * 100) / portionGrams, 2);
  }
  return per100g;
}

/** What a line weighs, and which of the three sources answered. */
export interface ResolvedLineGrams {
  grams: number | null;
  gramsSource: GramsProvenance;
}

/**
 * What one ingredient line weighs, in grams — the single resolver behind both
 * the nutrition math and the `resolved_grams` column recipe search ranks on,
 * so a line's weight cannot come to mean two different things.
 *
 * A stored `estimated_grams` of 0 takes the other branch of both catalog
 * checks. It is the curator's "this line is nothing", and that is an answer
 * about the recipe's total even when nothing is known about the food — some
 * lines ("a pinch of saffron", a garnish nobody stocks) are never going to
 * match, and without this one of them holds the WHOLE recipe off its
 * ingredient-derived nutrition via `fullyCovered`. The overridden blocker is
 * reported as `zeroedOver` rather than dropped, so the open catalog question
 * stays visible instead of being silently resolved to zero.
 *
 * Grams precedence:
 *   1. a stored per-line `estimated_grams` (LLM or user-typed) — an explicit
 *      decision, so it beats the derived value (a manual override/re-estimate
 *      wins). Ranked on `!= null`, never on truthiness: 0 g is a curator
 *      saying "don't count this line" and has to win (see nutrition.md);
 *   2. the parsed quantity+unit conversion (weight direct, volume × density);
 *   3. an explicit "(45g)"-style weight annotation in the raw text — the
 *      fallback that rescues volume lines matched to density-less ingredients
 *      (e.g. Branded USDA imports carry no portions).
 *
 * Null grams leaves `gramsSource` naming the source that declined; only
 * `computeLineNutrition`'s exclusion reasons read it in that state.
 */
export function resolveLineGrams(
  row: Pick<
    RecipeIngredientRow,
    "quantity" | "unit" | "raw_text" | "estimated_grams"
  >,
  densityGPerMl: number | null,
): ResolvedLineGrams {
  if (row.estimated_grams != null) {
    return { grams: row.estimated_grams, gramsSource: "estimated" };
  }
  const measured =
    row.quantity != null && row.unit != null
      ? gramsForLine(row.quantity, row.unit, densityGPerMl)
      : null;
  if (measured != null) return { grams: measured, gramsSource: "measured" };
  return { grams: explicitWeightGrams(row.raw_text), gramsSource: "annotation" };
}

/**
 * Full line computation: grams (via `resolveLineGrams`) + nutrition scaling,
 * or the exclusion reason. Exclusion checks are ordered most-fundamental-first
 * so the flag names the primary blocker (an unmatched line is "unmatched" even
 * if it also lacks a unit).
 */
export function computeLineNutrition(
  row: Pick<
    RecipeIngredientRow,
    "quantity" | "unit" | "ingredient_id" | "raw_text" | "estimated_grams"
  >,
  ingredient: Pick<IngredientRow, "nutrition" | "density_g_per_ml"> | null,
): LineComputation {
  // `=== 0`, never a falsy check: null is "no estimate", 0 is a decision.
  const zeroed = row.estimated_grams === 0;
  // No catalog row to take key sparsity from, so the contribution is `{}` —
  // a line that counts for nothing must not mint a nutrient key in the sum.
  const zeroLine = (zeroedOver: ZeroableReason): LineComputation => ({
    kind: "ok",
    grams: 0,
    gramsSource: "estimated",
    nutrition: {},
    zeroedOver,
  });

  if (row.ingredient_id == null || ingredient == null) {
    return zeroed ? zeroLine("unmatched") : { kind: "excluded", reason: "unmatched" };
  }
  if (ingredient.nutrition == null) {
    return zeroed
      ? zeroLine("no_nutrition")
      : { kind: "excluded", reason: "no_nutrition" };
  }

  const { grams, gramsSource } = resolveLineGrams(
    row,
    ingredient.density_g_per_ml,
  );

  if (grams == null) {
    if (row.quantity == null) return { kind: "excluded", reason: "no_quantity" };
    if (row.unit == null) return { kind: "excluded", reason: "no_unit" };
    if (isLengthUnit(row.unit)) {
      return { kind: "excluded", reason: "no_weight_for_size" };
    }
    return { kind: "excluded", reason: "no_density" };
  }

  return {
    kind: "ok",
    grams,
    gramsSource,
    nutrition: scaleNutritionToGrams(ingredient.nutrition, grams),
  };
}

/**
 * Key-wise sum. A key appears on the result iff it's present on at least one
 * line — so a recipe where no ingredient reports cholesterol shows no
 * cholesterol total rather than a misleading 0.
 */
export function sumNutrition(lines: IngredientNutrition[]): IngredientNutrition {
  const total: IngredientNutrition = {};
  for (const line of lines) {
    for (const key of NUTRITION_KEYS) {
      const value = line[key];
      if (value != null) total[key] = (total[key] ?? 0) + value;
    }
  }
  return total;
}

/** Divide a total by servings, keeping key sparsity. */
export function perPortionNutrition(
  total: IngredientNutrition,
  servings: number,
): IngredientNutrition {
  const perPortion: IngredientNutrition = {};
  for (const key of NUTRITION_KEYS) {
    const value = total[key];
    if (value != null) perPortion[key] = value / servings;
  }
  return perPortion;
}

// ─── Recipe-wide aggregation + recipe-nutrition source resolution ──────────

export interface RecipeNutritionResult {
  /** Whole-recipe total (sum of every `ok` line), snake_case per-nutrient. */
  total: IngredientNutrition;
  lineCount: number;
  excludedCount: number;
  /**
   * True only when there is at least one line and every line contributed
   * (no exclusions). The nutrition panel prefers the normalized total only in
   * this case — a partial total would silently undercount.
   */
  fullyCovered: boolean;
}

/**
 * Aggregate a recipe's ingredient nutrition: every line is computed against
 * the catalog ingredient it carries (`ingredient` — absent or null both mean
 * "no catalog data", so a list-page row never computes by accident) and the
 * `ok` lines are summed into a whole-recipe total.
 */
export function computeRecipeNutrition(
  ingredients: readonly RecipeIngredient[],
): RecipeNutritionResult {
  const computations = ingredients.map((line) =>
    computeLineNutrition(line, line.ingredient ?? null),
  );

  const total = sumNutrition(
    computations
      .filter((c): c is Extract<LineComputation, { kind: "ok" }> => c.kind === "ok")
      .map((c) => c.nutrition),
  );
  const excludedCount = computations.filter((c) => c.kind === "excluded").length;

  return {
    total,
    lineCount: computations.length,
    excludedCount,
    fullyCovered: computations.length > 0 && excludedCount === 0,
  };
}

/**
 * A recipe's ingredient-derived nutrition, or null when it has no ingredients.
 * The single entry point for the recipe page, cooking mode and MCP get_recipe:
 * all three hand the result to `ScalableRecipe`, whose `nutrition()` decides
 * whether `fullyCovered` lets it beat the recipe's own fields. Pure — the
 * catalog data is already on the hydrated row.
 */
export function recipeNormalizedNutrition(
  recipe: Pick<RecipeRow, "ingredients">,
): RecipeNutritionResult | null {
  const lines = flattenIngredients(recipe.ingredients);
  if (lines.length === 0) return null;
  return computeRecipeNutrition(lines);
}

/**
 * A nutrition quantity split into numeric value and unit ("kcal", "g", "mg";
 * "" when the source carried no unit). The internal nutrition currency —
 * Schema.org "value unit" strings exist only at the wire boundaries
 * (schema.nutrition, JSON-LD, MCP output).
 */
export interface NutrientValue {
  value: number;
  unit: string;
}

/** The nutrient fields of SchemaNutrition (everything but @type). */
export const NUTRIENT_FIELDS = [
  "calories",
  "proteinContent",
  "carbohydrateContent",
  "fatContent",
  "fiberContent",
  "sodiumContent",
  "sugarContent",
  "saturatedFatContent",
  "unsaturatedFatContent",
  "cholesterolContent",
] as const satisfies readonly (keyof SchemaNutrition)[];

export type NutrientField = (typeof NUTRIENT_FIELDS)[number];

/** Object-valued nutrition keyed by Schema.org field name. */
export type NutrientValues = Partial<Record<NutrientField, NutrientValue>>;

/**
 * Parse a Schema.org "value unit" nutrition string ("350 kcal", "20g", "250").
 * The single string→NutrientValue site in the codebase. Returns null when the
 * string has no leading number.
 */
export function parseNutrientValue(raw: string): NutrientValue | null {
  const match = raw.match(/^([\d.]+)\s*(.*)$/);
  if (!match) return null;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  return { value, unit: match[2].trim() };
}

/**
 * Render a NutrientValue in the Schema.org wire format — the single
 * `${value} ${unit}` site in the codebase. One decimal place when fractional,
 * integer otherwise ("480 kcal", "12.5 g"); a unit-less value prints bare.
 */
export function formatNutrientString(nv: NutrientValue): string {
  const rounded = Math.round(nv.value * 10) / 10;
  const formatted = rounded % 1 === 0 ? rounded.toString() : rounded.toFixed(1);
  return nv.unit ? `${formatted} ${nv.unit}` : formatted;
}

/**
 * Parse boundary: schema.nutrition wire strings → object values. Fields
 * without a leading number are omitted. Nutrients only — a serving descriptor
 * is not one, and is derived from the servings columns at the wire instead.
 */
export function schemaNutritionToValues(n: SchemaNutrition): NutrientValues {
  const result: NutrientValues = {};
  for (const field of NUTRIENT_FIELDS) {
    const raw = n[field];
    if (raw == null) continue;
    const parsed = parseNutrientValue(raw);
    if (parsed) result[field] = parsed;
  }
  return result;
}

/**
 * Stringify boundary: object values → schema.nutrition wire strings, for
 * JSON-LD and MCP serialization. Rounding (1dp) happens here, so internal
 * values stay full-precision until the edge.
 */
export function nutrientValuesToSchema(values: NutrientValues): SchemaNutrition {
  const result: SchemaNutrition = {};
  for (const field of NUTRIENT_FIELDS) {
    const nv = values[field];
    if (nv) result[field] = formatNutrientString(nv);
  }
  return result;
}

// snake_case IngredientNutrition key → Schema.org NutritionInformation field +
// unit. calcium/iron/potassium have no Schema.org slot, so they're omitted.
const SCHEMA_NUTRITION_MAP: ReadonlyArray<{
  key: keyof IngredientNutrition;
  field: NutrientField;
  unit: string;
}> = [
  { key: "calories_kcal", field: "calories", unit: "kcal" },
  { key: "protein_g", field: "proteinContent", unit: "g" },
  { key: "fat_g", field: "fatContent", unit: "g" },
  { key: "saturated_fat_g", field: "saturatedFatContent", unit: "g" },
  { key: "carbs_g", field: "carbohydrateContent", unit: "g" },
  { key: "fiber_g", field: "fiberContent", unit: "g" },
  { key: "sugars_g", field: "sugarContent", unit: "g" },
  { key: "sodium_mg", field: "sodiumContent", unit: "mg" },
  { key: "cholesterol_mg", field: "cholesterolContent", unit: "mg" },
];

/**
 * Convert a whole-recipe normalized total to per-serving object values
 * (camelCase Schema.org field names, full precision — rounding is deferred to
 * the display/serialization boundary). Key sparsity is preserved — a nutrient
 * no ingredient reports simply doesn't appear. A non-positive `servings`
 * yields an empty object rather than dividing by zero.
 */
export function normalizedTotalToPerServing(
  total: IngredientNutrition,
  servings: number,
): NutrientValues {
  const result: NutrientValues = {};
  if (servings <= 0) return result;
  for (const { key, field, unit } of SCHEMA_NUTRITION_MAP) {
    const value = total[key];
    if (value != null) result[field] = { value: value / servings, unit };
  }
  return result;
}

