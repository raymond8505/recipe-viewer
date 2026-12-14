"use client";

import { Fragment, useState, useRef } from "react";
import type { ScaledIngredient } from "@/lib/ScalableRecipe";
import type { ParsedAmount } from "@/lib/units";
import {
  convertWithDensity,
  unitOptions,
  getUnitDisplay,
  formatParsedAmount,
  formatMeasureAmount,
  parseAmountToken,
  convertAmountForDisplay,
  readAsMeasure,
  readAmountInSystem,
  otherSystem,
} from "@/lib/units";

interface IngredientItemProps {
  ingredient: ScaledIngredient;
  /**
   * Called when the user commits a new amount. The value is in the
   * ingredient's BASE unit — the unit on the schema, not the user's currently
   * selected display unit. ScalableRecipe.anchorIngredientAmount then derives
   * the recipe's new ingredient scale from this number.
   */
  onAnchor?: (amountInBaseUnit: number) => void;
}

export default function IngredientItem({ ingredient, onAnchor }: IngredientItemProps) {
  const { parsed, scaledAmount, unit, rest, original, densityGPerMl } = ingredient;
  // null = read the amount as a measure. Non-null = user explicitly picked, sticky.
  const [selectedUnit, setSelectedUnit] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState("");
  // The string the input was seeded with. The displayed amount is a rounded
  // reading of the stored one, and onAnchor re-derives the WHOLE recipe's scale
  // from whatever is committed — so re-anchoring an untouched input drags every
  // other line along by the rounding error. Committing a value the user never
  // edited has to be a true no-op, which is also what frees the display to round
  // for legibility rather than for round-tripping.
  const editBaseline = useRef("");
  // Escape sets this so the blur fired by the input's own unmount cannot commit
  // the abandoned text — onBlur={commitEdit} still runs on the way out.
  const editCancelled = useRef(false);

  if (!parsed || !scaledAmount) {
    return <>{original}</>;
  }

  // The unit the amount reads best in, which is rarely the unit it is stored in:
  // readAsMeasure picks it and carries the measuring size the amount reads as.
  // A range keeps its source unit, because its midpoint can straddle a unit
  // boundary (1.5 tsp ≈ 7.4 ml) and "0.3-0.7 tbsp" reads worse than the
  // "1-2 tsp" it came from. A pick from the dropdown overrides the choice and is
  // sticky, so anyone can ask for a unit the amount reads badly in.
  const reading =
    selectedUnit === null && scaledAmount.kind === "single"
      ? readAsMeasure(scaledAmount.value, unit)
      : null;
  const pickedUnit = selectedUnit ?? reading?.unit ?? unit;

  // Converted from the unrounded scaled value: rounding before the conversion
  // would feed it the ¼ → 0.3 precision loss, and every reading downstream
  // inherits it. Rounding is the last thing that happens to an amount.
  //
  // Null means the pick cannot convert, which a dropdown restricted to
  // convertible units does not offer — but `selectedUnit` is sticky and
  // IngredientGroup keys rows by id, so a line switched to grams and then
  // reworded into "2-inch piece ginger" arrives here holding a pick its new unit
  // cannot reach. The recipe's own unit always can.
  const converted: ParsedAmount | null = reading
    ? { kind: "single", value: reading.value }
    : convertAmountForDisplay(scaledAmount, unit, pickedUnit, densityGPerMl);
  const displayUnit = converted ? pickedUnit : unit;
  const displayAmount: ParsedAmount = converted ?? scaledAmount;
  const displayString = formatMeasureAmount(displayAmount);
  // The second figure on the line is whichever one the headline is not:
  //
  //   - headline in a unit the recipe does not use — the recipe's own figure,
  //     exactly as stored. A reading may sit a seventh away, so it is a measure
  //     of its own rather than what the recipe says, and what it says stays on
  //     the line.
  //   - headline in the recipe's own unit — the same amount in the other
  //     measuring system, because otherwise nothing on the line answers "what do
  //     I reach for". It is a conversion of the figure beside it rather than the
  //     figure itself, which is what the approximate sign marks.
  const storedFigure =
    unit && displayUnit !== unit
      ? `${formatMeasureAmount(scaledAmount)} ${getUnitDisplay(unit)}`
      : null;
  const crossSystem =
    unit && displayUnit === unit
      ? readAmountInSystem(scaledAmount, unit, otherSystem(unit))
      : null;
  const hint = storedFigure
    ? { text: storedFigure, approximate: false }
    : crossSystem && {
        text: `${formatMeasureAmount(crossSystem.amount)} ${getUnitDisplay(crossSystem.unit)}`,
        approximate: true,
      };
  const optionGroups = unitOptions(unit, densityGPerMl);

  function startEdit() {
    // Seeded with the decimal and never the glyph: a text input is where someone
    // types 0.75, and the number is what everything downstream operates on.
    //
    // For ranges, pre-fill with the midpoint as a single value — commitEdit
    // rejects range input, so showing "6-10" would silently no-op on Enter.
    const initial = formatParsedAmount(
      displayAmount.kind === "range"
        ? { kind: "single", value: (displayAmount.min + displayAmount.max) / 2 }
        : displayAmount,
    );
    editBaseline.current = initial;
    editCancelled.current = false;
    setEditValue(initial);
    setEditing(true);
  }

  function commitEdit() {
    setEditing(false);
    if (editCancelled.current) {
      editCancelled.current = false;
      return;
    }
    // An unchanged input anchors nothing — see editBaseline. Trimmed, because
    // the input is free text and " 3 " is the same edit as "3".
    //
    // This guard carries more weight now that a pick can cross the density
    // boundary: a tablespoon of olive oil displays as 14 g against a true
    // 13.604, and committing that figure untouched would rescale every line in
    // the recipe by 2.9%.
    //
    // A not-yet-collapsed RANGE is the exception: committing its midpoint
    // unchanged is exactly how the user collapses "3-5" to "4", and
    // anchorIngredientAmount records that rangeAnchor even when the scale does
    // not move. An already-collapsed range arrives here as a single, and a
    // conversion preserves the kind, so the displayed amount answers this.
    if (
      displayAmount.kind === "single" &&
      editValue.trim() === editBaseline.current.trim()
    ) {
      return;
    }
    const typed = parseAmountToken(editValue);
    // Reject ranges and invalid input — single-value anchor only.
    if (
      typed &&
      typed.kind === "single" &&
      Number.isFinite(typed.value) &&
      typed.value > 0 &&
      onAnchor
    ) {
      // Back to the unit the recipe states, which is what the scale is derived
      // against. Null anchors nothing: `convert` would hand back the typed
      // figure unchanged, and anchoring grams as cups rescales the whole recipe
      // by the density and the cup constant together.
      const inBaseUnit = convertWithDensity(typed.value, displayUnit, unit, densityGPerMl);
      if (inBaseUnit != null) onAnchor(inBaseUnit);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter") commitEdit();
    if (e.key === "Escape") {
      editCancelled.current = true;
      setEditing(false);
    }
  }

  return (
    <>
      {editing ? (
        <input
          type="text"
          inputMode="decimal"
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commitEdit}
          onKeyDown={handleKeyDown}
          className="w-24 text-center border-b-2 border-brand bg-transparent focus:outline-hidden"
          autoFocus
          tabIndex={0}
        />
      ) : onAnchor ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            startEdit();
          }}
          className="underline underline-offset-2 decoration-brand/50 hover:decoration-brand"
          aria-label={rest ? `Edit amount for ${rest}` : `Edit amount: ${displayString}`}
        >
          {displayString}
        </button>
      ) : (
        <span>{displayString}</span>
      )}
      {optionGroups.length > 0 && displayUnit && (
        <>
          {" "}
          <select
            value={displayUnit}
            onChange={(e) => setSelectedUnit(e.target.value)}
            className="bg-transparent appearance-none border-0 p-0 underline underline-offset-2 decoration-brand focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand rounded-sm"
            aria-label="unit"
          >
            {optionGroups.map((g) => {
              // `disabled` goes on the options as well as the group: the group
              // is what a screen reader announces the reason from, and the
              // options are what a test can read it off.
              const options = g.units.map((u) => (
                <option key={u} value={u} disabled={!g.convertible}>
                  {getUnitDisplay(u)}
                </option>
              ));
              return g.label === null ? (
                <Fragment key={g.group ?? "ungrouped"}>{options}</Fragment>
              ) : (
                <optgroup key={g.label} label={g.label} disabled={!g.convertible}>
                  {options}
                </optgroup>
              );
            })}
          </select>
        </>
      )}
      {hint && (
        <span className="ml-1 text-sm text-muted-foreground">
          (
          {hint.approximate && (
            <>
              {/* The sign is what a cook reads; the word is what a screen reader
                  reads, because ≈ is not announced at default verbosity and a
                  hint that reads as exact is worse than no hint. */}
              <span aria-hidden="true">≈ </span>
              <span className="sr-only">about </span>
            </>
          )}
          {hint.text})
        </span>
      )}
      {rest ? ` ${rest}` : ""}
    </>
  );
}
