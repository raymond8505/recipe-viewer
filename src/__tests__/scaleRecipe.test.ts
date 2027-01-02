import { describe, it, expect } from "vitest";
import {
  applyScaleAction,
  applyScaleActions,
  checkScaleState,
  ScaleActionError,
} from "@/lib/scaleRecipe";
import { SCALE_ACTION_TYPES, scaleActionSchema } from "@/lib/schemas/scale";
import { UNIT_NAMES } from "@/lib/units";
import {
  flourRowFixture,
  makeIngredientLines,
  makeMatchedIngredient,
  makeScalableRecipe,
  yellowOnionRowFixture,
} from "@/fixtures";

// The base fixture list, in reading order: "2 cups flour", "1/2 tsp salt",
// "3-5 cloves garlic", "salt to taste", then the "Wet" group's "1 cup butter"
// and "1/4 cup sugar". Four servings.

describe("applyScaleAction", () => {
  it("scales to a serving count", () => {
    const { recipe, warning } = applyScaleAction(makeScalableRecipe(), {
      type: "scale_to_servings",
      servings: 8,
    });
    expect(recipe.state.ingredientScale).toBe(2);
    expect(warning).toBeUndefined();
  });

  it("warns when it clamps a count under one serving", () => {
    const { recipe, warning } = applyScaleAction(makeScalableRecipe(), {
      type: "scale_to_servings",
      servings: 0.5,
    });
    expect(recipe.currentServings).toBe(1);
    expect(warning).toMatch(/scaled to 1 serving/);
  });

  it("scales by a factor of the base recipe, not of the current scale", () => {
    const doubled = applyScaleAction(makeScalableRecipe(), {
      type: "scale_by_factor",
      factor: 2,
    }).recipe;
    const again = applyScaleAction(doubled, { type: "scale_by_factor", factor: 2 }).recipe;
    expect(again.state.ingredientScale).toBe(2);
    expect(again.ingredients[0].scaledAmount).toEqual({ kind: "single", value: 4 });
  });

  it("anchors a line by id in its own unit", () => {
    const { recipe } = applyScaleAction(makeScalableRecipe(), {
      type: "anchor_ingredient",
      ingredient: { id: "ri-2-cups-flour" },
      amount: 3,
    });
    expect(recipe.state.ingredientScale).toBe(1.5);
  });

  it("anchors a line by index", () => {
    const { recipe } = applyScaleAction(makeScalableRecipe(), {
      type: "anchor_ingredient",
      ingredient: { index: 1 },
      amount: 1,
    });
    expect(recipe.state.ingredientScale).toBe(2);
  });

  it("anchors a line in another unit of its own group", () => {
    // 2 cups flour, anchored at 1 cup's worth of tablespoons: 16 tbsp.
    const { recipe } = applyScaleAction(makeScalableRecipe(), {
      type: "anchor_ingredient",
      ingredient: { index: 0 },
      amount: 16,
      unit: "tbsp",
    });
    expect(recipe.state.ingredientScale).toBeCloseTo(0.5, 2);
  });

  it("anchors a volume line in grams through the line's catalog density", () => {
    const flour = makeScalableRecipe({
      ingredients: makeIngredientLines([makeMatchedIngredient("2 cups flour", flourRowFixture)]),
    });
    // 2 cups is 473.176 ml; at 0.53 g/ml, 250.78 g is the recipe as written.
    const { recipe } = applyScaleAction(flour, {
      type: "anchor_ingredient",
      ingredient: { index: 0 },
      amount: 473.176 * 0.53 * 2,
      unit: "g",
    });
    expect(recipe.state.ingredientScale).toBeCloseTo(2, 6);
  });

  it("refuses to cross volume and weight without a density", () => {
    const onion = makeScalableRecipe({
      ingredients: makeIngredientLines([
        makeMatchedIngredient("1 cup diced onion", yellowOnionRowFixture),
      ]),
    });
    expect(() =>
      applyScaleAction(onion, {
        type: "anchor_ingredient",
        ingredient: { index: 0 },
        amount: 200,
        unit: "g",
      }),
    ).toThrow(/catalog density, and this line has none/);
  });

  it("refuses to weigh a length", () => {
    const ginger = makeScalableRecipe({
      ingredients: makeIngredientLines([
        makeMatchedIngredient("2 inch piece ginger", flourRowFixture),
      ]),
    });
    expect(() =>
      applyScaleAction(ginger, {
        type: "anchor_ingredient",
        ingredient: { index: 0 },
        amount: 30,
        unit: "g",
      }),
    ).toThrow(/a length converts only to another length/);
  });

  it("refuses a unit on a unitless line", () => {
    expect(() =>
      applyScaleAction(makeScalableRecipe(), {
        type: "anchor_ingredient",
        ingredient: { index: 2 },
        amount: 6,
        unit: "g",
      }),
    ).toThrow(/has no unit/);
  });

  it("refuses a line with no amount", () => {
    expect(() =>
      applyScaleAction(makeScalableRecipe(), {
        type: "anchor_ingredient",
        ingredient: { index: 3 },
        amount: 1,
      }),
    ).toThrow(/has no amount to scale from/);
  });

  it("refuses a line that states an amount of 0", () => {
    const zero = makeScalableRecipe({ ingredients: makeIngredientLines(["0 g yeast"]) });
    expect(() =>
      applyScaleAction(zero, { type: "anchor_ingredient", ingredient: { index: 0 }, amount: 5 }),
    ).toThrow(/amount of 0/);
  });

  it.each([{ id: "ri-nope" }, { index: 99 }])("refuses a line the recipe does not have: %o", (ingredient) => {
    expect(() =>
      applyScaleAction(makeScalableRecipe(), { type: "anchor_ingredient", ingredient, amount: 1 }),
    ).toThrow(ScaleActionError);
  });

  it("collapses an anchored range to a single amount", () => {
    const { recipe } = applyScaleAction(makeScalableRecipe(), {
      type: "anchor_ingredient",
      ingredient: { index: 2 },
      amount: 4,
    });
    expect(recipe.state.rangeAnchors).toEqual({ 2: 4 });
    expect(recipe.ingredients[2].scaledAmount).toEqual({ kind: "single", value: 4 });
  });

  it("splits nutrition into portions, warning when it rounds", () => {
    const whole = applyScaleAction(makeScalableRecipe(), { type: "split_portions", portions: 6 });
    expect(whole.recipe.state.nutritionPortions).toBe(6);
    expect(whole.warning).toBeUndefined();
    const rounded = applyScaleAction(makeScalableRecipe(), { type: "split_portions", portions: 2.6 });
    expect(rounded.recipe.state.nutritionPortions).toBe(3);
    expect(rounded.warning).toMatch(/split into 3/);
  });

  it("resets to the base recipe", () => {
    const scaled = makeScalableRecipe({}, { ingredientScale: 3, nutritionPortions: 2 });
    expect(applyScaleAction(scaled, { type: "reset" }).recipe.state).toEqual({
      ingredientScale: 1,
      nutritionPortions: null,
      rangeAnchors: {},
    });
  });
});

