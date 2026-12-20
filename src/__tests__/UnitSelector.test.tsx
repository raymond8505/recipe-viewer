import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import UnitSelector from "@/components/UnitSelector";
// Real catalog rows: USDA-derived 0.53 g/ml for flour, and the deliberate null
// on onion.
import { flourRowFixture, yellowOnionRowFixture } from "@/fixtures";
import { NO_DENSITY_NOTE } from "@/lib/units";

const unitSelect = () => screen.getByRole("combobox", { name: "unit" }) as HTMLSelectElement;
const optionValues = () => Array.from(unitSelect().options).map((option) => option.value);
const labelsOf = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("optgroup")).map((optgroup) => optgroup.label);

describe("UnitSelector — the units on offer", () => {
  it("includes all volume units as options", () => {
    render(<UnitSelector unit="cup" densityGPerMl={null} value="cup" onChange={vi.fn()} />);
    const values = optionValues();
    expect(values).toContain("tsp");
    expect(values).toContain("tbsp");
    expect(values).toContain("cup");
    expect(values).toContain("ml");
    expect(values).toContain("l");
  });

  it("includes all weight units as options for a weight line", () => {
    render(<UnitSelector unit="g" densityGPerMl={null} value="g" onChange={vi.fn()} />);
    const values = optionValues();
    expect(values).toContain("oz");
    expect(values).toContain("lb");
    expect(values).toContain("g");
    expect(values).toContain("kg");
  });

  it("offers the other group, the line's own group first", () => {
    const { container } = render(
      <UnitSelector unit="cup" densityGPerMl={flourRowFixture.density_g_per_ml} value="cup" onChange={vi.fn()} />,
    );
    expect(optionValues()).toEqual([
      "tsp", "tbsp", "cup", "fl oz", "pt", "qt", "gal", "ml", "l",
      "oz", "lb", "g", "kg",
    ]);
    expect(labelsOf(container)).toEqual(["Volume", "Weight"]);
  });

  it("offers the volumes to a weight line, its own group first", () => {
    const { container } = render(
      <UnitSelector unit="g" densityGPerMl={flourRowFixture.density_g_per_ml} value="g" onChange={vi.fn()} />,
    );
    expect(optionValues().slice(0, 5)).toEqual(["oz", "lb", "g", "kg", "tsp"]);
    expect(labelsOf(container)).toEqual(["Weight", "Volume"]);
  });

  it("disables the other group, and names why, when the catalog has no density", () => {
    const { container } = render(
      <UnitSelector unit="cup" densityGPerMl={yellowOnionRowFixture.density_g_per_ml} value="cup" onChange={vi.fn()} />,
    );
    expect(labelsOf(container)).toEqual(["Volume", `Weight (${NO_DENSITY_NOTE})`]);
    const byValue = new Map(Array.from(unitSelect().options).map((option) => [option.value, option.disabled]));
    expect(byValue.get("cup")).toBe(false);
    expect(byValue.get("g")).toBe(true);
    expect(byValue.get("kg")).toBe(true);
  });

  it("disables the other group for a line with no catalog row at all", () => {
    const { container } = render(
      <UnitSelector unit="cup" densityGPerMl={null} value="cup" onChange={vi.fn()} />,
    );
    expect(labelsOf(container)).toEqual(["Volume", `Weight (${NO_DENSITY_NOTE})`]);
  });

  // A dimension states the size of one object, and no density says what a piece
  // that big weighs. The dropdown must never offer to turn 2 inches of ginger
  // into 2 grams — not even for a food whose density is known.
  it("offers a length line nothing but lengths, density or not", () => {
    const { container } = render(
      <UnitSelector unit="inch" densityGPerMl={flourRowFixture.density_g_per_ml} value="inch" onChange={vi.fn()} />,
    );
    expect(optionValues()).toEqual(["mm", "cm", "inch"]);
    // One group on offer needs no heading, so the markup is what it always was.
    expect(labelsOf(container)).toEqual([]);
  });

  it("offers a unit it does not know as the only option, with no heading", () => {
    const { container } = render(
      <UnitSelector unit="pinch" densityGPerMl={null} value="pinch" onChange={vi.fn()} />,
    );
    expect(optionValues()).toEqual(["pinch"]);
    expect(labelsOf(container)).toEqual([]);
  });

  it("renders nothing for a line with no unit", () => {
    const { container } = render(
      <UnitSelector unit={null} densityGPerMl={null} value="" onChange={vi.fn()} />,
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("UnitSelector — picking a unit", () => {
  it("shows the unit it is given as the selected one", () => {
    render(<UnitSelector unit="ml" densityGPerMl={null} value="tbsp" onChange={vi.fn()} />);
    expect(unitSelect().value).toBe("tbsp");
  });

  it("reports the picked unit", () => {
    const onChange = vi.fn();
    render(<UnitSelector unit="cup" densityGPerMl={flourRowFixture.density_g_per_ml} value="cup" onChange={onChange} />);
    fireEvent.change(unitSelect(), { target: { value: "g" } });
    expect(onChange).toHaveBeenCalledWith("g");
  });
});
