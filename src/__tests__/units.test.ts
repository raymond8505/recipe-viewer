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
