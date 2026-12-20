import { describe, it, expect } from "vitest";
import {
  parseIngredient,
  parseAmountToken,
  formatParsedAmount,
  convert,
  convertWithDensity,
  convertParsedAmountWithDensity,
  convertAmountForDisplay,
  unitOptions,
  NO_DENSITY_NOTE,
  getUnitDisplay,
  formatAmount,
  parseYield,
  roundDecimal,
  snapToMeasuringSize,
  snapParsedAmount,
  readAsMeasure,
  readAmountInSystem,
  isMetricUnit,
  otherSystem,
  HINT_TOLERANCE,
  formatMeasure,
  formatMeasureAmount,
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

  // Kept deliberately. Everything that turns a line into grams asks
  // `isWeightUnit` positively BECAUSE of this, and `convertWithDensity` is the
  // sibling that answers null instead — the pair is the point, so the two
  // semantics are asserted together.
  it("returns amount unchanged for cross-group conversion, where convertWithDensity declines", () => {
    expect(convert(1, "cup", "oz")).toBe(1);
    expect(convertWithDensity(1, "cup", "oz", null)).toBeNull();
    expect(convertWithDensity(1, "cup", "oz", 0.92)).toBeCloseTo(7.68, 2);
  });
});

describe("convertWithDensity", () => {
  it("delegates to convert within a group, with or without a density", () => {
    expect(convertWithDensity(1, "tbsp", "tsp", null)).toBeCloseTo(3);
    expect(convertWithDensity(1, "lb", "oz", null)).toBeCloseTo(16);
    expect(convertWithDensity(1, "cup", "ml", 0.53)).toBeCloseTo(236.59, 1);
  });

  it("converts a volume to a weight through the density", () => {
    // A cup of all-purpose flour at the catalog's 0.53 g/ml.
    expect(convertWithDensity(1, "cup", "g", 0.53)).toBeCloseTo(125.39, 2);
    // A tablespoon of olive oil at 0.92.
    expect(convertWithDensity(1, "tbsp", "g", 0.92)).toBeCloseTo(13.6, 1);
  });

  it("converts a weight to a volume through the density", () => {
    expect(convertWithDensity(125.39, "g", "cup", 0.53)).toBeCloseTo(1, 4);
    expect(convertWithDensity(100, "g", "ml", 0.92)).toBeCloseTo(108.7, 1);
  });

  it("round-trips across the boundary and back", () => {
    const grams = convertWithDensity(2, "cup", "g", 0.53);
    expect(grams).not.toBeNull();
    expect(convertWithDensity(grams!, "g", "cup", 0.53)).toBeCloseTo(2, 10);
  });

  // The amount is already in the unit asked for, so no density is needed to
  // say so — and a unitless line ("3-5 cloves garlic") only anchors because of
  // this, its typed amount being in the same nothing the recipe states.
  it("is the identity for a unit converted to itself, including no unit at all", () => {
    expect(convertWithDensity(3, "cup", "cup", null)).toBe(3);
    expect(convertWithDensity(4, null, null, null)).toBe(4);
    expect(convertWithDensity(2, "unknown", "unknown", null)).toBe(2);
  });

  it("declines a cross-group conversion with no usable density", () => {
    expect(convertWithDensity(1, "cup", "g", null)).toBeNull();
    // A non-positive or non-finite figure is no density: the column is an
    // unconstrained numeric and the USDA import skips the zod `.positive()`.
    expect(convertWithDensity(1, "cup", "g", 0)).toBeNull();
    expect(convertWithDensity(1, "cup", "g", -0.5)).toBeNull();
    expect(convertWithDensity(1, "cup", "g", NaN)).toBeNull();
    expect(convertWithDensity(1, "cup", "g", Infinity)).toBeNull();
  });

  // A length states the SIZE of one object. No density answers what a piece
  // that big weighs — that depends on the food's shape — so a density in scope
  // must not open the boundary for it.
  it("never crosses a length, however much density it is given", () => {
    expect(convertWithDensity(2, "inch", "g", 0.95)).toBeNull();
    expect(convertWithDensity(2, "g", "inch", 0.95)).toBeNull();
    expect(convertWithDensity(2, "inch", "ml", 0.95)).toBeNull();
    expect(convertWithDensity(1, "inch", "cm", 0.95)).toBeCloseTo(2.54, 5);
  });

  it("declines an unknown or missing unit", () => {
    expect(convertWithDensity(5, "unknown", "cup", 1)).toBeNull();
    expect(convertWithDensity(5, "cup", "unknown", 1)).toBeNull();
    expect(convertWithDensity(5, null, "g", 1)).toBeNull();
    expect(convertWithDensity(5, "cup", null, 1)).toBeNull();
  });
});

