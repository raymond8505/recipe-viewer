import { describe, it, expect } from "vitest";
import {
  parseIngredient,
  parseAmountToken,
  formatParsedAmount,
  convert,
  getUnitGroup,
  getUnitDisplay,
  formatAmount,
  parseYield,
  roundDecimal,
  getDefaultVolumeUnit,
  snapToCommonFraction,
  snapParsedAmount,
  unitKeyForAlias,
  isWeightUnit,
  isLengthUnit,
} from "@/lib/units";

describe("unitKeyForAlias", () => {
  it("resolves canonical keys and their aliases", () => {
    expect(unitKeyForAlias("tbsp")).toBe("tbsp");
    expect(unitKeyForAlias("tablespoons")).toBe("tbsp");
    expect(unitKeyForAlias("cup")).toBe("cup");
    expect(unitKeyForAlias("fluid ounces")).toBe("fl oz");
  });

  it("is case-insensitive and trims whitespace", () => {
    expect(unitKeyForAlias("  Cup ")).toBe("cup");
    expect(unitKeyForAlias("TSP")).toBe("tsp");
  });

  it("requires the whole token to be a unit (no prefix matching)", () => {
    expect(unitKeyForAlias("tsp, whole")).toBeNull();
    expect(unitKeyForAlias("cupcake")).toBeNull();
  });

  it("returns null for unknown text", () => {
    expect(unitKeyForAlias("undetermined")).toBeNull();
    expect(unitKeyForAlias("")).toBeNull();
  });
});

describe("convert", () => {
  it("converts tbsp to tsp (1 tbsp = 3 tsp)", () => {
    expect(convert(1, "tbsp", "tsp")).toBeCloseTo(3);
  });

  it("converts cup to ml (1 cup ≈ 236.59 ml)", () => {
    expect(convert(1, "cup", "ml")).toBeCloseTo(236.59, 0);
  });

  it("converts oz to g (1 oz ≈ 28.35 g)", () => {
    expect(convert(1, "oz", "g")).toBeCloseTo(28.35, 0);
  });

  it("converts lb to oz (1 lb = 16 oz)", () => {
    expect(convert(1, "lb", "oz")).toBeCloseTo(16, 0);
  });

  it("identity conversion returns same amount", () => {
    expect(convert(3, "cup", "cup")).toBeCloseTo(3);
  });

  it("returns amount unchanged for unknown from-unit", () => {
    expect(convert(5, "unknown", "cup")).toBe(5);
  });

  it("returns amount unchanged for cross-group conversion", () => {
    expect(convert(1, "cup", "oz")).toBe(1);
  });
});

describe("getUnitGroup", () => {
  it("returns all volume units for a volume unit", () => {
    const group = getUnitGroup("cup");
    expect(group).toContain("tsp");
    expect(group).toContain("tbsp");
    expect(group).toContain("cup");
    expect(group).toContain("ml");
    expect(group).toContain("l");
    expect(group).not.toContain("oz");
  });

  it("returns all weight units for a weight unit", () => {
    const group = getUnitGroup("oz");
    expect(group).toContain("oz");
    expect(group).toContain("lb");
    expect(group).toContain("g");
    expect(group).toContain("kg");
    expect(group).not.toContain("cup");
  });

  it("returns the unit itself for unknown unit", () => {
    expect(getUnitGroup("unknown")).toEqual(["unknown"]);
  });

  // A dimension can be restated in other dimensions and nothing else: the
  // editor must not offer to turn 2 inches of ginger into 2 grams.
  it("returns only length units for a length unit", () => {
    const group = getUnitGroup("inch");
    expect(group).toEqual(["mm", "cm", "inch"]);
  });
});

