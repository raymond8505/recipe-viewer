import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import IngredientItem from "@/components/IngredientItem";
import { ingredientFixtures, makeScaledIngredient as makeIngredient } from "@/fixtures";
import { NO_DENSITY_NOTE } from "@/lib/units";

// Real catalog rows, for the lines that must carry a density: USDA-derived
// 0.53 g/ml for flour and 0.92 for olive oil, and the deliberate null on onion.
const [, flour, oliveOil, , onion] = ingredientFixtures;

describe("IngredientItem — rendering", () => {
  it("renders amount and rest for unit-less ingredients", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("3 large eggs")} />);
    expect(container.textContent).toContain("3");
    expect(container.textContent).toContain("large eggs");
  });

  it("renders plain text for ingredients with no amount", () => {
    render(<IngredientItem ingredient={makeIngredient("salt and pepper to taste")} />);
    expect(screen.getByText("salt and pepper to taste")).toBeTruthy();
  });

  it("renders amount and unit select for convertable ingredient", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("2 cups flour")} />);
    expect(container.textContent).toContain("2");
    expect(container.textContent).toContain("flour");
    const select = screen.getByRole("combobox", { name: "unit" });
    expect((select as HTMLSelectElement).value).toBe("cup");
  });

  it("converts amount when unit changes", () => {
    render(<IngredientItem ingredient={makeIngredient("1 tbsp butter")} />);
    const select = screen.getByRole("combobox", { name: "unit" });
    fireEvent.change(select, { target: { value: "tsp" } });
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("labels a fractional amount with the glyph a recipe writes", () => {
    // Half a cup is a size the drawer holds, so the line says so.
    const { container } = render(<IngredientItem ingredient={makeIngredient("1/2 cup milk")} />);
    expect(container.textContent).toContain("½");
    expect(container.textContent).not.toContain("0.5");
  });

  it("includes all volume units as options", () => {
    render(<IngredientItem ingredient={makeIngredient("1 cup water")} />);
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toContain("tsp");
    expect(values).toContain("tbsp");
    expect(values).toContain("cup");
    expect(values).toContain("ml");
    expect(values).toContain("l");
  });

  it("includes all weight units as options for weight ingredients", () => {
    render(<IngredientItem ingredient={makeIngredient("200 g butter")} />);
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toContain("oz");
    expect(values).toContain("lb");
    expect(values).toContain("g");
    expect(values).toContain("kg");
  });

  it("renders rest text after the unit", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("1 tsp vanilla extract")} />);
    expect(container.textContent).toContain("vanilla extract");
  });

  it("renders ingredient with no rest text", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("1 cup")} />);
    expect(container.textContent).not.toContain("undefined");
    expect(container.textContent).not.toContain("null");
  });

  it("renders range amounts with hyphen", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("3-5 cloves garlic")} />);
    expect(container.textContent).toContain("3-5");
    expect(container.textContent).toContain("cloves garlic");
  });
});

