import { describe, expect, it } from "vitest";
import {
  resolveLineGrams,
  computeLineNutrition,
  computeRecipeNutrition,
  explicitWeightGrams,
  gramsForLine,
  formatNutrientString,
  normalizedTotalToPerServing,
  nutrientValuesToSchema,
  parseNutrientValue,
  perPortionNutrition,
  schemaNutritionToValues,
  scaleNutritionToGrams,
  scalePortionNutritionToPer100g,
  recipeNormalizedNutrition,
  sumNutrition,
} from "@/lib/nutritionMath";
import { makeIngredientLines } from "@/fixtures";
import type { IngredientRow } from "@/types/ingredient";
import type { RecipeIngredient } from "@/types/recipe";

// Minimal ingredient builder for the recipe-wide aggregation tests: a matched
// 100 g line carrying its catalog row, unless overridden.
function makeLine(
  n: number,
  overrides: Partial<RecipeIngredient> = {},
): RecipeIngredient {
  return {
    id: `ri-${n}`,
    ingredient_id: `ing-${n}`,
    raw_text: overrides.raw_text ?? `${n} g thing`,
    quantity: 100,
    unit: "g",
    name_text: "thing",
    note: null,
    match_status: "matched",
    confidence: 1,
    estimated_grams: null,
    grams_source: null,
    ...overrides,
  };
}

function catalog(nutrition: IngredientRow["nutrition"]): IngredientRow {
  return {
    id: "ing-x",
    name: "thing",
    aliases: [],
    fdc_id: null,
    fdc_data_type: null,
    nutrition,
    density_g_per_ml: null,
    food_portions: null,
    source: "manual",
    created_at: "",
    updated_at: "",
  };
}

describe("gramsForLine", () => {
  it("converts weight units directly to grams", () => {
    expect(gramsForLine(2, "oz", null)).toBeCloseTo(56.699, 3);
    expect(gramsForLine(1, "kg", null)).toBe(1000);
    expect(gramsForLine(150, "g", null)).toBe(150);
  });

  // `convert` returns its input unchanged across unit groups, so a dimension
  // reaching the g conversion would weigh its own number in grams: 2 inches
  // of ginger as 2 g. What a size weighs depends on the food, so the line
  // weighs nothing until a gram weight is estimated or typed.
  it("refuses to weigh a dimension", () => {
    expect(gramsForLine(2, "inch", null)).toBeNull();
    expect(gramsForLine(2, "inch", 0.95)).toBeNull();
    expect(gramsForLine(3, "cm", null)).toBeNull();
    expect(gramsForLine(4, "mm", null)).toBeNull();
  });

  it("converts volume units through density", () => {
    // 1 tsp = 4.92892 ml; olive oil ~0.92 g/ml
    expect(gramsForLine(1, "tsp", 0.92)).toBeCloseTo(4.5346, 3);
    expect(gramsForLine(1, "cup", 1)).toBeCloseTo(236.588, 3);
  });

  it("returns null for a volume unit without density", () => {
    expect(gramsForLine(1, "tbsp", null)).toBeNull();
  });

  // A density of 0 or less is NO density, not a food that weighs nothing. The
  // column is an unconstrained numeric and the USDA import writes
  // `deriveDensity`'s median without passing through the zod `.positive()`, so
  // this is reachable — and a line weighing exactly 0 g would read as
  // `measured`, satisfy `fullyCovered`, and put a total nobody can trace in
  // front of a reader. The 0-gram answer belongs to a curator's
  // `estimated_grams` alone (see nutrition.md).
  it("treats a non-positive density as no density", () => {
    expect(gramsForLine(1, "cup", 0)).toBeNull();
    expect(gramsForLine(1, "cup", -1)).toBeNull();
  });

  it("returns null for unitless (count) lines", () => {
    expect(gramsForLine(2, null, 1)).toBeNull();
  });

  it("returns null without a quantity", () => {
    expect(gramsForLine(null, "g", 1)).toBeNull();
  });
});