describe("unit groups", () => {
  it("separates weights from the units that are not weights", () => {
    expect(isWeightUnit("g")).toBe(true);
    expect(isWeightUnit("lb")).toBe(true);
    expect(isWeightUnit("cup")).toBe(false);
    expect(isWeightUnit("inch")).toBe(false);
    expect(isWeightUnit(null)).toBe(false);
    expect(isWeightUnit("unknown")).toBe(false);
  });

  it("knows the length units", () => {
    expect(isLengthUnit("inch")).toBe(true);
    expect(isLengthUnit("cm")).toBe(true);
    expect(isLengthUnit("mm")).toBe(true);
    expect(isLengthUnit("g")).toBe(false);
    expect(isLengthUnit(null)).toBe(false);
  });

  it("converts within the length group", () => {
    expect(convert(1, "inch", "mm")).toBeCloseTo(25.4, 5);
    expect(convert(1, "inch", "cm")).toBeCloseTo(2.54, 5);
  });
});

describe("formatAmount", () => {
  it("formats integer with no decimal", () => {
    expect(formatAmount(2)).toBe("2");
  });

  it("strips trailing zeros for near-integer values", () => {
    expect(formatAmount(6.004)).toBe("6");
    expect(formatAmount(1.0)).toBe("1");
  });

  it("rounds to two decimal places", () => {
    expect(formatAmount(0.375)).toBe("0.38");
    expect(formatAmount(0.333)).toBe("0.33");
    expect(formatAmount(2.57)).toBe("2.57");
    expect(formatAmount(6.087)).toBe("6.09");
  });

  it("renders exact halves and tenths cleanly", () => {
    expect(formatAmount(0.5)).toBe("0.5");
    expect(formatAmount(1.5)).toBe("1.5");
    expect(formatAmount(0.1)).toBe("0.1");
  });

  it("preserves quarter amounts at two decimal places", () => {
    expect(formatAmount(0.25)).toBe("0.25");
    expect(formatAmount(0.75)).toBe("0.75");
  });
});

describe("roundDecimal", () => {
  it("rounds to 1 decimal place by default", () => {
    expect(roundDecimal(0.375)).toBe(0.4);
    expect(roundDecimal(1.04)).toBe(1);
    expect(roundDecimal(6.087)).toBe(6.1);
  });

  it("supports custom precision", () => {
    expect(roundDecimal(0.375, 2)).toBe(0.38);
    expect(roundDecimal(1.555, 2)).toBe(1.56);
  });

  it("leaves exact decimals unchanged", () => {
    expect(roundDecimal(0.5)).toBe(0.5);
    expect(roundDecimal(2.0)).toBe(2);
  });
});

describe("getDefaultVolumeUnit", () => {
  it("returns tsp below 7 ml", () => {
    expect(getDefaultVolumeUnit(0.1)).toBe("tsp");
    expect(getDefaultVolumeUnit(5)).toBe("tsp");
    expect(getDefaultVolumeUnit(6.99)).toBe("tsp");
  });

  it("returns tbsp at the 7 ml boundary", () => {
    expect(getDefaultVolumeUnit(7)).toBe("tbsp");
    expect(getDefaultVolumeUnit(7.01)).toBe("tbsp");
  });

  it("returns tbsp through the 60 ml boundary", () => {
    expect(getDefaultVolumeUnit(30)).toBe("tbsp");
    expect(getDefaultVolumeUnit(59.99)).toBe("tbsp");
    expect(getDefaultVolumeUnit(60)).toBe("tbsp");
  });

  it("returns cup above 60 ml", () => {
    expect(getDefaultVolumeUnit(60.01)).toBe("cup");
    expect(getDefaultVolumeUnit(90)).toBe("cup");
    expect(getDefaultVolumeUnit(240)).toBe("cup");
    expect(getDefaultVolumeUnit(1000)).toBe("cup");
  });
});