describe("IngredientItem — reading an amount as a measure", () => {
  it("reads 90 ml as 6 tbsp rather than the third of a cup it also rounds to", () => {
    // 90 ml is 6.09 tbsp and 0.3804 cup. Six tablespoons is 1.4% under the
    // recipe; a third of a cup is 12.4% under it, so the smaller unit wins.
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("90 ml distilled white vinegar")} />,
    );
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    expect(select.value).toBe("tbsp");
    expect(container.textContent).toContain("6");
    expect(container.textContent).not.toContain("6.09");
  });

  it("reads 30 ml as a whole 2 tbsp", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("30 ml vinegar")} />);
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    expect(select.value).toBe("tbsp");
    // 30 ml is 2.0288 tbsp — the residue is not an amount anyone measures.
    expect(container.textContent).toContain("2");
    expect(container.textContent).not.toContain("2.03");
  });

  it("reads 45 ml as 3 tbsp", () => {
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("45 ml olive oil")} />,
    );
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    expect(select.value).toBe("tbsp");
    expect(container.textContent).not.toContain("3.04");
    expect(container.textContent).toContain("3");
  });

  it("reads 120 ml as half a cup", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("120 ml water")} />);
    expect(container.textContent).toContain("½");
    expect(container.textContent).not.toContain("0.51");
  });

  it("reads a small volume in teaspoons", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("5 ml extract")} />);
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    expect(select.value).toBe("tsp");
    // 5 ml is 1.0144 tsp.
    expect(container.textContent).toContain("1");
    expect(container.textContent).not.toContain("1.01");
  });

  it("leaves an amount shown in its stored unit alone", () => {
    // No conversion happened, so there is no residue to remove and the amount
    // is the recipe's own. A quarter teaspoon is a size, so it is labelled one.
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("¼ tsp everything bagel seasoning")} />,
    );
    expect(container.textContent).toContain("¼");
    expect(container.textContent).not.toContain("0.3");
  });

  it("pre-fills the edit input with 0.25 for a quarter teaspoon", () => {
    render(
      <IngredientItem
        ingredient={makeIngredient("¼ tsp everything bagel seasoning")}
        onAnchor={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("0.25");
  });

  it("reveals the exact stored amount when the stored unit is picked", () => {
    // The escape hatch that makes a reading safe to offer at all: 90 ml reads
    // as 6 tbsp by default, and asking for ml gives back the 90.
    const { container } = render(<IngredientItem ingredient={makeIngredient("90 ml vinegar")} />);
    const select = screen.getByRole("combobox", { name: "unit" });
    fireEvent.change(select, { target: { value: "ml" } });
    expect(container.textContent).toContain("90");
    expect(container.textContent).not.toContain("0.33");
  });

  it("snaps both ends of a range the user converts", () => {
    // Ranges keep their source unit by default, so a converted range only
    // arises from the dropdown. 3 tsp is 1 tbsp exactly; 5 tsp is 1.6667, and
    // halves are the only sizes a tablespoon comes in.
    const { container } = render(<IngredientItem ingredient={makeIngredient("3-5 tsp salt")} />);
    fireEvent.change(screen.getByRole("combobox", { name: "unit" }), {
      target: { value: "tbsp" },
    });
    expect(container.textContent).toContain("1-1½");
  });

  it("keeps a range in its source unit", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("1-2 tsp salt")} />);
    expect(container.textContent).toContain("1-2");
  });

  it("shows the stored amount beside a converted reading", () => {
    // What makes a snapped reading safe: the figure it stands for is on the
    // line. 45 ml reads as 3 tbsp, and the 45 ml is still there to be seen.
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("45 ml olive oil")} />,
    );
    expect(container.textContent).toContain("(45 ml)");
  });

  it("shows the stored amount scaled, not the recipe's original", () => {
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("45 ml olive oil", 2)} />,
    );
    expect(container.textContent).toContain("(90 ml)");
  });

  it("hints the metric when the line is read in the unit the recipe stores", () => {
    // Nothing to repeat — the headline IS the recipe's figure — so the hint
    // crosses to the other system instead. 2 cups is 473.18 ml, read at a glance.
    const { container } = render(<IngredientItem ingredient={makeIngredient("2 cups flour")} />);
    expect(container.textContent).toContain("473 ml");
    expect(container.textContent).toContain("≈");
  });

  it("hints the closest imperial when a metric line is read in metric", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("140 ml water")} />);
    // ⅔ cup is the headline, so the hint is the stored figure and exact.
    expect(container.textContent).toContain("(140 ml)");
    expect(container.textContent).not.toContain("≈");
    fireEvent.change(screen.getByRole("combobox", { name: "unit" }), { target: { value: "ml" } });
    // Asking for ml makes 140 the headline, and the reading becomes the hint.
    expect(container.textContent).toContain("⅔ cup");
    expect(container.textContent).toContain("≈");
  });

  it("hints a weight across the systems too", () => {
    // A pound is the largest imperial unit 454 g reaches; 340 g stays in ounces.
    const { container, unmount } = render(
      <IngredientItem ingredient={makeIngredient("454 g chicken")} />,
    );
    expect(container.textContent).toContain("1 lb");
    unmount();
    const second = render(<IngredientItem ingredient={makeIngredient("340 g broccoli")} />);
    expect(second.container.textContent).toContain("12 oz");
  });

  it("drops the stored amount once the stored unit is picked", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("90 ml vinegar")} />);
    expect(container.textContent).toContain("(90 ml)");
    fireEvent.change(screen.getByRole("combobox", { name: "unit" }), {
      target: { value: "ml" },
    });
    expect(container.textContent).not.toContain("(90 ml)");
  });

  it("reads 100 ml as 7 tbsp, where the nearest cup size is 18% out", () => {
    // 6.76 tbsp, nearer a whole 7 than the 6.5 below it: 3.5% over the recipe,
    // against the 18% a half cup would claim.
    const { container } = render(<IngredientItem ingredient={makeIngredient("100 ml stock")} />);
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    expect(select.value).toBe("tbsp");
    expect(container.textContent).toContain("7");
    expect(container.textContent).toContain("(100 ml)");
  });

  it("keeps the recipe's unit for an amount no measure is near, and hints it", () => {
    // 3 ml is 0.61 tsp, and half a teaspoon — the nearest size in the drawer —
    // is 18% less. Too far to stand in for the recipe's figure (READING_TOLERANCE)
    // and the only useful thing to say about 3 ml in a US kitchen, so it is the
    // hint rather than the headline, inside HINT_TOLERANCE.
    const { container } = render(<IngredientItem ingredient={makeIngredient("3 ml vanilla")} />);
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    expect(select.value).toBe("ml");
    expect(container.textContent).toContain("3");
    expect(container.textContent).toContain("≈");
    expect(container.textContent).toContain("½ tsp");
  });

  it("labels the reading with a glyph and seeds the editor with its decimal", () => {
    // The two halves of one rule: ⅔ is what a cook reads, 0.67 is what a text
    // input is for. 140 ml is 0.5917 cup, which reads as two thirds.
    render(<IngredientItem ingredient={makeIngredient("140 ml water")} onAnchor={vi.fn()} />);
    const amount = screen.getByRole("button", { name: /edit amount/i });
    expect(amount.textContent).toBe("⅔");
    fireEvent.click(amount);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("0.67");
  });

  it("marks a hint approximate only where it is a conversion", () => {
    // The recipe's own figure is what the recipe says, so it carries no sign.
    // Each of these reads in a unit the recipe does not use, which is what puts
    // the stored figure in the hint.
    for (const line of ["90 ml vinegar", "45 ml olive oil", "20 ml rice vinegar"]) {
      const { container, unmount } = render(
        <IngredientItem ingredient={makeIngredient(line)} />,
      );
      expect(container.textContent).toContain("(");
      expect(container.textContent).not.toContain("≈");
      unmount();
    }
  });

  it("says the approximate sign out loud for a screen reader", () => {
    // ≈ is not announced at default verbosity, and a hint that reads as exact
    // is worse than no hint.
    const { container } = render(<IngredientItem ingredient={makeIngredient("2 cups flour")} />);
    expect(container.querySelector(".sr-only")?.textContent).toContain("about");
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toContain("≈");
  });

  it("does not snap a unit a cook does not measure in fractions", () => {
    // 500 g asked for in lb is 1.1 lb, and 1.1 lb is a real answer — there is no
    // lattice of pound fractions to round it onto.
    const { container } = render(<IngredientItem ingredient={makeIngredient("500 g flour")} />);
    fireEvent.change(screen.getByRole("combobox", { name: "unit" }), {
      target: { value: "lb" },
    });
    expect(container.textContent).toContain("1.1");
  });
});

