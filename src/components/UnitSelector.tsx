"use client";

import { Fragment } from "react";
import { unitOptions, getUnitDisplay } from "@/lib/units";

interface UnitSelectorProps {
  /** The unit the line is stored in, which decides the units on offer. */
  unit: string | null;
  /** The line's density, without which the group across the boundary is disabled. */
  densityGPerMl: number | null;
  /** The unit the amount is currently shown in. */
  value: string;
  onChange: (unit: string) => void;
}

export default function UnitSelector({ unit, densityGPerMl, value, onChange }: UnitSelectorProps) {
  const optionGroups = unitOptions(unit, densityGPerMl);
  if (optionGroups.length === 0) return null;

  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="bg-transparent appearance-none border-0 p-0 underline underline-offset-2 decoration-brand focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand rounded-sm"
      aria-label="unit"
    >
      {optionGroups.map((optionGroup) => {
        // `disabled` goes on the options as well as the group: the group
        // is what a screen reader announces the reason from, and the
        // options are what a test can read it off.
        const options = optionGroup.units.map((unitKey) => (
          <option key={unitKey} value={unitKey} disabled={!optionGroup.convertible}>
            {getUnitDisplay(unitKey)}
          </option>
        ));
        return optionGroup.label === null ? (
          <Fragment key={optionGroup.group ?? "ungrouped"}>{options}</Fragment>
        ) : (
          <optgroup
            key={optionGroup.label}
            label={optionGroup.label}
            disabled={!optionGroup.convertible}
          >
            {options}
          </optgroup>
        );
      })}
    </select>
  );
}