describe("snapToCommonFraction", () => {
  it("leaves 0.4 cup alone — a third is 17% less than that", () => {
    // A third of a cup is 79 ml and 0.4 cup is 95 ml. Nearest is not near.
    expect(snapToCommonFraction(0.4, "cup")).toBe(0.4);
  });

  it("snaps 0.7 cup to two thirds", () => {
    expect(snapToCommonFraction(0.7, "cup")).toBeCloseTo(2 / 3, 4);
  });

  it("leaves a half cup alone", () => {
    expect(snapToCommonFraction(0.5, "cup")).toBe(0.5);
  });

  it("snaps 1.4 cup to one and a third (mixed)", () => {
    expect(snapToCommonFraction(1.4, "cup")).toBeCloseTo(4 / 3, 4);
  });

  it("snaps 2.029 tbsp to a whole 2", () => {
    expect(snapToCommonFraction(2.029, "tbsp")).toBe(2);
  });

  it("snaps 1.7 tbsp to one and two thirds", () => {
    expect(snapToCommonFraction(1.7, "tbsp")).toBeCloseTo(5 / 3, 4);
  });

  it("snaps 0.8 tbsp to three quarters (three quarters still beats two thirds)", () => {
    expect(snapToCommonFraction(0.8, "tbsp")).toBe(0.75);
  });

  it("snaps 1.2 tsp to one and a quarter", () => {
    expect(snapToCommonFraction(1.2, "tsp")).toBe(1.25);
  });

  it("snaps 0.12 tsp to an eighth", () => {
    // Just under the smallest fraction a tsp carries, and still nearer to it
    // than to nothing — so the floor is half of an eighth, not an eighth.
    expect(snapToCommonFraction(0.12, "tsp")).toBe(0.125);
  });

  it("is a fixed point on a value already on the lattice", () => {
    // What makes repeated open/commit cycles of a displayed amount safe.
    expect(snapToCommonFraction(3, "tbsp")).toBe(3);
    expect(snapToCommonFraction(0.25, "tsp")).toBe(0.25);
    expect(snapToCommonFraction(7 / 3, "tbsp")).toBeCloseTo(7 / 3, 6);
  });

  describe("the residue it exists to remove", () => {
    it("reads 45 ml as 3 tbsp", () => {
      expect(snapToCommonFraction(45 / 14.7868, "tbsp")).toBe(3);
    });

    it("reads 30 ml as 2 tbsp", () => {
      expect(snapToCommonFraction(30 / 14.7868, "tbsp")).toBe(2);
    });

    it("reads 90 ml as a third of a cup", () => {
      expect(snapToCommonFraction(90 / 236.588, "cup")).toBeCloseTo(1 / 3, 4);
    });

    it("reads 120 ml as half a cup", () => {
      expect(snapToCommonFraction(120 / 236.588, "cup")).toBe(0.5);
    });

    it("reads 100 ml as 6 and three quarter tbsp", () => {
      expect(snapToCommonFraction(100 / 14.7868, "tbsp")).toBe(6.75);
    });
  });

  describe("the amounts the fractions cannot describe", () => {
    // Past an eighth of its own size the number is not conversion residue, so
    // reading it as a fraction would overstate what the recipe says. Each of
    // these is a real stored amount from the recipe store.
    it("leaves 100 ml in cups alone rather than calling it a half", () => {
      // 0.4226 cup. A half is the nearest point and 18% more than the recipe.
      expect(snapToCommonFraction(100 / 236.588, "cup")).toBe(100 / 236.588);
    });

    it("leaves 140 ml in cups alone", () => {
      expect(snapToCommonFraction(140 / 236.588, "cup")).toBe(140 / 236.588);
    });

    it("leaves 1 ml in tsp alone rather than calling it a quarter", () => {
      expect(snapToCommonFraction(1 / 4.92892, "tsp")).toBe(1 / 4.92892);
    });

    it("leaves a value nearer nothing than any fraction alone", () => {
      // 5 ml asked for in cups: 0.021, where a quarter cup is 12x the amount.
      expect(snapToCommonFraction(5 / 236.588, "cup")).toBe(5 / 236.588);
      expect(snapToCommonFraction(0.1, "cup")).toBe(0.1);
    });

    it("has nothing to say about 0 or a negative", () => {
      expect(snapToCommonFraction(0, "cup")).toBe(0);
      expect(snapToCommonFraction(-2, "cup")).toBe(-2);
    });
  });

  it("snaps right up to the tolerance and not past it", () => {
    // 90 ml is 0.3804 cup, 12.4% from a third — inside. 200 ml is 0.8453,
    // 11.3% from three quarters — also inside, and the ml hint beside the
    // number is what keeps a reading that loose honest.
    expect(snapToCommonFraction(90 / 236.588, "cup")).toBeCloseTo(1 / 3, 4);
    expect(snapToCommonFraction(200 / 236.588, "cup")).toBe(0.75);
    // 0.9 cup is 11% from a whole cup, so it reads as 1 cup.
    expect(snapToCommonFraction(213 / 236.588, "cup")).toBe(1);
  });

  it("passes through units a cook does not measure in fractions", () => {
    expect(snapToCommonFraction(90, "ml")).toBe(90);
    expect(snapToCommonFraction(2, "oz")).toBe(2);
    expect(snapToCommonFraction(200, "g")).toBe(200);
    expect(snapToCommonFraction(3.38, "fl oz")).toBe(3.38);
    expect(snapToCommonFraction(3.04, null)).toBe(3.04);
  });
});