describe("IngredientItem — scaling", () => {
  it("doubles the displayed amount when scaled 2x", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("1 cup flour", 2)} />);
    expect(container.textContent).toContain("2");
  });

  it("halves the displayed amount when scaled 0.5x", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("2 cups flour", 0.5)} />);
    expect(container.textContent).toContain("1");
  });

  it("labels a scaled fractional amount with its glyph", () => {
    // 1 cup × 0.5 = half a cup, which is a size and so reads as one.
    const { container } = render(<IngredientItem ingredient={makeIngredient("1 cup milk", 0.5)} />);
    expect(container.textContent).toContain("½");
  });

  it("scales both ends of a range", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("3-5 cloves garlic", 2)} />);
    expect(container.textContent).toContain("6-10");
  });
});

describe("IngredientItem — anchor (editing)", () => {
  it("amount is clickable when onAnchor is provided", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    expect(screen.getByRole("button", { name: /edit amount/i })).toBeTruthy();
  });

  it("does not show editable amount when onAnchor is not provided", () => {
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} />);
    expect(screen.queryByRole("button", { name: /edit amount/i })).toBeNull();
  });

  it("shows input on amount click and calls onAnchor on Enter", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "4" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).toHaveBeenCalledWith(4);
  });

  it("accepts ASCII fraction input '1/2'", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("1 cup milk")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "1/2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).toHaveBeenCalledWith(0.5);
  });

  it("accepts unicode fraction input '½'", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("1 cup milk")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "½" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).toHaveBeenCalledWith(0.5);
  });

  it("accepts unicode mixed input '1½'", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("1 cup milk")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "1½" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).toHaveBeenCalledWith(1.5);
  });

  // The anchor commits a single scale multiplier, so range input ("1-3") is
  // never a valid edit — regardless of whether the source ingredient parses
  // as a single value or a range.
  it("rejects range input (anchor accepts a single value only)", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "1-3" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("passes anchor amount in BASE unit when display unit was changed", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("1 cup water")} onAnchor={onAnchor} />);
    const select = screen.getByRole("combobox", { name: "unit" });
    fireEvent.change(select, { target: { value: "tsp" } });
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    // 1 cup = ~48 tsp; type 96 (double) → onAnchor receives 2 (cups)
    fireEvent.change(input, { target: { value: "96" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).toHaveBeenCalledWith(expect.closeTo(2, 0));
  });

  it("pre-fills the edit input with the midpoint when source is a range", () => {
    // "3-5 cloves" displays as range; clicking edit opens the input with "4"
    // (midpoint) — not "3-5", which commitEdit would silently reject.
    render(
      <IngredientItem
        ingredient={makeIngredient("3-5 cloves garlic")}
        onAnchor={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("4");
  });

  it("pre-fills the edit input with the midpoint of the SCALED range", () => {
    // "3-5" at 2× → displayed "6-10"; pre-fill midpoint = 8.
    render(
      <IngredientItem
        ingredient={makeIngredient("3-5 cloves garlic", 2)}
        onAnchor={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("8");
  });

  it("cancels edit on Escape without calling onAnchor", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(onAnchor).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /edit amount/i })).toBeTruthy();
  });

  it("amount click does not bubble to parent when onAnchor is provided", () => {
    const parentClick = vi.fn();
    const onAnchor = vi.fn();
    render(
      <div onClick={parentClick}>
        <IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    expect(parentClick).not.toHaveBeenCalled();
  });
});

