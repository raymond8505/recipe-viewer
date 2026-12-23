import {
  formatMeasureAmount,
  getUnitDisplay,
  isVolumeUnit,
  otherSystem,
  parseIngredient,
  readAmountInSystem,
  readComputedAsMeasure,
  snapToMeasuringSize,
  type ParsedAmount,
} from "./units";
import {
  readScaledIngredient,
  type IngredientReading,
  type ScaledIngredient,
} from "./ScalableRecipe";
import type { ScaleAmountMode } from "./schemas/scale";

// How `scale_recipe` states a scaled line. Pure and client-safe.
//
// It starts from the recipe page's reading (`readScaledIngredient`) and departs
// from it in two places, both confined to the tool until the page adopts them:
//
//   - A line that states its own equivalent — "6 pounds (2.75kg) brisket" —
//     has that figure scaled with it and shown as the line's second figure, in
//     place of a conversion of ours. Left in the text, it stays the figure for
//     the unscaled amount beside a scaled one.
//   - In `rounded` mode a scaled amount is read onto a size a kitchen measures,
//     because the page's reading keeps the stated unit's figure as the
//     recipe's own, and a scaled figure is arithmetic, not something the
//     recipe says.

export interface ScaledLineReading {
  /** The line as one string: headline, unit, second figure, then the rest of the line. */
  text: string;
  /** The headline as numbers, or null for a line with no amount. */
  reading: IngredientReading | null;
  /** The exact figure a rounded headline stands for: "rounded from 0.444 cup". */
  note?: string;
}

/** A measure the recipe states in parentheses as the same amount: the "(2.75kg)" in "6 pounds (2.75kg) brisket". */
interface StatedEquivalent {
  amount: ParsedAmount;
  unit: string;
}

const PARENTHETICAL = /\(([^()]*)\)/g;

/**
 * Lift the recipe's own equivalent measure out of a line's trailing text.
 *
 * A parenthetical is one only when the whole of it parses as an amount and a
 * unit: "(2.75kg)", "(1/2 cup)". "(see note)" and "(cheddar, mozzarella, or
 * blend)" are words, and "(1 lb 2 oz)" is a compound no single unit states.
 *
 * On a line counted in items, a parenthetical directly after the count is the
 * SIZE of one item — "1 (113g) log goat cheese", "2 (15 oz) cans" — which
 * scaling the count already gets right, so it stays where it is.
 */
export function splitStatedEquivalent(ing: ScaledIngredient): {
  equivalent: StatedEquivalent | null;
  rest: string;
} {
  const { rest } = ing;
  if (!ing.parsed) return { equivalent: null, rest };
  for (const match of rest.matchAll(PARENTHETICAL)) {
    if (ing.unit == null && match.index === 0) continue;
    const inner = parseIngredient(match[1].trim());
    if (!inner?.unit || inner.rest !== "") continue;
    const without = rest.slice(0, match.index) + rest.slice(match.index + match[0].length);
    return { equivalent: { amount: inner.amount, unit: inner.unit }, rest: tidy(without) };
  }
  return { equivalent: null, rest };
}

/** Close the gap a removed parenthetical leaves: "brisket , chopped" → "brisket, chopped". */
function tidy(text: string): string {
  return text
    .replace(/\s+([,;.])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;]+/, "")
    .trim();
}

function midpoint(a: ParsedAmount): number {
  return a.kind === "single" ? a.value : (a.min + a.max) / 2;
}

function mapAmount(a: ParsedAmount, f: (value: number) => number): ParsedAmount {
  return a.kind === "single"
    ? { kind: "single", value: f(a.value) }
    : { kind: "range", min: f(a.min), max: f(a.max) };
}

function amountsEqual(a: ParsedAmount, b: ParsedAmount): boolean {
  const close = (x: number, y: number) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  if (a.kind === "single" && b.kind === "single") return close(a.value, b.value);
  if (a.kind === "range" && b.kind === "range") return close(a.min, b.min) && close(a.max, b.max);
  return false;
}

/**
 * A figure with no measuring size to land on, rounded the way a cook reads it:
 * whole numbers from 10 up, one decimal from 1, two significant figures below
 * that — so a small amount never rounds away to 0.
 */
function roundSensibly(value: number): number {
  if (value >= 10) return Math.round(value);
  if (value >= 1) return Math.round(value * 10) / 10;
  return Number(value.toPrecision(2));
}

/** A count of items: to the nearest half below 10 and never below one half, whole from 10 up. */
function roundCount(value: number): number {
  if (value >= 10) return Math.round(value);
  return Math.max(0.5, Math.round(value * 2) / 2);
}