describe("snapParsedAmount", () => {
  it("snaps a single", () => {
    expect(snapParsedAmount({ kind: "single", value: 2.029 }, "tbsp")).toEqual({
      kind: "single",
      value: 2,
    });
  });

  it("snaps both ends of a range", () => {
    // "3-5 tsp" read in tbsp: 1 exactly, and 1.6667 which is a lattice point.
    const snapped = snapParsedAmount(
      { kind: "range", min: (3 * 4.92892) / 14.7868, max: (5 * 4.92892) / 14.7868 },
      "tbsp",
    );
    expect(snapped.kind).toBe("range");
    if (snapped.kind !== "range") return;
    expect(snapped.min).toBe(1);
    expect(snapped.max).toBeCloseTo(5 / 3, 4);
    expect(snapped.min).toBeLessThanOrEqual(snapped.max);
  });

  it("passes a range through for a unit with no lattice", () => {
    expect(snapParsedAmount({ kind: "range", min: 90.4, max: 120.7 }, "ml")).toEqual({
      kind: "range",
      min: 90.4,
      max: 120.7,
    });
  });
});

describe("parseYield", () => {
  it("parses plain number string", () => {
    expect(parseYield("4")).toEqual({ amount: 4, unit: null, weight: null });
  });

  it("parses 'N servings' format", () => {
    expect(parseYield("4 servings")).toEqual({
      amount: 4,
      unit: "servings",
      weight: null,
    });
  });

  it("parses 'Makes N' format", () => {
    expect(parseYield("Makes 6")).toEqual({ amount: 6, unit: null, weight: null });
  });

  it("parses range and returns midpoint", () => {
    // "6-8 servings" → midpoint 7. Consistent with anchor-on-range semantics in ScalableRecipe.
    expect(parseYield("6-8 servings")?.amount).toBe(7);
  });

  it("parses 'to' range and returns midpoint", () => {
    expect(parseYield("2 to 4 servings")?.amount).toBe(3);
  });

  it("parses en-dash range and returns midpoint", () => {
    expect(parseYield("4–6 servings")?.amount).toBe(5);
  });

  it("parses array by using first element", () => {
    expect(parseYield(["8 servings", "8"])?.amount).toBe(8);
  });

  it("returns null for undefined", () => {
    expect(parseYield(undefined)).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseYield("")).toBeNull();
  });

  it("returns null when no number present", () => {
    expect(parseYield("a few servings")).toBeNull();
  });

  // The amount has to be AT THE FRONT. Scanning the whole string read this as
  // 350 servings and divided the recipe's nutrition by it.
  it("rejects a number buried in prose rather than reading it as a count", () => {
    expect(parseYield("Enough for one 350g brick of tofu")).toBeNull();
  });

  // A yield measured in g/ml/cups states HOW MUCH the recipe makes, not how
  // many portions it divides into. Reading the number as a serving count scales
  // every ingredient and nutrient by it.
  it.each([
    "400–450g tofu",
    "300ml",
    "~1.5 cups",
    "1 lb",
    "3 lbs of beef",
    "12 cups",
  ])("rejects the quantity yield %j rather than counting servings", (yld) => {
    expect(parseYield(yld)).toBeNull();
  });

  // Nine one-tablespoon servings and a nine-tablespoon batch have the same
  // spelling and differ by a factor of nine. A null column offers no scaling;
  // a wrong count silently rewrites the recipe.
  it("rejects an ambiguous measure-unit yield rather than guessing", () => {
    expect(parseYield("9 tbsp")).toBeNull();
  });

  it("still counts a yield whose unit names a thing, not a measure", () => {
    expect(parseYield("12 meatballs")?.amount).toBe(12);
    expect(parseYield("4 kebabs")?.unit).toBe("kebabs");
    expect(parseYield("1 block (350g) tofu")?.unit).toBe("block");
  });

  it("rejects prose with no amount at all", () => {
    expect(parseYield("Not specified")).toBeNull();
    expect(parseYield("Varies (ping pong size balls)")).toBeNull();
  });

  it("reads value and unitText from a QuantitativeValue object", () => {
    expect(
      parseYield({ "@type": "QuantitativeValue", value: 4, unitText: "kebabs" }),
    ).toEqual({ amount: 4, unit: "kebabs", weight: null });
  });

  it("keeps a fractional QuantitativeValue value unrounded", () => {
    expect(parseYield({ value: 2.5 })?.amount).toBe(2.5);
  });

  it("returns null for a QuantitativeValue with no numeric value", () => {
    expect(parseYield({ unitText: "kebabs" })).toBeNull();
  });

  it("reads the whole-recipe weight from a metric valueReference", () => {
    expect(
      parseYield({
        value: 4,
        unitText: "kebabs",
        valueReference: { value: 454, unitText: "g" },
      })?.weight,
    ).toEqual({ amount: 454, unit: "g" });
  });

  // The weight columns only accept the metric symbols the zod validator does.
  // The servings still parse — half the value is not a reason to drop the rest.
  it("drops a non-metric valueReference but keeps the servings", () => {
    expect(
      parseYield({
        value: 9,
        unitText: "servings",
        valueReference: { value: 2, unitText: "cups" },
      }),
    ).toEqual({ amount: 9, unit: "servings", weight: null });
  });

  it("cuts the unit at a parenthetical rather than swallowing it", () => {
    expect(parseYield("4 wraps (about 9 inches / 23 cm each)")?.unit).toBe("wraps");
  });

  it("cuts the unit at a clause break", () => {
    expect(parseYield("12 meatballs, serves 3-4")?.unit).toBe("meatballs");
  });

  it("reports no unit when the tail is prose rather than a unit", () => {
    expect(parseYield("2–3 as a side of something")?.unit).toBeNull();
  });
});

