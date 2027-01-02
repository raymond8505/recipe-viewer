import { describe, it, expect } from "vitest";
import { readScaledLine, splitStatedEquivalent } from "@/lib/scaleReading";
import { readComputedAsMeasure } from "@/lib/units";
import { makeScaledIngredient } from "@/fixtures";

// Lines from the stored recipes that carry their own equivalent measure.
const BRISKET = "6 pounds (2.75kg) whole beef brisket (see note)";
const PASTA_SAUCE = "1 ½ cups (360g) pasta sauce";
const COTTAGE_CHEESE = "1 cup cottage cheese (220g)";
const GOAT_CHEESE = "1 (113g) log goat cheese";
const APPLE = "1 medium apple (180g)";
const PARSLEY = "1 tablespoon fresh parsley, chopped (4g), for garnish (optional)";

describe("splitStatedEquivalent", () => {
  it.each([
    [BRISKET, { amount: { kind: "single", value: 2.75 }, unit: "kg" }, "whole beef brisket (see note)"],
    [COTTAGE_CHEESE, { amount: { kind: "single", value: 220 }, unit: "g" }, "cottage cheese"],
    [APPLE, { amount: { kind: "single", value: 180 }, unit: "g" }, "medium apple"],
    [PARSLEY, { amount: { kind: "single", value: 4 }, unit: "g" }, "fresh parsley, chopped, for garnish (optional)"],
  ])("lifts the equivalent out of %j", (text, equivalent, rest) => {
    expect(splitStatedEquivalent(makeScaledIngredient(text))).toEqual({ equivalent, rest });
  });

  it("leaves one item's size after a bare count where it is", () => {
    expect(splitStatedEquivalent(makeScaledIngredient(GOAT_CHEESE))).toEqual({
      equivalent: null,
      rest: "(113g) log goat cheese",
    });
  });

  it.each(["1 cup shredded cheese (cheddar, mozzarella, or blend)", "2 eggs (about 100g)"])(
    "takes a parenthetical of words for words: %j",
    (text) => {
      expect(splitStatedEquivalent(makeScaledIngredient(text)).equivalent).toBeNull();
    },
  );
});

describe("readComputedAsMeasure", () => {
  it("reads a scaled cup figure in the measure nearest it", () => {
    expect(readComputedAsMeasure(4 / 9, "cup")).toEqual({ unit: "tbsp", value: 7 });
    expect(readComputedAsMeasure(1.3, "cup")).toEqual({ unit: "cup", value: 4 / 3 });
  });
});

describe("readScaledLine — rounded", () => {
  it("scales the recipe's own equivalent instead of keeping it beside ours", () => {
    const line = readScaledLine(makeScaledIngredient(BRISKET, 2 / 3), "rounded");
    expect(line.text).toBe("4 lb (1.8 kg) whole beef brisket (see note)");
    expect(line.note).toBeUndefined();
  });

  it("shows the recipe's own equivalent at its own amounts", () => {
    expect(readScaledLine(makeScaledIngredient(COTTAGE_CHEESE), "rounded").text).toBe(
      "1 cup (220 g) cottage cheese",
    );
  });

  it("reads a scaled cup figure as the measure it suits, and notes the exact one", () => {
    const line = readScaledLine(makeScaledIngredient("2/3 cup sugar", 2 / 3), "rounded");
    expect(line.text).toBe("7 tbsp (≈ 105 ml) sugar");
    expect(line.note).toBe("rounded from 0.444 cup");
  });

  it("rounds onto the cup's own sizes when they are nearest", () => {
    const line = readScaledLine(makeScaledIngredient("1 cup milk", 1.3), "rounded");
    expect(line.reading?.amountText).toBe("1⅓");
    expect(line.note).toBe("rounded from 1.3 cup");
  });

  it("notes nothing when the scaled amount lands on a size", () => {
    expect(readScaledLine(makeScaledIngredient("1 cup milk", 1.5), "rounded").note).toBeUndefined();
  });

  it("scales and rounds an equivalent that is itself a volume", () => {
    // 1½ cups doubled is 3 cups; its stated 360 g doubles with it.
    expect(readScaledLine(makeScaledIngredient(PASTA_SAUCE, 2), "rounded").text).toBe(
      "3 cup (720 g) pasta sauce",
    );
  });

  it.each([
    ["5 garlic cloves", 2.1134, "10.567", "11"],
    ["2 ripe mangoes", 2.1134, "4.227", "4"],
    ["1 medium onion", 1.3, "1.3", "1½"],
    ["1 egg", 0.2, "0.2", "½"],
  ])("rounds the count in %j to a half below 10, a whole from 10", (text, scale, exact, rounded) => {
    const line = readScaledLine(makeScaledIngredient(text, scale), "rounded");
    expect(line.reading?.amountText).toBe(rounded);
    expect(line.note).toBe(`rounded from ${exact}`);
  });

  it("rounds a weight with no measuring sizes the way it is read", () => {
    expect(readScaledLine(makeScaledIngredient("1 lb ground chicken", 1.37), "rounded")).toMatchObject({
      reading: { amountText: "1.4", unit: "lb" },
      note: "rounded from 1.37 lb",
    });
  });

  it("keeps a range in its unit, rounding each end", () => {
    const line = readScaledLine(makeScaledIngredient("2–3 scotch bonnets", 2.1134), "rounded");
    expect(line.reading?.amountText).toBe("4-6½");
  });

  it("leaves a line with no amount as its text", () => {
    expect(readScaledLine(makeScaledIngredient("salt to taste", 2), "rounded")).toEqual({
      text: "salt to taste",
      reading: null,
    });
  });
});

describe("readScaledLine — exact", () => {
  it("states the amount in the line's unit, unrounded, with no conversion", () => {
    const line = readScaledLine(makeScaledIngredient("2/3 cup sugar", 2 / 3), "exact");
    expect(line.text).toBe("0.444 cup sugar");
    expect(line.reading?.amount).toEqual({ kind: "single", value: 4 / 9 });
    expect(line.note).toBeUndefined();
  });

  it("scales the recipe's own equivalent exactly", () => {
    expect(readScaledLine(makeScaledIngredient(BRISKET, 2 / 3), "exact").text).toBe(
      "4 lb (1.833 kg) whole beef brisket (see note)",
    );
  });

  it("leaves one item's size alone while the count scales", () => {
    expect(readScaledLine(makeScaledIngredient(GOAT_CHEESE, 2), "exact").text).toBe(
      "2 (113g) log goat cheese",
    );
  });
});