describe("scaleNutritionToGrams", () => {
  it("scales per-100g values by grams/100", () => {
    expect(
      scaleNutritionToGrams({ calories_kcal: 375, protein_g: 18 }, 50),
    ).toEqual({ calories_kcal: 187.5, protein_g: 9 });
  });

  it("keeps key sparsity — absent keys stay absent", () => {
    const scaled = scaleNutritionToGrams({ sodium_mg: 40 }, 200);
    expect(scaled).toEqual({ sodium_mg: 80 });
    expect("calories_kcal" in scaled).toBe(false);
  });
});

describe("scalePortionNutritionToPer100g", () => {
  it("scales values entered against a portion up to per-100g", () => {
    // 120 kcal in a 30 g serving → 400 kcal / 100 g
    expect(
      scalePortionNutritionToPer100g({ calories_kcal: 120, protein_g: 6 }, 30),
    ).toEqual({ calories_kcal: 400, protein_g: 20 });
  });

  it("is an identity transform for a 100 g portion", () => {
    const entered = { calories_kcal: 375, sodium_mg: 40 };
    expect(scalePortionNutritionToPer100g(entered, 100)).toEqual(entered);
  });

  it("rounds scaled values to 2 dp", () => {
    // 7 g protein in a 32 g serving → 21.875 → 21.88
    expect(scalePortionNutritionToPer100g({ protein_g: 7 }, 32)).toEqual({
      protein_g: 21.88,
    });
  });

  it("round-trips with scaleNutritionToGrams", () => {
    const per100g = scalePortionNutritionToPer100g({ calories_kcal: 60 }, 240);
    expect(scaleNutritionToGrams(per100g, 240).calories_kcal).toBeCloseTo(60, 6);
  });

  it("keeps key sparsity — absent keys stay absent", () => {
    const scaled = scalePortionNutritionToPer100g({ fiber_g: 2 }, 50);
    expect(scaled).toEqual({ fiber_g: 4 });
    expect("calories_kcal" in scaled).toBe(false);
  });

  it("returns an empty object for a non-positive portion (no divide-by-zero)", () => {
    expect(scalePortionNutritionToPer100g({ calories_kcal: 10 }, 0)).toEqual({});
    expect(scalePortionNutritionToPer100g({ calories_kcal: 10 }, -5)).toEqual({});
  });
});

describe("explicitWeightGrams", () => {
  it("extracts parenthesized weight annotations in grams", () => {
    expect(explicitWeightGrams("3 tablespoons gochujang paste (45g)")).toBe(45);
    expect(explicitWeightGrams("1 stick butter (4 oz)")).toBeCloseTo(113.398, 3);
    expect(explicitWeightGrams("(1.5 kg) whole chicken")).toBe(1500);
    expect(explicitWeightGrams("flour (45 grams)")).toBe(45);
  });

  it("skips non-weight parentheticals and finds the weight among several", () => {
    expect(
      explicitWeightGrams("2 tbsp gochujang (depending on preference) (30 g)"),
    ).toBe(30);
  });

  it("finds the weight among prep notes inside one parenthetical", () => {
    expect(explicitWeightGrams("3 garlic cloves (minced, 15g)")).toBe(15);
    expect(explicitWeightGrams("1 onion (peeled; diced; 150 g)")).toBe(150);
  });

  it("ignores volume parentheticals — they still need a density", () => {
    expect(explicitWeightGrams("gochujang (45 ml)")).toBeNull();
  });

  it("returns null without a parenthesized weight", () => {
    expect(explicitWeightGrams("100g gochujang paste")).toBeNull();
    expect(explicitWeightGrams("2 eggs")).toBeNull();
  });
});