describe("applyScaleActions", () => {
  it("applies the actions in order", () => {
    const { recipe, warnings } = applyScaleActions(makeScalableRecipe(), [
      { type: "scale_to_servings", servings: 8 },
      { type: "split_portions", portions: 4 },
    ]);
    expect(recipe.state).toEqual({ ingredientScale: 2, nutritionPortions: 4, rangeAnchors: {} });
    expect(warnings).toEqual([]);
  });

  it("names the action a failure stopped at", () => {
    expect(() =>
      applyScaleActions(makeScalableRecipe(), [
        { type: "scale_by_factor", factor: 2 },
        { type: "anchor_ingredient", ingredient: { index: 3 }, amount: 1 },
      ]),
    ).toThrow(/^actions\[1\] \(anchor_ingredient\): /);
  });

  it("labels each warning with its action", () => {
    const { warnings } = applyScaleActions(makeScalableRecipe(), [
      { type: "split_portions", portions: 1.4 },
    ]);
    expect(warnings).toEqual([
      "actions[0] (split_portions): 1.4 portions is not a whole count; split into 1",
    ]);
  });
});

describe("checkScaleState", () => {
  it("accepts the state a previous anchor produced", () => {
    const anchored = applyScaleAction(makeScalableRecipe(), {
      type: "anchor_ingredient",
      ingredient: { index: 2 },
      amount: 8,
    }).recipe;
    expect(() => checkScaleState(makeScalableRecipe(), anchored.state)).not.toThrow();
  });

  it.each([
    ["a line that is not a range", { 0: 2 }],
    ["a line that does not exist", { 40: 4 }],
    ["a value that is not the range's midpoint", { 2: 7 }],
  ])("refuses an anchor on %s", (_, rangeAnchors) => {
    expect(() =>
      checkScaleState(makeScalableRecipe(), {
        ingredientScale: 1,
        nutritionPortions: null,
        rangeAnchors,
      }),
    ).toThrow(/does not match this recipe/);
  });
});

describe("scaleActionSchema", () => {
  it("enumerates its action types", () => {
    expect(SCALE_ACTION_TYPES).toEqual([
      "scale_to_servings",
      "scale_by_factor",
      "anchor_ingredient",
      "split_portions",
      "reset",
    ]);
  });

  it("takes only the units a parsed line can carry", () => {
    expect(UNIT_NAMES).toContain("cup");
    const parse = (unit: string) =>
      scaleActionSchema.safeParse({
        type: "anchor_ingredient",
        ingredient: { index: 0 },
        amount: 1,
        unit,
      }).success;
    expect(parse("g")).toBe(true);
    expect(parse("cups")).toBe(false);
  });

  it("refuses an ingredient named by id and index at once", () => {
    expect(
      scaleActionSchema.safeParse({
        type: "anchor_ingredient",
        ingredient: { id: "ri-2-cups-flour", index: 0 },
        amount: 1,
      }).success,
    ).toBe(false);
  });
});
