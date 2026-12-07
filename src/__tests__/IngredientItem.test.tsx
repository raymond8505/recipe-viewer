import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import IngredientItem from "@/components/IngredientItem";
import { makeScaledIngredient as makeIngredient } from "@/fixtures";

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

  it("shows fractional amounts as 1-decimal values", () => {
    // 1/2 cup = 118.3 ml > 60 → threshold default is cups; renders as "0.5"
    const { container } = render(<IngredientItem ingredient={makeIngredient("1/2 cup milk")} />);
    expect(container.textContent).toContain("0.5");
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
    expect(values).not.toContain("cup");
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

describe("IngredientItem — threshold-default unit and snapping", () => {
  it("promotes 90 ml to cup and reads it as a third", () => {
    // 90 ml > 60 ml → threshold default is cup. 90 ml is 0.3804 cup, whose
    // nearest cooking fraction is a third.
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("90 ml distilled white vinegar")} />,
    );
    expect(container.textContent).toContain("0.33");
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    expect(select.value).toBe("cup");
  });

  it("promotes 30 ml to tbsp and reads it as a whole 2", () => {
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
    expect(container.textContent).toContain("0.5");
    expect(container.textContent).not.toContain("0.51");
  });

  it("uses tsp for small volumes (< 7 ml)", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("5 ml extract")} />);
    const select = screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
    expect(select.value).toBe("tsp");
    // 5 ml is 1.0144 tsp.
    expect(container.textContent).toContain("1");
    expect(container.textContent).not.toContain("1.01");
  });

  it("leaves an amount shown in its stored unit alone", () => {
    // No conversion happened, so there is no residue to remove and the digits
    // are the recipe's own. 2 dp is what keeps the quarter a quarter.
    const { container } = render(
      <IngredientItem ingredient={makeIngredient("¼ tsp everything bagel seasoning")} />,
    );
    expect(container.textContent).toContain("0.25");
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
    // The escape hatch that makes snapping safe to do without a tolerance:
    // 90 ml reads as a third of a cup by default, and asking for ml gives 90.
    const { container } = render(<IngredientItem ingredient={makeIngredient("90 ml vinegar")} />);
    const select = screen.getByRole("combobox", { name: "unit" });
    fireEvent.change(select, { target: { value: "ml" } });
    expect(container.textContent).toContain("90");
    expect(container.textContent).not.toContain("0.33");
  });

  it("snaps both ends of a range the user converts", () => {
    // Ranges keep their source unit by default, so a converted range only
    // arises from the dropdown. 3 tsp is 1 tbsp exactly; 5 tsp is 1.6667.
    const { container } = render(<IngredientItem ingredient={makeIngredient("3-5 tsp salt")} />);
    fireEvent.change(screen.getByRole("combobox", { name: "unit" }), {
      target: { value: "tbsp" },
    });
    expect(container.textContent).toContain("1-1.67");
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

  it("omits the stored amount when it is already the number on display", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("2 cups flour")} />);
    expect(container.textContent).not.toContain("(");
  });

  it("drops the stored amount once the stored unit is picked", () => {
    const { container } = render(<IngredientItem ingredient={makeIngredient("90 ml vinegar")} />);
    expect(container.textContent).toContain("(90 ml)");
    fireEvent.change(screen.getByRole("combobox", { name: "unit" }), {
      target: { value: "ml" },
    });
    expect(container.textContent).not.toContain("(90 ml)");
  });

  it("leaves an amount the fractions cannot describe unsnapped, with its figure", () => {
    // 100 ml is 0.4226 cup. A half is the nearest fraction and 18% more than
    // the recipe says, so the reading stays as it is.
    const { container } = render(<IngredientItem ingredient={makeIngredient("100 ml stock")} />);
    expect(container.textContent).toContain("0.42");
    expect(container.textContent).toContain("(100 ml)");
  });

  it("never renders an approximation hint", () => {
    // The displayed number is itself the nearest cooking fraction, so there is
    // nothing for a glyph beside it to add.
    for (const line of ["90 ml vinegar", "200 g butter", "1-2 tsp salt", "2 cups flour"]) {
      const { container, unmount } = render(
        <IngredientItem ingredient={makeIngredient(line)} />,
      );
      expect(container.textContent).not.toContain("≈");
      unmount();
    }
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

  it("shows scaled fractional amount as 1-decimal value", () => {
    // 1 cup × 0.5 = 0.5 cup = 118.3 ml → threshold cups → "0.5"
    const { container } = render(<IngredientItem ingredient={makeIngredient("1 cup milk", 0.5)} />);
    expect(container.textContent).toContain("0.5");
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