describe("computeLineNutrition", () => {
  const catalogButter = {
    nutrition: { calories_kcal: 717, fat_g: 81 },
    density_g_per_ml: 0.911,
  };

  it("computes grams and scaled nutrition for a weight line", () => {
    const result = computeLineNutrition(
      { quantity: 100, unit: "g", ingredient_id: "ing-1", raw_text: "100 g butter" },
      catalogButter,
    );
    expect(result).toEqual({
      kind: "ok",
      grams: 100,
      gramsSource: "measured",
      nutrition: { calories_kcal: 717, fat_g: 81 },
    });
  });

  it("computes a volume line through density", () => {
    const result = computeLineNutrition(
      { quantity: 1, unit: "tbsp", ingredient_id: "ing-1", raw_text: "1 tbsp butter" },
      catalogButter,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("unreachable");
    // 14.7868 ml * 0.911 g/ml = 13.4708 g
    expect(result.grams).toBeCloseTo(13.4708, 3);
    expect(result.nutrition.calories_kcal).toBeCloseTo(96.586, 2);
  });

  it("falls back to a weight annotation when a volume line has no density", () => {
    const result = computeLineNutrition(
      {
        quantity: 3,
        unit: "tbsp",
        ingredient_id: "ing-1",
        raw_text: "3 tablespoons gochujang paste (45g)",
      },
      { nutrition: { calories_kcal: 211 }, density_g_per_ml: null },
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("unreachable");
    expect(result.grams).toBe(45);
    expect(result.nutrition.calories_kcal).toBeCloseTo(94.95, 2);
  });

  it("rescues count and quantity-less lines that carry a weight annotation", () => {
    expect(
      computeLineNutrition(
        { quantity: 2, unit: null, ingredient_id: "ing-1", raw_text: "2 eggs (100g)" },
        catalogButter,
      ),
    ).toMatchObject({ kind: "ok", grams: 100 });
    // The weight can sit among prep notes in the same parenthetical.
    expect(
      computeLineNutrition(
        {
          quantity: 3,
          unit: null,
          ingredient_id: "ing-1",
          raw_text: "3 garlic cloves (minced, 15g)",
        },
        catalogButter,
      ),
    ).toMatchObject({ kind: "ok", grams: 15 });
    expect(
      computeLineNutrition(
        {
          quantity: null,
          unit: null,
          ingredient_id: "ing-1",
          raw_text: "butter to taste (10 g)",
        },
        catalogButter,
      ),
    ).toMatchObject({ kind: "ok", grams: 10 });
  });

  it("prefers the parsed conversion over the annotation when both work", () => {
    const result = computeLineNutrition(
      {
        quantity: 100,
        unit: "g",
        ingredient_id: "ing-1",
        raw_text: "100 g butter (3.5 oz)",
      },
      catalogButter,
    );
    // 100 g parsed wins; the (3.5 oz ≈ 99.2 g) annotation is ignored.
    expect(result).toMatchObject({ kind: "ok", grams: 100 });
  });

  it("excludes unmatched lines (null ingredient_id or missing catalog row)", () => {
    expect(
      computeLineNutrition(
        { quantity: 1, unit: "g", ingredient_id: null, raw_text: "1 g butter" },
        catalogButter,
      ),
    ).toEqual({ kind: "excluded", reason: "unmatched" });
    expect(
      computeLineNutrition(
        { quantity: 1, unit: "g", ingredient_id: "ing-1", raw_text: "1 g butter" },
        null,
      ),
    ).toEqual({ kind: "excluded", reason: "unmatched" });
  });

  it("excludes matched lines whose catalog row has no nutrition", () => {
    expect(
      computeLineNutrition(
        { quantity: 1, unit: "g", ingredient_id: "ing-1", raw_text: "1 g salt" },
        { nutrition: null, density_g_per_ml: 1 },
      ),
    ).toEqual({ kind: "excluded", reason: "no_nutrition" });
  });

  it("excludes lines without a quantity", () => {
    expect(
      computeLineNutrition(
        { quantity: null, unit: "g", ingredient_id: "ing-1", raw_text: "butter" },
        catalogButter,
      ),
    ).toEqual({ kind: "excluded", reason: "no_quantity" });
  });

  it("excludes count lines without a unit", () => {
    expect(
      computeLineNutrition(
        { quantity: 2, unit: null, ingredient_id: "ing-1", raw_text: "2 eggs" },
        catalogButter,
      ),
    ).toEqual({ kind: "excluded", reason: "no_unit" });
  });

  it("excludes volume lines when the ingredient has no density", () => {
    expect(
      computeLineNutrition(
        { quantity: 1, unit: "cup", ingredient_id: "ing-1", raw_text: "1 cup broth" },
        { nutrition: { calories_kcal: 100 }, density_g_per_ml: null },
      ),
    ).toEqual({ kind: "excluded", reason: "no_density" });
  });

  // Not no_density: a density converts a volume, and there is no catalog
  // field that turns inches into grams. Saying so would send the curator to
  // the ingredient manager for a fix that does not exist there.
  it("names a size as its own blocker", () => {
    expect(
      computeLineNutrition(
        {
          quantity: 2,
          unit: "inch",
          ingredient_id: "ing-ginger",
          raw_text: "2-inch piece ginger",
          estimated_grams: null,
        },
        { nutrition: { calories: 80 }, density_g_per_ml: 0.95 },
      ),
    ).toEqual({ kind: "excluded", reason: "no_weight_for_size" });
  });

  it("uses a stored estimate and marks the provenance 'estimated'", () => {
    const result = computeLineNutrition(
      {
        quantity: 3,
        unit: "tbsp",
        ingredient_id: "ing-1",
        raw_text: "3 tbsp chopped garlic",
        estimated_grams: 26,
      },
      { nutrition: { calories_kcal: 149 }, density_g_per_ml: null },
    );
    expect(result).toEqual({
      kind: "ok",
      grams: 26,
      gramsSource: "estimated",
      nutrition: { calories_kcal: 38.74 },
    });
  });

  it("rescues a count line that has an estimate but no density path", () => {
    // "540 ml canned chickpeas drained" — a can-yield, not a linear density.
    const result = computeLineNutrition(
      {
        quantity: 540,
        unit: "ml",
        ingredient_id: "ing-1",
        raw_text: "540 ml canned chickpeas drained",
        estimated_grams: 325,
      },
      { nutrition: { calories_kcal: 139 }, density_g_per_ml: null },
    );
    expect(result).toMatchObject({ kind: "ok", grams: 325, gramsSource: "estimated" });
  });

  it("lets a stored estimate override the density-derived value", () => {
    // A convertible weight line (100 g) whose curator typed a different weight.
    const result = computeLineNutrition(
      {
        quantity: 100,
        unit: "g",
        ingredient_id: "ing-1",
        raw_text: "100 g butter",
        estimated_grams: 90,
      },
      catalogButter,
    );
    expect(result).toMatchObject({ kind: "ok", grams: 90, gramsSource: "estimated" });
  });

  // The un-estimable line's escape hatch: 0 is a curator decision, so it must
  // survive the estimate branch's `!= null` test rather than being read as
  // "no estimate" by a falsy check.
  it("counts a 0-gram line as contributing nothing instead of excluding it", () => {
    const result = computeLineNutrition(
      {
        quantity: null,
        unit: null,
        ingredient_id: "ing-1",
        raw_text: "salt to taste",
        estimated_grams: 0,
      },
      catalogButter,
    );
    expect(result).toEqual({
      kind: "ok",
      grams: 0,
      gramsSource: "estimated",
      // Every key the catalog carries, at zero — key sparsity still tracks the
      // catalog, so this line is a no-op in the sum rather than absent from it.
      nutrition: { calories_kcal: 0, fat_g: 0 },
    });
  });

  it("still zeroes a convertible line when the curator sets 0", () => {
    const result = computeLineNutrition(
      {
        quantity: 100,
        unit: "g",
        ingredient_id: "ing-1",
        raw_text: "100 g butter",
        estimated_grams: 0,
      },
      catalogButter,
    );
    expect(result).toMatchObject({ kind: "ok", grams: 0, gramsSource: "estimated" });
  });

  // Some lines are never going to match — a pinch of saffron, a garnish nobody
  // stocks — and while unmatched blocked 0, one of them held the WHOLE recipe
  // off its total with no way out. 0 answers the total ("this is nothing")
  // without answering the catalog, so it counts and reports what it overrode.
  it("counts a 0-gram line with no association, reporting what the 0 overrode", () => {
    expect(
      computeLineNutrition(
        {
          quantity: null,
          unit: null,
          ingredient_id: null,
          raw_text: "a pinch of saffron",
          estimated_grams: 0,
        },
        null,
      ),
    ).toEqual({
      kind: "ok",
      grams: 0,
      gramsSource: "estimated",
      // Empty, not zero-per-key: there is no catalog row to take key sparsity
      // from, and a line contributing nothing must not mint a nutrient key.
      nutrition: {},
      zeroedOver: "unmatched",
    });
  });

  it("counts a 0-gram line whose matched ingredient has no nutrition", () => {
    expect(
      computeLineNutrition(
        {
          quantity: 1,
          unit: "tsp",
          ingredient_id: "ing-1",
          raw_text: "1 tsp mystery spice",
          estimated_grams: 0,
        },
        { nutrition: null, density_g_per_ml: null },
      ),
    ).toEqual({
      kind: "ok",
      grams: 0,
      gramsSource: "estimated",
      nutrition: {},
      zeroedOver: "no_nutrition",
    });
  });

  // The flag is informational, not a blocker — so it must not appear on a line
  // that had nothing to override.
  it("reports no zeroedOver for a 0-gram line that was fully resolvable", () => {
    const result = computeLineNutrition(
      {
        quantity: 100,
        unit: "g",
        ingredient_id: "ing-1",
        raw_text: "100 g butter",
        estimated_grams: 0,
      },
      catalogButter,
    );
    expect(result).toMatchObject({ kind: "ok" });
    expect(result).not.toHaveProperty("zeroedOver");
  });
});

describe("sumNutrition", () => {
  it("sums key-wise across lines", () => {
    expect(
      sumNutrition([
        { calories_kcal: 100, protein_g: 5 },
        { calories_kcal: 50, protein_g: 2.5 },
      ]),
    ).toEqual({ calories_kcal: 150, protein_g: 7.5 });
  });

  it("includes a key iff present on at least one line", () => {
    const total = sumNutrition([{ calories_kcal: 100 }, { sodium_mg: 40 }]);
    expect(total).toEqual({ calories_kcal: 100, sodium_mg: 40 });
    expect("fat_g" in total).toBe(false);
  });

  it("returns an empty object for no lines", () => {
    expect(sumNutrition([])).toEqual({});
  });
});

describe("perPortionNutrition", () => {
  it("divides each present key by servings", () => {
    expect(
      perPortionNutrition({ calories_kcal: 800, sodium_mg: 1200 }, 4),
    ).toEqual({ calories_kcal: 200, sodium_mg: 300 });
  });

  it("keeps key sparsity", () => {
    const perPortion = perPortionNutrition({ fiber_g: 8 }, 2);
    expect(perPortion).toEqual({ fiber_g: 4 });
    expect("calories_kcal" in perPortion).toBe(false);
  });
});

describe("computeRecipeNutrition", () => {
  it("sums matched lines and reports full coverage", () => {
    const result = computeRecipeNutrition([
      makeLine(0, { ingredient: catalog({ calories_kcal: 100, protein_g: 5 }) }),
      makeLine(1, { ingredient: catalog({ calories_kcal: 50 }) }),
    ]);
    expect(result.total).toEqual({ calories_kcal: 150, protein_g: 5 });
    expect(result).toMatchObject({
      lineCount: 2,
      excludedCount: 0,
      fullyCovered: true,
    });
  });

  // The unmatched half of the same point: a line that will never match stops
  // being the reason a whole recipe shows no nutrition. The total gains
  // nothing from it — not even a zeroed key, since no catalog row says which
  // nutrients it would have had.
  it("is fully covered when an unmatched line is zeroed", () => {
    const result = computeRecipeNutrition([
      makeLine(0, { ingredient: catalog({ calories_kcal: 100 }) }),
      makeLine(1, {
        raw_text: "a pinch of saffron",
        quantity: null,
        unit: null,
        ingredient_id: null,
        match_status: "unmatched",
        estimated_grams: 0,
        grams_source: "manual",
        ingredient: null,
      }),
    ]);
    expect(result.total).toEqual({ calories_kcal: 100 });
    expect(result).toMatchObject({
      lineCount: 2,
      excludedCount: 0,
      fullyCovered: true,
    });
  });

  it("is not fully covered when a line is unmatched", () => {
    const result = computeRecipeNutrition([
      makeLine(0, { ingredient: catalog({ calories_kcal: 100 }) }),
      makeLine(1, {
        raw_text: "salt to taste",
        ingredient_id: null,
        match_status: "unmatched",
        ingredient: null,
      }),
    ]);
    expect(result.total).toEqual({ calories_kcal: 100 });
    expect(result).toMatchObject({ excludedCount: 1, fullyCovered: false });
  });

  // A list-page row has no catalog loaded (the key is absent, not null). That
  // must read as "no data", never as a line that somehow counts.
  it("treats an absent catalog the same as an unmatched line", () => {
    const line = makeLine(0);
    delete line.ingredient;
    const result = computeRecipeNutrition([line]);
    expect(result).toMatchObject({ excludedCount: 1, fullyCovered: false });
  });

  // The whole point of the 0 signal: one un-weighable line holds the entire
  // recipe off its ingredient-derived total, because fullyCovered demands zero
  // exclusions. Zeroing it clears the gate without inventing a weight, and the
  // total is unchanged from the line that does carry mass.
  it("is fully covered when the only amount-less line is zeroed", () => {
    const result = computeRecipeNutrition([
      makeLine(0, { ingredient: catalog({ calories_kcal: 100 }) }),
      makeLine(1, {
        raw_text: "salt to taste",
        quantity: null,
        unit: null,
        estimated_grams: 0,
        grams_source: "manual",
        ingredient: catalog({ sodium_mg: 38758 }),
      }),
    ]);
    expect(result.total).toEqual({ calories_kcal: 100, sodium_mg: 0 });
    expect(result).toMatchObject({
      lineCount: 2,
      excludedCount: 0,
      fullyCovered: true,
    });
  });

  it("is not fully covered for a recipe with no ingredient lines", () => {
    expect(computeRecipeNutrition([]).fullyCovered).toBe(false);
  });
});

describe("recipeNormalizedNutrition", () => {
  it("computes over every group's lines in order", () => {
    const result = recipeNormalizedNutrition({
      ingredients: [
        { name: "A", ingredients: [makeLine(0, { ingredient: catalog({ calories_kcal: 100 }) })] },
        { ingredients: [makeLine(1, { ingredient: catalog({ calories_kcal: 50 }) })] },
      ],
    });
    expect(result?.total).toEqual({ calories_kcal: 150 });
    expect(result?.fullyCovered).toBe(true);
  });

  it("is null for a recipe with no lines — nothing to prefer over the schema fields", () => {
    expect(recipeNormalizedNutrition({ ingredients: [] })).toBeNull();
    expect(recipeNormalizedNutrition({ ingredients: [{ ingredients: [] }] })).toBeNull();
  });

  it("is present but not covered for unmatched lines", () => {
    const result = recipeNormalizedNutrition({
      ingredients: makeIngredientLines(["1 tsp cumin"]),
    });
    expect(result).toMatchObject({ lineCount: 1, excludedCount: 1, fullyCovered: false });
  });
});

describe("normalizedTotalToPerServing", () => {
  it("maps snake_case totals to per-serving NutrientValues with units", () => {
    expect(
      normalizedTotalToPerServing(
        { calories_kcal: 2000, protein_g: 40, sodium_mg: 3200 },
        4,
      ),
    ).toEqual({
      calories: { value: 500, unit: "kcal" },
      proteinContent: { value: 10, unit: "g" },
      sodiumContent: { value: 800, unit: "mg" },
    });
  });

  it("keeps full precision — rounding is deferred to the boundaries", () => {
    expect(normalizedTotalToPerServing({ fat_g: 25 }, 4)).toEqual({
      fatContent: { value: 6.25, unit: "g" },
    });
  });

  it("omits nutrients with no Schema.org slot (calcium/iron/potassium)", () => {
    const out = normalizedTotalToPerServing(
      { calcium_mg: 400, iron_mg: 8, potassium_mg: 100 },
      2,
    );
    expect(out).toEqual({});
  });

  it("returns an empty object for non-positive servings", () => {
    expect(normalizedTotalToPerServing({ calories_kcal: 100 }, 0)).toEqual({});
  });
});

describe("parseNutrientValue", () => {
  it("parses a spaced unit", () => {
    expect(parseNutrientValue("350 kcal")).toEqual({ value: 350, unit: "kcal" });
  });

  it("parses an attached unit", () => {
    expect(parseNutrientValue("20g")).toEqual({ value: 20, unit: "g" });
  });

  it("parses a bare number to an empty unit", () => {
    expect(parseNutrientValue("250")).toEqual({ value: 250, unit: "" });
  });

  it("parses decimals", () => {
    expect(parseNutrientValue("0.5 mg")).toEqual({ value: 0.5, unit: "mg" });
  });

  it("returns null for strings without a leading number", () => {
    expect(parseNutrientValue("unknown")).toBeNull();
    expect(parseNutrientValue("about 300 kcal")).toBeNull();
  });
});

describe("formatNutrientString", () => {
  it("prints integers without a decimal", () => {
    expect(formatNutrientString({ value: 480, unit: "kcal" })).toBe("480 kcal");
  });

  it("rounds to one decimal place when fractional", () => {
    expect(formatNutrientString({ value: 6.25, unit: "g" })).toBe("6.3 g");
  });

  it("strips a trailing zero decimal", () => {
    expect(formatNutrientString({ value: 19.999, unit: "g" })).toBe("20 g");
  });

  it("prints bare when the unit is empty", () => {
    expect(formatNutrientString({ value: 250, unit: "" })).toBe("250");
  });
});

describe("schemaNutritionToValues / nutrientValuesToSchema", () => {
  it("round-trips wire strings through object values", () => {
    const wire = {
      calories: "350 kcal",
      proteinContent: "20g",
      fiberContent: "0.5 g",
    };
    const values = schemaNutritionToValues(wire);
    expect(values).toEqual({
      calories: { value: 350, unit: "kcal" },
      proteinContent: { value: 20, unit: "g" },
      fiberContent: { value: 0.5, unit: "g" },
    });
    // Attached units come back spaced — the wire format is normalized.
    expect(nutrientValuesToSchema(values)).toEqual({
      calories: "350 kcal",
      proteinContent: "20 g",
      fiberContent: "0.5 g",
    });
  });

  it("omits unparseable fields at the parse boundary", () => {
    expect(
      schemaNutritionToValues({ calories: "unknown", fatContent: "5 g" }),
    ).toEqual({ fatContent: { value: 5, unit: "g" } });
  });

  it("rounds to 1dp at the stringify boundary", () => {
    expect(
      nutrientValuesToSchema({ fatContent: { value: 6.6666, unit: "g" } }),
    ).toEqual({ fatContent: "6.7 g" });
  });
});

describe("resolveLineGrams", () => {
  // Grams come from one of three sources, in a fixed precedence — the same
  // resolver the `resolved_grams` column and recipe search's ranking use.
  const line = (over: Partial<Parameters<typeof resolveLineGrams>[0]> = {}) => ({
    raw_text: "",
    quantity: null,
    unit: null,
    estimated_grams: null,
    ...over,
  });

  it("converts a weight unit without needing a density", () => {
    const { grams, gramsSource } = resolveLineGrams(
      line({ quantity: 8, unit: "oz", raw_text: "8 oz cream cheese" }),
      null,
    );

    expect(grams).toBeCloseTo(226.796, 2);
    expect(gramsSource).toBe("measured");
  });

  it("converts a volume unit through the density", () => {
    const { grams } = resolveLineGrams(
      line({ quantity: 1, unit: "cup", raw_text: "1 cup milk" }),
      1.03,
    );

    expect(grams).toBeCloseTo(236.588 * 1.03, 2);
  });

  it("cannot weigh a volume with no density", () => {
    expect(resolveLineGrams(line({ quantity: 1, unit: "cup" }), null).grams).toBeNull();
  });

  it("prefers a stored estimate over the parsed quantity", () => {
    const { grams, gramsSource } = resolveLineGrams(
      line({ quantity: 8, unit: "oz", estimated_grams: 200 }),
      null,
    );

    expect(grams).toBe(200);
    expect(gramsSource).toBe("estimated");
  });

  // Zero is a decision about the line, not an absent weight, so it must beat
  // the parse rather than read as falsy (see nutrition.md).
  it("keeps a deliberate zero", () => {
    expect(resolveLineGrams(line({ quantity: 2, unit: "tbsp", estimated_grams: 0 }), 0.9).grams).toBe(0);
  });

  it("falls back to a parenthetical weight in the text", () => {
    const { grams, gramsSource } = resolveLineGrams(
      line({ raw_text: "1 can (14 oz) diced tomatoes" }),
      null,
    );

    expect(grams).toBeCloseTo(396.893, 2);
    expect(gramsSource).toBe("annotation");
  });

  it("reports no weight for a line nothing can measure", () => {
    expect(resolveLineGrams(line({ raw_text: "salt to taste" }), null).grams).toBeNull();
  });
});