/** Round a value in its own unit: onto the unit's measuring sizes where it has them. */
function roundInUnit(value: number, unit: string | null): number {
  if (unit == null) return roundCount(value);
  return snapToMeasuringSize(value, unit)?.value ?? roundSensibly(value);
}

/** Full precision, to three decimals so float residue never shows. */
function formatExact(a: ParsedAmount): string {
  const f = (v: number) => String(Number(v.toFixed(3)));
  return a.kind === "single" ? f(a.value) : `${f(a.min)}-${f(a.max)}`;
}

function withUnit(amountText: string, unit: string | null): string {
  return unit ? `${amountText} ${getUnitDisplay(unit)}` : amountText;
}

function lineText(reading: IngredientReading, rest: string): string {
  const parts = [withUnit(reading.amountText, reading.unit)];
  if (reading.hint) parts.push(`(${reading.hint.approximate ? "≈ " : ""}${reading.hint.text})`);
  if (rest) parts.push(rest);
  return parts.join(" ");
}

/** The rounded headline for an amount arithmetic produced. */
function roundedHeadline(
  amount: ParsedAmount,
  unit: string | null,
): { amount: ParsedAmount; unit: string | null } {
  // A range keeps its unit, as on the page: its midpoint can straddle a unit
  // boundary, and "0.3-0.7 tbsp" reads worse than the "1-2 tsp" it came from.
  if (amount.kind === "single" && isVolumeUnit(unit)) {
    const read = readComputedAsMeasure(amount.value, unit);
    if (read) return { amount: { kind: "single", value: read.value }, unit: read.unit };
  }
  return { amount: mapAmount(amount, (v) => roundInUnit(v, unit)), unit };
}

/**
 * State one scaled line for `scale_recipe`.
 *
 * `exact` gives the scaled amount in the unit the line states, unrounded, with
 * the recipe's own equivalent scaled alongside — and no conversion of ours,
 * which would be an estimate beside exact figures. `rounded` reads the amount
 * onto a measure, notes the exact figure whenever the headline is not it, and
 * hints the other measuring system unless the recipe states an equivalent.
 *
 * At the recipe's own amounts the rounded reading is the page's.
 */
export function readScaledLine(ing: ScaledIngredient, mode: ScaleAmountMode): ScaledLineReading {
  const { parsed, scaledAmount, unit } = ing;
  if (!parsed || !scaledAmount) return { text: ing.original, reading: null };

  const { equivalent, rest } = splitStatedEquivalent(ing);
  const base = midpoint(parsed.amount);
  const factor = base > 0 ? midpoint(scaledAmount) / base : 1;
  const scaledEquivalent = equivalent && {
    unit: equivalent.unit,
    amount: mapAmount(equivalent.amount, (v) => v * factor),
  };

  if (mode === "exact") {
    const reading: IngredientReading = {
      amount: scaledAmount,
      unit,
      amountText: formatExact(scaledAmount),
      hint: scaledEquivalent && {
        text: withUnit(formatExact(scaledEquivalent.amount), scaledEquivalent.unit),
        approximate: false,
      },
    };
    return { text: lineText(reading, rest), reading };
  }

  const equivalentHint = (round: boolean) =>
    scaledEquivalent && {
      text: withUnit(
        formatMeasureAmount(
          round
            ? mapAmount(scaledEquivalent.amount, (v) => roundInUnit(v, scaledEquivalent.unit))
            : scaledEquivalent.amount,
        ),
        scaledEquivalent.unit,
      ),
      approximate: false,
    };

  // The recipe's own figure, unscaled: the page's reading, which is right here.
  if (amountsEqual(parsed.amount, scaledAmount)) {
    const page = readScaledIngredient(ing)!;
    const reading = { ...page, hint: equivalentHint(false) ?? page.hint };
    return { text: lineText(reading, rest), reading };
  }

  const headline = roundedHeadline(scaledAmount, unit);
  const crossSystem =
    headline.unit != null
      ? readAmountInSystem(scaledAmount, unit, otherSystem(headline.unit))
      : null;
  const reading: IngredientReading = {
    amount: headline.amount,
    unit: headline.unit,
    amountText: formatMeasureAmount(headline.amount),
    hint:
      equivalentHint(true) ??
      (crossSystem && {
        text: withUnit(formatMeasureAmount(crossSystem.amount), crossSystem.unit),
        approximate: true,
      }),
  };
  const isExact = headline.unit === unit && amountsEqual(headline.amount, scaledAmount);
  return {
    text: lineText(reading, rest),
    reading,
    ...(isExact ? {} : { note: `rounded from ${withUnit(formatExact(scaledAmount), unit)}` }),
  };
}
