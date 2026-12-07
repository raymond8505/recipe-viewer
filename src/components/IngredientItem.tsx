"use client";

import { useState, useRef } from "react";
import type { ScaledIngredient } from "@/lib/ScalableRecipe";
import {
  convert,
  getUnitGroup,
  getUnitDisplay,
  formatParsedAmount,
  parseAmountToken,
  convertParsedAmount,
  isVolumeUnit,
  getDefaultVolumeUnit,
  snapParsedAmount,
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
  const { parsed, scaledAmount, unit, rest, original } = ingredient;
  // null = use the threshold-default unit. Non-null = user explicitly picked, sticky.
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

  // Threshold-default unit for volumes is driven by the scaled ml value, but
  // only for single amounts. A range like "1-2 tsp" has a midpoint that can
  // straddle a threshold boundary (1.5 tsp ≈ 7.4 ml falls in the tbsp bucket),
  // promoting it to "0.3-0.7 tbsp" — worse UX than keeping "1-2 tsp". Ranges
  // therefore keep their source unit and the user can still override via the
  // dropdown.
  const thresholdUnit =
    isVolumeUnit(unit) && scaledAmount.kind === "single"
      ? getDefaultVolumeUnit(convert(scaledAmount.value, unit, "ml"))
      : unit;

  const displayUnit = selectedUnit ?? thresholdUnit;

  // Convert from the unrounded scaled value: rounding before the conversion
  // would feed it the ¼ → 0.3 precision loss, and every reading downstream
  // inherits it. Rounding is the last thing that happens to an amount.
  const convertedAmount = convertParsedAmount(scaledAmount, unit, displayUnit);
  // Snap ONLY across a unit change, where the decimals are residue of the
  // conversion and not an amount anyone wrote: 45 ml is 3.0433 tbsp, which reads
  // as 3. Shown in the unit it is stored in, an amount keeps its own digits — so
  // a deliberate 2.7 tbsp stays 2.7, and picking the stored unit from the
  // dropdown always reveals the exact stored amount.
  const displayAmount =
    displayUnit === unit
      ? convertedAmount
      : snapParsedAmount(convertedAmount, displayUnit);
  const displayString = formatParsedAmount(displayAmount);
  // The amount exactly as the recipe stores it, shown wherever the number beside
  // it is a conversion. A converted reading is snapped to the nearest cooking
  // fraction and may sit up to an eighth away: legible, but a measure of its own
  // rather than the recipe's figure, which therefore stays on the line too.
  const exactLabel =
    !unit || displayUnit === unit
      ? null
      : `${formatParsedAmount(scaledAmount)} ${getUnitDisplay(unit)}`;
  const unitGroup = getUnitGroup(unit);

  function startEdit() {
    // For ranges, pre-fill with the midpoint as a single value — commitEdit
    // rejects range input, so showing "6-10" would silently no-op on Enter.
    const initial =
      displayAmount.kind === "range"
        ? formatParsedAmount({
            kind: "single",
            value: (displayAmount.min + displayAmount.max) / 2,
          })
        : displayString;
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
      const inBaseUnit = convert(typed.value, displayUnit, unit);
      onAnchor(inBaseUnit);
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
      {unitGroup.length > 0 && displayUnit && (
        <>
          {" "}
          <select
            value={displayUnit}
            onChange={(e) => setSelectedUnit(e.target.value)}
            className="bg-transparent appearance-none border-0 p-0 underline underline-offset-2 decoration-brand focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand rounded-sm"
            aria-label="unit"
          >
            {unitGroup.map((u) => (
              <option key={u} value={u}>
                {getUnitDisplay(u)}
              </option>
            ))}
          </select>
        </>
      )}
      {exactLabel && (
        <span className="ml-1 text-sm text-muted-foreground">({exactLabel})</span>
      )}
      {rest ? ` ${rest}` : ""}
    </>
  );
}