describe("parseAmountToken", () => {
  it("parses integer", () => {
    expect(parseAmountToken("3")).toEqual({ kind: "single", value: 3 });
  });

  it("parses decimal", () => {
    expect(parseAmountToken("2.5")).toEqual({ kind: "single", value: 2.5 });
  });

  it("parses ASCII fraction", () => {
    expect(parseAmountToken("3/4")).toEqual({ kind: "single", value: 0.75 });
  });

  it("parses ASCII mixed number", () => {
    expect(parseAmountToken("1 1/2")).toEqual({ kind: "single", value: 1.5 });
  });

  it("parses unicode fraction ½", () => {
    expect(parseAmountToken("½")).toEqual({ kind: "single", value: 0.5 });
  });

  it("parses unicode fraction ⅔", () => {
    expect(parseAmountToken("⅔")).toEqual({ kind: "single", value: 2 / 3 });
  });

  it("parses unicode mixed 1½ (no space)", () => {
    expect(parseAmountToken("1½")).toEqual({ kind: "single", value: 1.5 });
  });

  it("parses unicode mixed 1 ½ (with space)", () => {
    expect(parseAmountToken("1 ½")).toEqual({ kind: "single", value: 1.5 });
  });

  it("parses ASCII-hyphen range", () => {
    expect(parseAmountToken("3-5")).toEqual({ kind: "range", min: 3, max: 5 });
  });

  it("parses en-dash range", () => {
    expect(parseAmountToken("2–3")).toEqual({ kind: "range", min: 2, max: 3 });
  });

  it("parses em-dash range", () => {
    expect(parseAmountToken("2—3")).toEqual({ kind: "range", min: 2, max: 3 });
  });

  it("parses 'to' range", () => {
    expect(parseAmountToken("2 to 3")).toEqual({ kind: "range", min: 2, max: 3 });
  });

  it("parses range of fractions", () => {
    const r = parseAmountToken("1/2 - 3/4");
    expect(r).toEqual({ kind: "range", min: 0.5, max: 0.75 });
  });

  it("parses range of unicode mixed", () => {
    const r = parseAmountToken("1½–2¼");
    expect(r?.kind).toBe("range");
    if (r?.kind === "range") {
      expect(r.min).toBeCloseTo(1.5);
      expect(r.max).toBeCloseTo(2.25);
    }
  });

  it("returns null for non-numeric input", () => {
    expect(parseAmountToken("abc")).toBeNull();
    expect(parseAmountToken("")).toBeNull();
  });
});