describe("convertParsedAmountWithDensity", () => {
  it("converts both ends of a range", () => {
    const converted = convertParsedAmountWithDensity(
      { kind: "range", min: 1, max: 2 },
      "cup",
      "g",
      0.53,
    );
    expect(converted).toEqual({
      kind: "range",
      min: expect.closeTo(125.39, 2),
      max: expect.closeTo(250.78, 2),
    });
  });

  it("declines the whole amount when the units cannot convert", () => {
    expect(
      convertParsedAmountWithDensity({ kind: "range", min: 1, max: 2 }, "cup", "g", null),
    ).toBeNull();
    expect(convertParsedAmountWithDensity({ kind: "single", value: 1 }, "cup", "g", null)).toBeNull();
  });
});

describe("unitOptions", () => {
  const flatten = (unit: string | null, density: number | null) =>
    unitOptions(unit, density).flatMap((optionGroup) => optionGroup.units);

  it("offers a volume line its own group first, then the weights", () => {
    const groups = unitOptions("cup", 0.53);
    expect(groups.map((optionGroup) => optionGroup.group)).toEqual(["volume", "weight"]);
    expect(groups[0].units).toEqual(["tsp", "tbsp", "cup", "fl oz", "pt", "qt", "gal", "ml", "l"]);
    expect(groups[1].units).toEqual(["oz", "lb", "g", "kg"]);
    expect(groups.every((optionGroup) => optionGroup.convertible)).toBe(true);
  });

  it("offers a weight line its own group first, then the volumes", () => {
    const groups = unitOptions("g", 0.53);
    expect(groups.map((optionGroup) => optionGroup.group)).toEqual(["weight", "volume"]);
    expect(flatten("g", 0.53)).toContain("cup");
  });

  it("labels both groups when there are two of them", () => {
    const labelsOf = (unit: string) =>
      unitOptions(unit, 0.53).map((optionGroup) => optionGroup.label);
    expect(labelsOf("cup")).toEqual(["Volume", "Weight"]);
    expect(labelsOf("g")).toEqual(["Weight", "Volume"]);
  });

  // The group is still offered, marked unconvertible — the dropdown disables it
  // rather than dropping it, so a cook learns the catalog has no density for
  // this food instead of being told nothing.
  it("still offers the other group with no density, marked and named", () => {
    const groups = unitOptions("cup", null);
    expect(groups[1].units).toEqual(["oz", "lb", "g", "kg"]);
    expect(groups[1].convertible).toBe(false);
    expect(groups[1].label).toBe(`Weight (${NO_DENSITY_NOTE})`);
    // The line's own group always converts.
    expect(groups[0].convertible).toBe(true);
  });

  it("treats a non-positive density as no density", () => {
    expect(unitOptions("cup", 0)[1].convertible).toBe(false);
    expect(unitOptions("cup", -1)[1].convertible).toBe(false);
    expect(unitOptions("cup", NaN)[1].convertible).toBe(false);
  });

  // A dimension can be restated in other dimensions and nothing else: the
  // dropdown must not offer to turn 2 inches of ginger into 2 grams, and a
  // density in scope must not change that — nothing converts a length.
  it("offers only length units for a length unit, density or not", () => {
    for (const density of [null, 0.95]) {
      const groups = unitOptions("inch", density);
      expect(groups).toHaveLength(1);
      expect(groups[0].units).toEqual(["mm", "cm", "inch"]);
      // One group needs no heading, so the markup stays as it was.
      expect(groups[0].label).toBeNull();
      expect(groups[0].convertible).toBe(true);
    }
  });

  it("gives an unknown unit a group of itself", () => {
    expect(unitOptions("unknown", 0.53)).toEqual([
      { group: null, label: null, units: ["unknown"], convertible: true },
    ]);
  });

  it("offers nothing for a line with no unit", () => {
    expect(unitOptions(null, 0.53)).toEqual([]);
  });
});