// onAnchor re-derives the whole recipe's ingredient scale, and the edit input is
// seeded from the ROUNDED display string, so a commit of a value the user never
// touched would rescale every other line by the rounding error. These lock the
// no-op, which is what lets the display round for legibility.
describe("IngredientItem — committing an untouched amount", () => {
  it("does not anchor when Enter is pressed without typing", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("does not anchor when the input blurs without typing", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    fireEvent.blur(screen.getByRole("textbox"));
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("does not anchor a quarter teaspoon committed unchanged", () => {
    // A quarter is the amount most exposed to this: its pre-fill is short
    // enough that an unchanged commit looks harmless, while the relative error
    // of mis-rounding it is the largest. The guard — not the number of digits
    // on display — is what holds the recipe scale still here.
    const onAnchor = vi.fn();
    render(
      <IngredientItem
        ingredient={makeIngredient("¼ tsp everything bagel seasoning")}
        onAnchor={onAnchor}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("treats a whitespace-only change as untouched", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: " 2 " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("still anchors a genuine change", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).toHaveBeenCalledWith(3);
  });

  it("discards an edited value on Escape", () => {
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onAnchor).not.toHaveBeenCalled();
  });

  it("anchors again on the edit after an escaped one", () => {
    // Escape latches "do not commit" to survive the blur its own unmount fires;
    // re-opening the editor has to clear that latch.
    const onAnchor = vi.fn();
    render(<IngredientItem ingredient={makeIngredient("2 cups flour")} onAnchor={onAnchor} />);
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAnchor).toHaveBeenCalledWith(5);
  });

  // The one case where committing the pre-filled value MUST still anchor:
  // anchorIngredientAmount records a rangeAnchor even at unchanged scale, and
  // that write is how a range collapses to its midpoint.
  it("still collapses an un-anchored range committed at its midpoint", () => {
    const onAnchor = vi.fn();
    render(
      <IngredientItem ingredient={makeIngredient("3-5 cloves garlic")} onAnchor={onAnchor} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onAnchor).toHaveBeenCalledWith(4);
  });
});

describe("IngredientItem — restating a line across the density boundary", () => {
  const unitSelect = () => screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
  const optionValues = () => Array.from(unitSelect().options).map((o) => o.value);
  const labelsOf = (container: HTMLElement) =>
    Array.from(container.querySelectorAll("optgroup")).map((g) => g.label);

  it("offers the other group, the line's own group first", () => {
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("2 cups flour", 1, flour)} />,
    );
    expect(optionValues()).toEqual([
      "tsp", "tbsp", "cup", "fl oz", "pt", "qt", "gal", "ml", "l",
      "oz", "lb", "g", "kg",
    ]);
    expect(labelsOf(container)).toEqual(["Volume", "Weight"]);
  });

  it("offers the volumes to a weight line, its own group first", () => {
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("200 g flour", 1, flour)} />,
    );
    expect(optionValues().slice(0, 5)).toEqual(["oz", "lb", "g", "kg", "tsp"]);
    expect(labelsOf(container)).toEqual(["Weight", "Volume"]);
  });

  it("converts a volume to a weight through the density", () => {
    // 2 cups of flour at 0.53 g/ml is 250.78 g, read at a glance as 251.
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("2 cups flour", 1, flour)} />,
    );
    fireEvent.change(unitSelect(), { target: { value: "g" } });
    expect(container.textContent).toContain("251");
    // The recipe's own figure stays on the line, exact and unmarked — it is
    // what makes a density-derived headline safe to show.
    expect(container.textContent).toContain("(2 cup)");
    expect(container.textContent).not.toContain("≈");
  });

  it("reads a weight onto a measuring size, glyph and all", () => {
    // 200 g of flour is 1.5951 cup, whose nearest size in the drawer is 1⅔.
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("200 g flour", 1, flour)} />,
    );
    fireEvent.change(unitSelect(), { target: { value: "cup" } });
    expect(container.textContent).toContain("1⅔");
    expect(container.textContent).not.toContain("1.7");
    expect(container.textContent).toContain("(200 g)");
  });

  it("glance-rounds a reading in a unit with no measuring sizes", () => {
    // A tablespoon of olive oil is 13.604 g, and the line says 14.
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("1 tbsp olive oil", 1, oliveOil)} />,
    );
    fireEvent.change(unitSelect(), { target: { value: "g" } });
    expect(container.textContent).toContain("14");
    expect(container.textContent).not.toContain("13.6");
  });

  it("disables the other group, and names why, when the catalog has no density", () => {
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("1 cup onion, diced", 1, onion)} />,
    );
    expect(labelsOf(container)).toEqual(["Volume", `Weight (${NO_DENSITY_NOTE})`]);
    const byValue = new Map(Array.from(unitSelect().options).map((o) => [o.value, o.disabled]));
    expect(byValue.get("cup")).toBe(false);
    expect(byValue.get("g")).toBe(true);
    expect(byValue.get("kg")).toBe(true);
  });

  it("disables the other group for a line with no catalog row at all", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("2 cups flour")} />);
    expect(labelsOf(container)).toEqual(["Volume", `Weight (${NO_DENSITY_NOTE})`]);
  });

  // A dimension states the size of one object, and no density says what a piece
  // that big weighs. The dropdown must never offer to turn 2 inches of ginger
  // into 2 grams — not even for a food whose density is known.
  it("offers a length line nothing but lengths, density or not", () => {
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("2-inch piece ginger", 1, flour)} />,
    );
    expect(optionValues()).toEqual(["mm", "cm", "inch"]);
    // One group on offer needs no heading, so the markup is what it always was.
    expect(labelsOf(container)).toEqual([]);
  });

  it("anchors in the recipe's own unit after a cross-group edit", () => {
    const onAnchor = vi.fn();
    render(
      <IngredientItem ingredient={makeIngredient("2 cups flour", 1, flour)} onAnchor={onAnchor} />,
    );
    fireEvent.change(unitSelect(), { target: { value: "g" } });
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "500" } });
    fireEvent.keyDown(input, { key: "Enter" });
    // 500 g of flour is 3.986 cups, and the recipe's scale is derived from that.
    expect(onAnchor).toHaveBeenCalledTimes(1);
    expect(onAnchor.mock.calls[0][0]).toBeCloseTo(3.986, 2);
  });

  // The displayed figure is rounded harder across the boundary than within it,
  // so the untouched-commit guard is what stops reopening the editor on 14 g
  // from rescaling every line in the recipe by the 2.9% it rounded away.
  it("commits nothing from an untouched cross-group amount", () => {
    const onAnchor = vi.fn();
    render(
      <IngredientItem
        ingredient={makeIngredient("1 tbsp olive oil", 1, oliveOil)}
        onAnchor={onAnchor}
      />,
    );
    fireEvent.change(unitSelect(), { target: { value: "g" } });
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onAnchor).not.toHaveBeenCalled();
  });

  // fireEvent.change goes straight past `disabled`, which is also how a stale
  // sticky pick arrives in real use: IngredientGroup keys rows by id, so a line
  // switched to grams and then reworded keeps a pick its new unit cannot reach.
  // The line falls back to the unit the recipe states.
  it("falls back to the recipe's own unit when the pick cannot convert", () => {
    const onAnchor = vi.fn();
    render(
      <IngredientItem
        ingredient={makeIngredient("1 cup onion, diced", 1, onion)}
        onAnchor={onAnchor}
      />,
    );
    fireEvent.change(unitSelect(), { target: { value: "g" } });
    expect(unitSelect().value).toBe("cup");
    fireEvent.click(screen.getByRole("button", { name: /edit amount/i }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    // Still the recipe's unit, so the typed 2 is 2 cups and anchors normally.
    expect(onAnchor).toHaveBeenCalledWith(2);
  });

  // The two assertions guarding the obvious future "improvement": with a
  // density in scope, dropping readAsMeasure's volume-only guard would render
  // "454 g lean ground chicken" as "2 cup" by default.
  it("leaves the default reading where it was, density or no density", () => {
    const weight = render(<IngredientItem ingredient={makeIngredient("200 g flour", 1, flour)} />);
    expect(unitSelect().value).toBe("g");
    expect(weight.container.textContent).toContain("200");
    weight.unmount();

    // A volume still auto-reads onto the measuring sizes, not into grams:
    // 45 ml is 3.0433 tbsp, which reads as 3 tbsp.
    render(<IngredientItem ingredient={makeIngredient("45 ml milk", 1, flour)} />);
    expect(unitSelect().value).toBe("tbsp");
  });
});