describe("formatParsedAmount", () => {
  it("formats single integer", () => {
    expect(formatParsedAmount({ kind: "single", value: 2 })).toBe("2");
  });

  it("formats single fractional value as decimal", () => {
    expect(formatParsedAmount({ kind: "single", value: 0.5 })).toBe("0.5");
  });

  it("formats single mixed value as decimal", () => {
    expect(formatParsedAmount({ kind: "single", value: 1.5 })).toBe("1.5");
  });

  it("formats integer range with ASCII hyphen", () => {
    expect(formatParsedAmount({ kind: "range", min: 3, max: 5 })).toBe("3-5");
  });

  it("formats fractional range as decimals", () => {
    expect(formatParsedAmount({ kind: "range", min: 4.5, max: 7.5 })).toBe("4.5-7.5");
  });
});

describe("parseIngredient", () => {
  it("parses single-amount ingredient with unit", () => {
    const r = parseIngredient("2 cups flour");
    expect(r).not.toBeNull();
    expect(r!.amount).toEqual({ kind: "single", value: 2 });
    expect(r!.unit).toBe("cup");
    expect(r!.rest).toBe("flour");
  });

  // A hyphen before a word is a separator, not a range: the range branch
  // wants a number after it. Leaving it attached put the hyphen at the front
  // of the name, where no catalog ingredient could match it.
  it("reads a hyphenated dimension as an amount and a unit", () => {
    const r = parseIngredient("2-inch piece ginger");
    expect(r).not.toBeNull();
    expect(r!.amount).toEqual({ kind: "single", value: 2 });
    expect(r!.unit).toBe("inch");
    expect(r!.rest).toBe("piece ginger");
  });

  it("reads the other ways a recipe writes a dimension", () => {
    for (const [line, unit] of [
      ["1 inch piece ginger", "inch"],
      ["1-inch piece ginger", "inch"],
      ["2 inches of ginger", "inch"],
      ["3 cm knob of ginger", "cm"],
      ["4-mm slice of ginger", "mm"],
    ] as const) {
      expect(parseIngredient(line)?.unit, line).toBe(unit);
    }
  });

  // An inch mark is the unit written as punctuation.
  it("reads an inch mark as inches", () => {
    const r = parseIngredient('1" piece ginger');
    expect(r!.unit).toBe("inch");
    expect(r!.rest).toBe("piece ginger");
  });

  // Same hyphen, a weight on the other side of it.
  it("reads a hyphenated weight too", () => {
    const r = parseIngredient("1-ounce package yeast");
    expect(r!.unit).toBe("oz");
    expect(r!.rest).toBe("package yeast");
  });

  it("parses range ingredient and strips the range from rest", () => {
    const r = parseIngredient("3-5 cloves garlic");
    expect(r).not.toBeNull();
    expect(r!.amount).toEqual({ kind: "range", min: 3, max: 5 });
    expect(r!.unit).toBeNull();
    expect(r!.rest).toBe("cloves garlic");
  });

  it("parses 'to' range with unit", () => {
    const r = parseIngredient("2 to 3 tablespoons olive oil");
    expect(r).not.toBeNull();
    expect(r!.amount).toEqual({ kind: "range", min: 2, max: 3 });
    expect(r!.unit).toBe("tbsp");
    expect(r!.rest).toBe("olive oil");
  });

  it("parses unicode-fraction ingredient", () => {
    const r = parseIngredient("½ cup sugar");
    expect(r).not.toBeNull();
    expect(r!.amount).toEqual({ kind: "single", value: 0.5 });
    expect(r!.unit).toBe("cup");
    expect(r!.rest).toBe("sugar");
  });

  it("parses unicode-mixed ingredient", () => {
    const r = parseIngredient("1½ cups milk");
    expect(r).not.toBeNull();
    expect(r!.amount).toEqual({ kind: "single", value: 1.5 });
    expect(r!.unit).toBe("cup");
    expect(r!.rest).toBe("milk");
  });

  it("parses full unit name", () => {
    const r = parseIngredient("1 tablespoon olive oil");
    expect(r).not.toBeNull();
    expect(r!.unit).toBe("tbsp");
  });

  it("parses fl oz as a multi-word unit, not as oz", () => {
    const r = parseIngredient("2 fl oz water");
    expect(r).not.toBeNull();
    expect(r!.unit).toBe("fl oz");
  });

  it("does not match a unit alias mid-word (large vs liter)", () => {
    const r = parseIngredient("1 large egg");
    expect(r).not.toBeNull();
    expect(r!.unit).toBeNull();
    expect(r!.rest).toBe("large egg");
  });

  it("preserves rest text containing punctuation", () => {
    const r = parseIngredient("2 tbsp olive oil, divided");
    expect(r).not.toBeNull();
    expect(r!.rest).toBe("olive oil, divided");
  });

  it("does not match 'to' inside word (1 tomato)", () => {
    const r = parseIngredient("1 tomato");
    expect(r).not.toBeNull();
    expect(r!.amount).toEqual({ kind: "single", value: 1 });
    expect(r!.rest).toBe("tomato");
  });

  it("returns null for non-numeric ingredient", () => {
    expect(parseIngredient("salt to taste")).toBeNull();
  });
});

describe("parseIngredient — unitText", () => {
  // unitText keeps the source's own wording so callers rebuilding a line don't
  // emit the canonical singular ("2 cups flour" → "2 cup flour").
  it("keeps the plural the source wrote, not the canonical display", () => {
    const r = parseIngredient("2 cups flour");
    expect(r!.unit).toBe("cup");
    expect(r!.unitText).toBe("cups");
    expect(getUnitDisplay(r!.unit!)).toBe("cup");
  });

  it("keeps a spelled-out unit verbatim", () => {
    const r = parseIngredient("1 tablespoon olive oil");
    expect(r!.unit).toBe("tbsp");
    expect(r!.unitText).toBe("tablespoon");
  });

  it("preserves the source's casing", () => {
    const r = parseIngredient("2 Cups flour");
    expect(r!.unit).toBe("cup");
    expect(r!.unitText).toBe("Cups");
  });

  it("keeps a multi-word unit whole", () => {
    const r = parseIngredient("2 fl oz water");
    expect(r!.unitText).toBe("fl oz");
  });

  it("is null when no unit matched", () => {
    const r = parseIngredient("3-5 cloves garlic");
    expect(r!.unit).toBeNull();
    expect(r!.unitText).toBeNull();
  });
});