describe("convertAmountForDisplay", () => {
  const single = (value: number) => ({ kind: "single", value }) as const;

  // The case exists to show the recipe's own figure, so it must not go through
  // a multiply and a divide by the same constant and land back only by luck.
  it("returns the amount untouched in the unit it is already in", () => {
    const amount = single(0.25);
    expect(convertAmountForDisplay(amount, "cup", "cup", null)).toBe(amount);
    expect(convertAmountForDisplay(single(2.7), "tbsp", "tbsp", null)).toEqual(single(2.7));
  });

  it("reads a same-group conversion onto the measuring sizes, as before", () => {
    // 45 ml IS 3.0433 tbsp, and no kitchen measures that.
    expect(convertAmountForDisplay(single(45), "ml", "tbsp", null)).toEqual(single(3));
  });

  // The glyph is the whole reason the snap runs before the rounding: 1.6667
  // prints as "1⅔", where 1.7 prints as itself.
  it("keeps a cross-group reading that lands on a measuring size unrounded", () => {
    const read = convertAmountForDisplay(single(200), "g", "cup", 0.53);
    expect(read?.kind).toBe("single");
    expect(read && read.kind === "single" ? read.value : null).toBeCloseTo(1.6667, 3);
    expect(formatMeasureAmount(read!)).toBe("1⅔");
  });

  it("glance-rounds a cross-group reading in a unit with no measuring sizes", () => {
    // 1 cup of flour is 125.39 g; 1 tbsp of olive oil is 13.604 g.
    expect(convertAmountForDisplay(single(1), "cup", "g", 0.53)).toEqual(single(125));
    expect(convertAmountForDisplay(single(1), "tbsp", "g", 0.92)).toEqual(single(14));
    // Below ten it keeps one decimal: a teaspoon of cumin seed at 0.42.
    expect(convertAmountForDisplay(single(1), "tsp", "g", 0.42)).toEqual(single(2.1));
  });

  // Decision: the scoop cap governs the AUTOMATIC reading only. A unit asked
  // for by hand is answered in that unit, so 200 g of flour in tablespoons is
  // the 25½ it really is rather than a rounded 26.
  it("snaps a hand-picked cross-group reading whatever the scoop count", () => {
    expect(convertAmountForDisplay(single(200), "g", "tbsp", 0.53)).toEqual(single(25.5));
  });

  it("reads both ends of a range", () => {
    expect(convertAmountForDisplay({ kind: "range", min: 1, max: 2 }, "cup", "g", 0.53)).toEqual({
      kind: "range",
      min: 125,
      max: 251,
    });
  });

  it("declines what cannot convert, so the caller can fall back", () => {
    expect(convertAmountForDisplay(single(1), "cup", "g", null)).toBeNull();
    expect(convertAmountForDisplay(single(2), "inch", "g", 0.95)).toBeNull();
    expect(convertAmountForDisplay(single(2), "unknown", "g", 0.95)).toBeNull();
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

describe("snapToMeasuringSize", () => {
  // Every expectation here is a size a measuring set holds: a cup set carries
  // quarters, thirds, halves, two thirds and three quarters; a tablespoon comes
  // only in halves; a teaspoon in eighths, quarters, halves and three quarters.
  it("leaves 0.4 cup unread — a third is 17% less than that", () => {
    // A third of a cup is 79 ml and 0.4 cup is 95 ml. Nearest is not near.
    expect(snapToMeasuringSize(0.4, "cup")).toBeNull();
  });

  it("reads 0.7 cup as two thirds", () => {
    expect(snapToMeasuringSize(0.7, "cup")?.value).toBeCloseTo(2 / 3, 4);
  });

  it("reads a half cup as itself, at no drift", () => {
    expect(snapToMeasuringSize(0.5, "cup")).toEqual({ value: 0.5, drift: 0 });
  });

  it("reads 1.4 cup as one and a third (mixed)", () => {
    expect(snapToMeasuringSize(1.4, "cup")?.value).toBeCloseTo(4 / 3, 4);
  });

  it("reads 2.029 tbsp as a whole 2", () => {
    expect(snapToMeasuringSize(2.029, "tbsp")?.value).toBe(2);
  });

  it("reads 1.7 tbsp as one and a half, the only tablespoon size between 1 and 2", () => {
    expect(snapToMeasuringSize(1.7, "tbsp")?.value).toBe(1.5);
  });

  it("reads 2.33 tbsp as two and a half — a third of a tablespoon is not a size", () => {
    expect(snapToMeasuringSize(7 / 3, "tbsp")?.value).toBe(2.5);
  });

  it("leaves 0.8 tbsp unread — a whole one is 25% more, and nothing sits between", () => {
    expect(snapToMeasuringSize(0.8, "tbsp")).toBeNull();
  });

  it("reads 1.2 tsp as one and a quarter", () => {
    expect(snapToMeasuringSize(1.2, "tsp")?.value).toBe(1.25);
  });

  it("reads 0.12 tsp as an eighth", () => {
    // Just under the smallest size a tsp set carries, and still nearer to it
    // than to nothing — so the floor is half of an eighth, not an eighth.
    expect(snapToMeasuringSize(0.12, "tsp")?.value).toBe(0.125);
  });

  it("is a fixed point on a value already on the lattice", () => {
    // What makes repeated open/commit cycles of a displayed amount safe.
    expect(snapToMeasuringSize(3, "tbsp")).toEqual({ value: 3, drift: 0 });
    expect(snapToMeasuringSize(0.25, "tsp")).toEqual({ value: 0.25, drift: 0 });
    expect(snapToMeasuringSize(2.5, "tbsp")).toEqual({ value: 2.5, drift: 0 });
  });

  it("reports how far the size sits from the amount", () => {
    // The drift is what readAsMeasure compares across units, so it is part of
    // the contract and not an implementation detail.
    const reading = snapToMeasuringSize(140 / 236.588, "cup");
    expect(reading?.value).toBeCloseTo(2 / 3, 4);
    expect(reading?.drift).toBeCloseTo(0.1266, 4);
  });

  describe("the residue it exists to remove", () => {
    it("reads 45 ml as 3 tbsp", () => {
      expect(snapToMeasuringSize(45 / 14.7868, "tbsp")?.value).toBe(3);
    });

    it("reads 30 ml as 2 tbsp", () => {
      expect(snapToMeasuringSize(30 / 14.7868, "tbsp")?.value).toBe(2);
    });

    it("reads 37 ml as two and a half tbsp", () => {
      expect(snapToMeasuringSize(37 / 14.7868, "tbsp")?.value).toBe(2.5);
    });

    it("reads 90 ml as a third of a cup", () => {
      expect(snapToMeasuringSize(90 / 236.588, "cup")?.value).toBeCloseTo(1 / 3, 4);
    });

    it("reads 120 ml as half a cup", () => {
      expect(snapToMeasuringSize(120 / 236.588, "cup")?.value).toBe(0.5);
    });

    it("reads 100 ml as 7 tbsp", () => {
      // 6.7629 tbsp, and a whole 7 is nearer than the 6.5 below it.
      expect(snapToMeasuringSize(100 / 14.7868, "tbsp")?.value).toBe(7);
    });
  });

  describe("the amounts no measure in the drawer states", () => {
    // Past READING_TOLERANCE of its own size the number is not conversion
    // residue, so reading it as a size would overstate what the recipe says.
    // Each of these is a real stored amount from the recipe store.
    it("leaves 100 ml in cups unread rather than calling it a half", () => {
      // 0.4226 cup. A half is the nearest size and 18% more than the recipe.
      expect(snapToMeasuringSize(100 / 236.588, "cup")).toBeNull();
    });

    it("leaves 1 ml in tsp unread rather than calling it a quarter", () => {
      expect(snapToMeasuringSize(1 / 4.92892, "tsp")).toBeNull();
    });

    it("leaves a value nearer nothing than any size unread", () => {
      // 5 ml asked for in cups: 0.021, where a quarter cup is 12x the amount.
      expect(snapToMeasuringSize(5 / 236.588, "cup")).toBeNull();
      expect(snapToMeasuringSize(0.1, "cup")).toBeNull();
    });

    it("has nothing to say about 0 or a negative", () => {
      expect(snapToMeasuringSize(0, "cup")).toBeNull();
      expect(snapToMeasuringSize(-2, "cup")).toBeNull();
    });
  });

  it("reads right up to the tolerance and not past it", () => {
    // 140 ml is 0.5917 cup, 12.7% from two thirds — inside, and the only
    // cup-sized reading it has. 200 ml is 0.8453, 11.3% from three quarters.
    expect(snapToMeasuringSize(140 / 236.588, "cup")?.value).toBeCloseTo(2 / 3, 4);
    expect(snapToMeasuringSize(200 / 236.588, "cup")?.value).toBe(0.75);
    // 0.9 cup is 11% from a whole cup, so it reads as 1 cup.
    expect(snapToMeasuringSize(213 / 236.588, "cup")?.value).toBe(1);
  });

  it("has no reading in a unit a cook does not measure with", () => {
    expect(snapToMeasuringSize(90, "ml")).toBeNull();
    expect(snapToMeasuringSize(2, "oz")).toBeNull();
    expect(snapToMeasuringSize(200, "g")).toBeNull();
    expect(snapToMeasuringSize(3.38, "fl oz")).toBeNull();
    expect(snapToMeasuringSize(3.04, null)).toBeNull();
  });
});

describe("snapParsedAmount", () => {
  it("reads a single", () => {
    expect(snapParsedAmount({ kind: "single", value: 2.029 }, "tbsp")).toEqual({
      kind: "single",
      value: 2,
    });
  });

  it("reads both ends of a range", () => {
    // "3-5 tsp" read in tbsp: 1 exactly, and 1.6667 which reads as one and a half.
    const snapped = snapParsedAmount(
      { kind: "range", min: (3 * 4.92892) / 14.7868, max: (5 * 4.92892) / 14.7868 },
      "tbsp",
    );
    expect(snapped.kind).toBe("range");
    if (snapped.kind !== "range") return;
    expect(snapped.min).toBe(1);
    expect(snapped.max).toBe(1.5);
    expect(snapped.min).toBeLessThanOrEqual(snapped.max);
  });

  it("leaves an end with no reading at the amount itself", () => {
    expect(snapParsedAmount({ kind: "single", value: 0.8 }, "tbsp")).toEqual({
      kind: "single",
      value: 0.8,
    });
  });

  it("passes a range through for a unit with no lattice", () => {
    expect(snapParsedAmount({ kind: "range", min: 90.4, max: 120.7 }, "ml")).toEqual({
      kind: "range",
      min: 90.4,
      max: 120.7,
    });
  });
});

describe("readAsMeasure", () => {
  // The sauce and stir-fry lines of a metric recipe are where these amounts come
  // from — none of them is a number chosen to make a point.
  it("reads a stored ml amount in the unit whose size sits closest", () => {
    expect(readAsMeasure(15, "ml")).toEqual({ unit: "tbsp", value: 1 });
    expect(readAsMeasure(37, "ml")).toEqual({ unit: "tbsp", value: 2.5 });
    expect(readAsMeasure(45, "ml")).toEqual({ unit: "tbsp", value: 3 });
  });

  it("drops to teaspoons when the tablespoon reading is the worse one", () => {
    // 20 ml is 1.35 tbsp, and 1.5 is the only tablespoon size near it — a tenth
    // over. In teaspoons it is 4.06, which reads as 4 to within 1.4%.
    expect(readAsMeasure(20, "ml")).toEqual({ unit: "tsp", value: 4 });
  });

  it("caps the scoop count, so 140 ml is two thirds of a cup and not 9.5 tbsp", () => {
    // 9.5 tbsp is the most accurate reading 140 ml has (0.3%) and nobody counts
    // that out. Past MAX_SCOOPS the cup measure takes over, at 12.7%.
    const reading = readAsMeasure(140, "ml");
    expect(reading?.unit).toBe("cup");
    expect(reading?.value).toBeCloseTo(2 / 3, 4);
  });

  it("keeps the larger unit when two readings are the same measure", () => {
    // A quarter cup IS 4 tbsp, and half a cup IS 8 tbsp.
    expect(readAsMeasure(60, "ml")).toEqual({ unit: "cup", value: 0.25 });
    expect(readAsMeasure(120, "ml")).toEqual({ unit: "cup", value: 0.5 });
    // And read out of a recipe that stores the smaller unit: 3 tsp IS 1 tbsp.
    expect(readAsMeasure(3, "tsp")).toEqual({ unit: "tbsp", value: 1 });
    expect(readAsMeasure(16, "tbsp")).toEqual({ unit: "cup", value: 1 });
  });

  it("keeps a recipe's own figure when it already states a measure", () => {
    // Nothing drifts from itself, so a stored size wins — including one past
    // MAX_SCOOPS, and one that is no size at all.
    expect(readAsMeasure(8, "tsp")).toEqual({ unit: "tsp", value: 8 });
    expect(readAsMeasure(2.7, "tbsp")).toEqual({ unit: "tbsp", value: 2.7 });
    expect(readAsMeasure(2, "cup")).toEqual({ unit: "cup", value: 2 });
  });

  it("reads the volumes a kitchen has no measure for", () => {
    // Litres and quarts have no lattice of their own; they are read in the three
    // units that do.
    expect(readAsMeasure(1, "l")).toEqual({ unit: "cup", value: 4.25 });
    expect(readAsMeasure(1, "qt")).toEqual({ unit: "cup", value: 4 });
  });

  it("has no reading for an amount no size is near", () => {
    expect(readAsMeasure(3, "ml")).toBeNull();
    expect(readAsMeasure(1, "ml")).toBeNull();
  });

  it("has no reading for a weight or a length", () => {
    // `convert` passes a value through unchanged across groups: 454 g asked for
    // in teaspoons is 454 of them, which is why the guard is on the group.
    expect(readAsMeasure(454, "g")).toBeNull();
    expect(readAsMeasure(2, "inch")).toBeNull();
    expect(readAsMeasure(45, null)).toBeNull();
  });

  it("has no reading for 0 or a negative", () => {
    expect(readAsMeasure(0, "ml")).toBeNull();
    expect(readAsMeasure(-45, "ml")).toBeNull();
  });
});

describe("the measuring systems", () => {
  it("knows which units state an amount in metric", () => {
    for (const unit of ["ml", "l", "g", "kg", "mm", "cm"]) {
      expect(isMetricUnit(unit)).toBe(true);
    }
  });

  it("counts every other unit as US customary", () => {
    // Including the volumes with no measuring size of their own, which is why
    // the test is a lookup rather than a second list to keep in step.
    for (const unit of ["tsp", "tbsp", "cup", "fl oz", "pt", "qt", "gal", "oz", "lb", "inch"]) {
      expect(isMetricUnit(unit)).toBe(false);
    }
    expect(isMetricUnit(null)).toBe(false);
  });

  it("names the system a line is not being read in", () => {
    expect(otherSystem("ml")).toBe("imperial");
    expect(otherSystem("cup")).toBe("metric");
  });
});

describe("a tolerance a caller can widen", () => {
  it("offers a size for a hint that it refuses for a headline", () => {
    // 3 ml is 18% under half a teaspoon: too far to stand in for the recipe's
    // figure, and the only useful thing to say about 3 ml in a US kitchen.
    expect(readAsMeasure(3, "ml")).toBeNull();
    expect(readAsMeasure(3, "ml", HINT_TOLERANCE)).toEqual({ unit: "tsp", value: 0.5 });
  });

  it("reads right up to the wider bound and not past it", () => {
    // 0.8 tbsp is a quarter under a whole one, which is HINT_TOLERANCE exactly.
    expect(snapToMeasuringSize(0.8, "tbsp")).toBeNull();
    const reading = snapToMeasuringSize(0.8, "tbsp", HINT_TOLERANCE);
    expect(reading?.value).toBe(1);
    // A quarter is not representable as a drift here: 0.2/0.8 lands a bit under
    // it, which is what lets the bound be an inclusive <=.
    expect(reading?.drift).toBeCloseTo(0.25, 6);
  });

  it("widens both ends of a range", () => {
    expect(snapParsedAmount({ kind: "single", value: 0.8 }, "tbsp", HINT_TOLERANCE)).toEqual({
      kind: "single",
      value: 1,
    });
  });
});

describe("readAmountInSystem", () => {
  it("reads a metric volume onto the sizes in the drawer", () => {
    expect(readAmountInSystem({ kind: "single", value: 140 }, "ml", "imperial")).toEqual({
      unit: "cup",
      amount: { kind: "single", value: 2 / 3 },
    });
  });

  it("converts an imperial volume into metric rather than onto a size", () => {
    // Metric states an amount; it does not round it onto anything, so 2 cups is
    // 473 ml and not "about half a litre".
    expect(readAmountInSystem({ kind: "single", value: 2 }, "cup", "metric")).toEqual({
      unit: "ml",
      amount: { kind: "single", value: 473 },
    });
  });

  it("states a weight in the largest imperial unit the amount reaches", () => {
    expect(readAmountInSystem({ kind: "single", value: 454 }, "g", "imperial")).toEqual({
      unit: "lb",
      amount: { kind: "single", value: 1 },
    });
    expect(readAmountInSystem({ kind: "single", value: 340 }, "g", "imperial")).toEqual({
      unit: "oz",
      amount: { kind: "single", value: 12 },
    });
    // Below an ounce there is nothing smaller to fall to, so it stays in ounces.
    expect(readAmountInSystem({ kind: "single", value: 20 }, "g", "imperial")).toEqual({
      unit: "oz",
      amount: { kind: "single", value: 0.7 },
    });
  });

  it("promotes a metric unit once the amount reaches one of the larger", () => {
    expect(readAmountInSystem({ kind: "single", value: 1 }, "gal", "metric")).toEqual({
      unit: "l",
      amount: { kind: "single", value: 3.8 },
    });
    expect(readAmountInSystem({ kind: "single", value: 16 }, "oz", "metric")).toEqual({
      unit: "g",
      amount: { kind: "single", value: 454 },
    });
  });

  it("reads a length across the systems", () => {
    expect(readAmountInSystem({ kind: "single", value: 2 }, "inch", "metric")).toEqual({
      unit: "cm",
      amount: { kind: "single", value: 5.1 },
    });
    expect(readAmountInSystem({ kind: "single", value: 5 }, "cm", "imperial")).toEqual({
      unit: "inch",
      amount: { kind: "single", value: 2 },
    });
  });

  it("reads both ends of a range in the unit its midpoint chooses", () => {
    expect(readAmountInSystem({ kind: "range", min: 1, max: 2 }, "tsp", "metric")).toEqual({
      unit: "ml",
      amount: { kind: "range", min: 4.9, max: 9.9 },
    });
  });

  it("has nothing to read for an amount, or a unit, with no reading", () => {
    // A tenth of a millilitre is 1/50th of the smallest size a teaspoon set has.
    expect(readAmountInSystem({ kind: "single", value: 0.1 }, "ml", "imperial")).toBeNull();
    expect(readAmountInSystem({ kind: "single", value: 3 }, null, "imperial")).toBeNull();
    expect(readAmountInSystem({ kind: "single", value: 3 }, "cloves", "imperial")).toBeNull();
    expect(readAmountInSystem({ kind: "single", value: 0 }, "ml", "imperial")).toBeNull();
    expect(readAmountInSystem({ kind: "single", value: -140 }, "ml", "imperial")).toBeNull();
  });
});

describe("formatMeasure", () => {
  it("labels a size as the glyph a recipe writes", () => {
    expect(formatMeasure(1 / 8)).toBe("⅛");
    expect(formatMeasure(1 / 4)).toBe("¼");
    expect(formatMeasure(1 / 3)).toBe("⅓");
    expect(formatMeasure(1 / 2)).toBe("½");
    expect(formatMeasure(2 / 3)).toBe("⅔");
    expect(formatMeasure(3 / 4)).toBe("¾");
  });

  it("labels a mixed size with its whole part", () => {
    expect(formatMeasure(2.5)).toBe("2½");
    expect(formatMeasure(2 + 1 / 3)).toBe("2⅓");
    expect(formatMeasure(1 + 1 / 8)).toBe("1⅛");
  });

  it("labels a whole amount as the number", () => {
    expect(formatMeasure(3)).toBe("3");
    expect(formatMeasure(1)).toBe("1");
  });

  it("falls back to the decimal for a value that is not a size", () => {
    // A glyph is the claim that the number is something in a drawer, so an
    // amount with no reading must not borrow one.
    expect(formatMeasure(0.59)).toBe("0.59");
    expect(formatMeasure(6.7629)).toBe("6.76");
    expect(formatMeasure(0)).toBe("0");
    expect(formatMeasure(-0.5)).toBe("-0.5");
  });

  it("does not spell a fraction no lattice holds", () => {
    // ⅚ is a character the amount parser reads and no measuring set carries.
    expect(formatMeasure(5 / 6)).toBe("0.83");
    expect(formatMeasure(3 / 8)).toBe("0.38");
  });
});

describe("formatMeasureAmount", () => {
  it("labels a single", () => {
    expect(formatMeasureAmount({ kind: "single", value: 2 / 3 })).toBe("⅔");
  });

  it("labels both ends of a range", () => {
    expect(formatMeasureAmount({ kind: "range", min: 0.5, max: 1 })).toBe("½-1");
    expect(formatMeasureAmount({ kind: "range", min: 1, max: 2 })).toBe("1-2");
  });
});
