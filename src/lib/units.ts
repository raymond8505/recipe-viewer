// Volume base unit: ml
// Weight base unit: g
// Length base unit: mm

import type { QuantitativeValue } from "@/types/recipe";

export type UnitGroup = "volume" | "weight" | "length";

interface UnitDef {
  group: UnitGroup;
  display: string;
  toBase: number; // multiply amount by this to get base unit value
  aliases: string[]; // input aliases for parsing
}

const UNIT_DEFS: Record<string, UnitDef> = {
  tsp:     { group: "volume", display: "tsp",   toBase: 4.92892,  aliases: ["teaspoons", "teaspoon", "tsp"] },
  tbsp:    { group: "volume", display: "tbsp",  toBase: 14.7868,  aliases: ["tablespoons", "tablespoon", "tbsp"] },
  "fl oz": { group: "volume", display: "fl oz", toBase: 29.5735,  aliases: ["fluid ounces", "fluid ounce", "fl. oz.", "fl oz", "floz"] },
  cup:     { group: "volume", display: "cup",   toBase: 236.588,  aliases: ["cups", "cup"] },
  pt:      { group: "volume", display: "pt",    toBase: 473.176,  aliases: ["pints", "pint", "pt"] },
  qt:      { group: "volume", display: "qt",    toBase: 946.353,  aliases: ["quarts", "quart", "qt"] },
  gal:     { group: "volume", display: "gal",   toBase: 3785.41,  aliases: ["gallons", "gallon", "gal"] },
  ml:      { group: "volume", display: "ml",    toBase: 1,        aliases: ["milliliters", "milliliter", "millilitres", "millilitre", "mL", "ml"] },
  l:       { group: "volume", display: "L",     toBase: 1000,     aliases: ["liters", "liter", "litres", "litre", "L"] },
  oz:      { group: "weight", display: "oz",    toBase: 28.3495,  aliases: ["ounces", "ounce", "oz"] },
  lb:      { group: "weight", display: "lb",    toBase: 453.592,  aliases: ["pounds", "pound", "lbs", "lb"] },
  g:       { group: "weight", display: "g",     toBase: 1,        aliases: ["grams", "gram", "g"] },
  kg:      { group: "weight", display: "kg",    toBase: 1000,     aliases: ["kilograms", "kilogram", "kg"] },
  // A length states the SIZE of one object, not how much of it there is:
  // "2-inch piece ginger" is one piece. Nothing converts a length to grams —
  // that depends on the food's shape — so these lines weigh nothing until a
  // gram weight is estimated or typed, and `gramsForLine` returns null for
  // them rather than reading the number as grams.
  inch:    { group: "length", display: "inch",  toBase: 25.4,     aliases: ["inches", "inch", "in", "\""] },
  cm:      { group: "length", display: "cm",    toBase: 10,       aliases: ["centimeters", "centimeter", "centimetres", "centimetre", "cm"] },
  mm:      { group: "length", display: "mm",    toBase: 1,        aliases: ["millimeters", "millimeter", "millimetres", "millimetre", "mm"] },
};

/**
 * Every unit key, in the canonical spelling a parsed line carries as its
 * `unit` — what a caller outside the parser (an MCP argument) names a unit by.
 */
export const UNIT_NAMES: readonly string[] = Object.freeze(Object.keys(UNIT_DEFS));

/**
 * Metric weight/volume units accepted for a recipeYield `valueReference` — the
 * metric subset of UNIT_DEFS keys (weight: g/kg, volume: ml/l). Canonical
 * symbols, rendered verbatim in the nutrition per-serving label. Consumed by the
 * zod validator and the MCP JSON schema so both agree on the allowed set.
 */
export const METRIC_YIELD_UNITS = ["g", "kg", "ml", "l"] as const;

const VOLUME_ORDER = ["tsp", "tbsp", "cup", "fl oz", "pt", "qt", "gal", "ml", "l"];
const WEIGHT_ORDER = ["oz", "lb", "g", "kg"];
const LENGTH_ORDER = ["mm", "cm", "inch"];

// The units a line can be switched between, group by group. `unitOptions`
// offers the line's own group first and the group across the density boundary
// second, because restating a volume as another volume is the common ask and
// restating it as a weight is the occasional one. A dimension offers dimensions
// and nothing else — see UNIT_DEFS: the number sizes one object, and what a
// piece that big weighs depends on the food rather than on a constant.
const ORDER_BY_GROUP: Record<UnitGroup, string[]> = {
  volume: VOLUME_ORDER,
  weight: WEIGHT_ORDER,
  length: LENGTH_ORDER,
};

// Build alias lookup sorted by length descending (longest alias tried first)
const ALIAS_ENTRIES: [string, string][] = Object.entries(UNIT_DEFS)
  .flatMap(([key, def]) =>
    def.aliases.map((alias): [string, string] => [alias.toLowerCase(), key])
  )
  .sort(([a], [b]) => b.length - a.length);

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ALIAS_TO_KEY = new Map(ALIAS_ENTRIES);

/**
 * Exact alias → unit key lookup (case-insensitive, trimmed). Unlike
 * parseIngredient's prefix matching this takes the whole token — used by the
 * USDA client to recognize household-measure text like "tbsp" or "Cup" in
 * foodPortions. Returns null for unknown text (e.g. "undetermined").
 */
export function unitKeyForAlias(text: string): string | null {
  return ALIAS_TO_KEY.get(text.trim().toLowerCase()) ?? null;
}

export function convert(amount: number, fromUnit: string | null, toUnit: string | null): number {
  if (!fromUnit || !toUnit) return amount;
  const from = UNIT_DEFS[fromUnit];
  const to = UNIT_DEFS[toUnit];
  if (!from || !to || from.group !== to.group) return amount;
  return (amount * from.toBase) / to.toBase;
}

/**
 * Whether a density can carry an amount across the volume/weight boundary.
 *
 * Nullish is "the catalog has none". A non-positive or non-finite figure is a
 * row nobody can convert with, and it answers the same way, because the column
 * is a bare `numeric` with no CHECK and the USDA import writes `deriveDensity`'s
 * median through `createIngredientRow` without passing the zod `.positive()` —
 * so a 0 there is a real input and not a defensive flourish.
 */
function hasDensity(densityGPerMl: number | null): densityGPerMl is number {
  return densityGPerMl != null && Number.isFinite(densityGPerMl) && densityGPerMl > 0;
}

/**
 * Convert between ANY two units, crossing the volume/weight boundary through
 * the food's own density: a cup of flour at 0.53 g/ml is 125.39 g.
 *
 * Unlike `convert`, this returns **null** rather than handing back its input —
 * for a null or unknown unit, for any pairing involving a length, and for a
 * cross-group pairing with no usable density. So `units.ts` exports two
 * converters with opposite failure semantics: this one says "I can't", the
 * other says nothing at all and leaves the caller holding a number that means
 * something else. Prefer this one wherever a passthrough would be a wrong
 * answer, which is everywhere a converted figure is shown to someone or fed
 * back into the recipe's scale. `convert` keeps its passthrough deliberately:
 * it is the behaviour `isWeightUnit`'s positive checks exist to guard.
 */
export function convertWithDensity(
  amount: number,
  fromUnit: string | null,
  toUnit: string | null,
  densityGPerMl: number | null,
): number | null {
  // Already there, so there is nothing to convert and nothing to know: this is
  // the only reason a unitless line ("3-5 cloves garlic") can anchor, since its
  // typed amount is in the same nothing the recipe states it in.
  if (fromUnit === toUnit) return amount;
  if (!fromUnit || !toUnit) return null;
  const from = UNIT_DEFS[fromUnit];
  const to = UNIT_DEFS[toUnit];
  if (!from || !to) return null;
  if (from.group === to.group) return convert(amount, fromUnit, toUnit);
  if (from.group === "length" || to.group === "length") return null;
  if (!hasDensity(densityGPerMl)) return null;
  // Through the two base units the density is stated between: ml and g.
  const base = amount * from.toBase;
  const crossed = from.group === "volume" ? base * densityGPerMl : base / densityGPerMl;
  return crossed / to.toBase;
}

/** What a unit dropdown calls each group. */
const UNIT_GROUP_LABEL: Record<UnitGroup, string> = {
  volume: "Volume",
  weight: "Weight",
  length: "Length",
};

/**
 * What a group's label adds when the line has nothing to cross the boundary
 * with. Exported so the dropdown and the test that reads it cannot disagree on
 * the wording.
 */
export const NO_DENSITY_NOTE = "no density";

/** One heading's worth of a unit dropdown. */
export interface UnitOptionGroup {
  /** null for a unit `UNIT_DEFS` does not know, which gets a group of itself. */
  group: UnitGroup | null;
  /** null when there is only one group on offer, which needs no heading. */
  label: string | null;
  units: string[];
  /** False when nothing here converts: this line has no density to cross by. */
  convertible: boolean;
}

/**
 * The units a line may be restated in, grouped, in the order they are offered:
 * its own group first, then the group across the density boundary.
 *
 * A group the line cannot reach is returned anyway, marked
 * `convertible: false`, and the dropdown shows it disabled rather than dropping
 * it. Two reasons: a cook who expected grams learns the catalog does not know
 * this food's density, which is an answer where silence is not; and two lines in
 * the same list keep identically-sized controls, where a group that comes and
 * goes would move the text beside it.
 */
export function unitOptions(
  unit: string | null,
  densityGPerMl: number | null,
): UnitOptionGroup[] {
  if (!unit) return [];
  const def = UNIT_DEFS[unit];
  if (!def) return [{ group: null, label: null, units: [unit], convertible: true }];
  const own: UnitOptionGroup = {
    group: def.group,
    label: null,
    units: ORDER_BY_GROUP[def.group],
    convertible: true,
  };
  // A dimension restates as a dimension and nothing else, whatever the catalog
  // knows about the food: no density answers what a piece that big weighs.
  if (def.group === "length") return [own];
  const other: UnitGroup = def.group === "volume" ? "weight" : "volume";
  const convertible = hasDensity(densityGPerMl);
  return [
    { ...own, label: UNIT_GROUP_LABEL[def.group] },
    {
      group: other,
      label: convertible
        ? UNIT_GROUP_LABEL[other]
        : `${UNIT_GROUP_LABEL[other]} (${NO_DENSITY_NOTE})`,
      units: ORDER_BY_GROUP[other],
      convertible,
    },
  ];
}

export function getUnitDisplay(unit: string): string {
  return UNIT_DEFS[unit]?.display ?? unit;
}

export function isVolumeUnit(unit: string | null): boolean {
  if (!unit) return false;
  return UNIT_DEFS[unit]?.group === "volume";
}

/**
 * Whether a unit measures weight, and so converts to grams on its own.
 *
 * Asked POSITIVELY by everything that turns a line into grams, because
 * `convert` returns its input unchanged when the two units are in different
 * groups — so a length or an unrecognized unit reaching a g conversion would
 * come back as that many grams. `convertWithDensity` is the alternative: it
 * answers null for exactly those cases, which is why `gramsForLine` can ask it
 * instead of asking this first.
 */
export function isWeightUnit(unit: string | null): boolean {
  if (!unit) return false;
  return UNIT_DEFS[unit]?.group === "weight";
}

/** Whether a unit states a size rather than an amount. */
export function isLengthUnit(unit: string | null): boolean {
  if (!unit) return false;
  return UNIT_DEFS[unit]?.group === "length";
}

export function roundDecimal(value: number, places = 1): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

export function formatAmount(n: number): string {
  // 2 dp so quarter-amounts survive (¼ → 0.25, not 0.3). String() trims
  // trailing zeros: 0.25 → "0.25", 0.5 → "0.5", 2 → "2" (never "2.00").
  return String(roundDecimal(n, 2));
}

// The sizes a measuring set holds, ascending — snapToMeasuringSize reads the
// first entry as the smallest point of the lattice. A tablespoon comes in halves
// and nothing else; there is no third, quarter or two-thirds tablespoon to pick
// up, so reading 20 ml as "1.33 tbsp" names a tool nobody owns. The other
// volumes (ml, fl oz, pt, qt, gal, L) and every weight have no lattice at all: a
// pound is not measured in customary fractions, and 3.04 ml really is 3.04 ml.
//
// An eighth cup exists in fuller sets and is deliberately absent — a cook writes
// that amount "2 tbsp", and admitting it would let ⅛ cup take readAsMeasure's
// larger-unit tie-break from the 2 tbsp that is the same volume.
const MEASURING_SIZES_PER_UNIT: Record<string, number[]> = {
  cup:  [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4],
  tbsp: [1 / 2],
  tsp:  [1 / 8, 1 / 4, 1 / 2, 3 / 4],
};

export type UnitSystem = "metric" | "imperial";

// What each system states an amount in, ascending, for the hint beside a line.
// Imperial volume is absent on purpose: a cook does not read a volume off a
// conversion table, so readAsMeasure reads it onto the measuring sizes instead.
// Every unit not listed under `metric` is US customary — fl oz, pt, qt and gal
// included, which is why the system test is a lookup and not this table.
const HINT_UNITS: Record<UnitSystem, Partial<Record<UnitGroup, string[]>>> = {
  metric: { volume: ["ml", "l"], weight: ["g", "kg"], length: ["mm", "cm"] },
  imperial: { weight: ["oz", "lb"], length: ["inch"] },
};

const METRIC_UNITS = new Set(Object.values(HINT_UNITS.metric).flat());

/** Whether a unit states an amount in metric. Everything else is US customary. */
export function isMetricUnit(unit: string | null): boolean {
  return !!unit && METRIC_UNITS.has(unit);
}

/** The system a line is NOT being read in, which is what its hint shows. */
export function otherSystem(unit: string | null): UnitSystem {
  return isMetricUnit(unit) ? "imperial" : "metric";
}

// The units a reading may be offered in, largest first. readAsMeasure's
// tie-break is this order, and `cup` leading it is what makes 60 ml "¼ cup"
// rather than the 4 tbsp that is the identical volume.
const MEASURE_UNITS = ["cup", "tbsp", "tsp"] as const;

// How many of a unit a cook counts out before the next size up is the better
// tool. 140 ml is 9.5 tbsp to within a third of a percent and nobody scoops
// that, so capping tbsp at 8 — half a cup, where the cup measure takes over — is
// what sends it to ⅔ cup instead. The unit an amount is STORED in is exempt: the
// recipe's own figure in the recipe's own unit is always readable.
const MAX_SCOOPS: Record<(typeof MEASURE_UNITS)[number], number> = {
  cup: Infinity,
  tbsp: 8,
  tsp: 6,
};

// Amount parsing: integers, decimals, ASCII and unicode fractions, mixed numbers,
// and ranges. Consumed by ScalableRecipe and IngredientItem.

export type ParsedAmount =
  | { kind: "single"; value: number }
  | { kind: "range"; min: number; max: number };

const UNICODE_FRACTIONS: Record<string, number> = {
  "½": 1 / 2, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 1 / 4, "¾": 3 / 4,
  "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8,
  "⅙": 1 / 6, "⅚": 5 / 6,
};

const FRAC_CHARS = "½⅓⅔¼¾⅛⅜⅝⅞⅙⅚";
// Order matters: longest/most-specific alternatives first so they win the leftmost match.
const SINGLE_TOKEN =
  `(?:\\d+\\s+\\d+\\/\\d+` +              // ascii mixed: "1 1/2"
  `|\\d+\\s*[${FRAC_CHARS}]` +            // unicode mixed: "1½" or "1 ½"
  `|\\d+\\/\\d+` +                        // ascii fraction: "3/4"
  `|[${FRAC_CHARS}]` +                    // unicode fraction: "½"
  `|\\d+(?:\\.\\d+)?)`;                   // decimal or integer
const RANGE_SEP = `(?:\\s*[-–—]\\s*|\\s+to\\s+)`;
const AMOUNT_RANGE_RE = new RegExp(`^(${SINGLE_TOKEN}(?:${RANGE_SEP}${SINGLE_TOKEN})?)\\s*`);

function parseSingleToken(raw: string): number | null {
  const s = raw.trim();
  let m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return parseInt(m[1], 10) + parseInt(m[2], 10) / parseInt(m[3], 10);
  m = s.match(new RegExp(`^(\\d+)\\s*([${FRAC_CHARS}])$`));
  if (m) {
    const fracVal = UNICODE_FRACTIONS[m[2]];
    return fracVal != null ? parseInt(m[1], 10) + fracVal : null;
  }
  m = s.match(/^(\d+)\/(\d+)$/);
  if (m) return parseInt(m[1], 10) / parseInt(m[2], 10);
  if (s.length === 1 && UNICODE_FRACTIONS[s] != null) return UNICODE_FRACTIONS[s];
  if (/^\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);
  return null;
}

export function parseAmountToken(s: string): ParsedAmount | null {
  if (!s) return null;
  const trimmed = s.trim();
  const rangeMatch = trimmed.match(
    new RegExp(`^(${SINGLE_TOKEN})${RANGE_SEP}(${SINGLE_TOKEN})$`)
  );
  if (rangeMatch) {
    const min = parseSingleToken(rangeMatch[1]);
    const max = parseSingleToken(rangeMatch[2]);
    if (min != null && max != null) return { kind: "range", min, max };
  }
  const value = parseSingleToken(trimmed);
  return value != null ? { kind: "single", value } : null;
}

export function formatParsedAmount(a: ParsedAmount): string {
  if (a.kind === "single") return formatAmount(a.value);
  return `${formatAmount(a.min)}-${formatAmount(a.max)}`;
}

const GLYPH_BY_VALUE = new Map(
  Object.entries(UNICODE_FRACTIONS).map(([glyph, value]) => [value, glyph]),
);

// Only a size a lattice actually holds gets a glyph. A glyph on screen is the
// claim that the number is something in a drawer, so an off-lattice decimal must
// not borrow one — ⅚ is a real character and not a real measure. Deriving the
// pairs from the lattice keeps the two in step: add a size and its glyph comes
// with it, and a size the parse map cannot spell prints as a decimal.
const MEASURE_GLYPHS: [number, string][] = [
  ...new Set(Object.values(MEASURING_SIZES_PER_UNIT).flat()),
]
  .map((size): [number, string] => [size, GLYPH_BY_VALUE.get(size) ?? ""])
  .filter(([, glyph]) => glyph !== "");

/**
 * Label a measuring size the way a recipe writes it: 2.5 → "2½", 2/3 → "⅔".
 *
 * The glyph is a LABEL. The amount stays the number every other reader of it
 * operates on, and the editor seeds decimals (`formatParsedAmount`), because a
 * text input is where someone types 0.75 and not ¾.
 *
 * Falls back to the decimal for a value that is not a size, so it is safe on any
 * amount — including a range end, which is never snapped.
 */
export function formatMeasure(value: number): string {
  const whole = Math.floor(value);
  const fraction = value - whole;
  // The fractional part of a mixed size is only approximately its own fraction:
  // 2 + 1/3 less 2 is not 1/3 to the last bit, so the match is by nearness.
  const glyph = MEASURE_GLYPHS.find(([size]) => Math.abs(size - fraction) < 1e-6)?.[1];
  if (!glyph || whole < 0) return formatAmount(value);
  return whole > 0 ? `${whole}${glyph}` : glyph;
}

/** Label both ends of a range, or the value of a single. Mirrors formatParsedAmount. */
export function formatMeasureAmount(a: ParsedAmount): string {
  if (a.kind === "single") return formatMeasure(a.value);
  return `${formatMeasure(a.min)}-${formatMeasure(a.max)}`;
}

/** Apply a unit conversion to both ends of a range, or the value of a single. */
export function convertParsedAmount(
  a: ParsedAmount,
  from: string | null,
  to: string | null,
): ParsedAmount {
  if (a.kind === "single") return { kind: "single", value: convert(a.value, from, to) };
  return {
    kind: "range",
    min: convert(a.min, from, to),
    max: convert(a.max, from, to),
  };
}

/**
 * Apply a density-aware conversion to both ends of a range, or the value of a
 * single. Null when the pairing cannot convert at all — the two ends fail on
 * their units and never on their numbers, so one answer covers the amount.
 */
export function convertParsedAmountWithDensity(
  amount: ParsedAmount,
  fromUnit: string | null,
  toUnit: string | null,
  densityGPerMl: number | null,
): ParsedAmount | null {
  if (amount.kind === "single") {
    const value = convertWithDensity(amount.value, fromUnit, toUnit, densityGPerMl);
    return value == null ? null : { kind: "single", value };
  }
  const min = convertWithDensity(amount.min, fromUnit, toUnit, densityGPerMl);
  const max = convertWithDensity(amount.max, fromUnit, toUnit, densityGPerMl);
  return min == null || max == null ? null : { kind: "range", min, max };
}

/** Apply roundDecimal to both ends of a range, or the value of a single. */
export function roundParsedAmount(a: ParsedAmount): ParsedAmount {
  return a.kind === "single"
    ? { kind: "single", value: roundDecimal(a.value) }
    : { kind: "range", min: roundDecimal(a.min), max: roundDecimal(a.max) };
}

/**
 * How far a reading may sit from the amount it reads and still be offered: a
 * seventh or so of the amount itself. Relative, because the gap between sizes is
 * a different volume in a cup than in a teaspoon.
 *
 * The two amounts that set it: 140 ml is 12.7% under ⅔ cup, the only cup-sized
 * reading it has, and must pass; 3 ml is 17.9% over ½ tsp and must not, because
 * past that the number is not conversion residue but an amount no measure in the
 * drawer states.
 */
const READING_TOLERANCE = 0.15;

/**
 * How far a HINT may sit from the amount, which is looser than a headline: a
 * quarter of the amount itself.
 *
 * A headline reading stands in place of the recipe's figure, so it has to be
 * both scoopable and close. A hint sits beside that figure and carries the
 * approximate sign, so it answers "what do I reach for" for an amount no
 * measure states exactly — 3 ml is 18% under half a teaspoon, which is the only
 * useful thing to say about 3 ml in a US kitchen.
 */
export const HINT_TOLERANCE = 0.25;

// When two readings differ in drift by less than this they are the same reading,
// and the larger unit keeps it. Loose because UNIT_DEFS rounds each volume
// constant on its own: 16 tbsp is 236.5888 ml where a cup is 236.588, so ¼ cup
// and the 4 tbsp that is the same measure come out about 1e-6 apart in drift
// rather than equal. Two readings this close are equally accurate by any
// standard the kitchen cares about.
const TIE_EPSILON = 1e-4;

/** A measuring size near an amount, and how far from the amount that size sits. */
export interface MeasureReading {
  /** The size itself, as a number — `formatMeasure` turns it into a glyph. */
  value: number;
  /** `|size - amount| / amount`, which is comparable across units. */
  drift: number;
}

/**
 * Read `value` of `unit` as the nearest size a measuring set holds.
 *
 * A converted amount's decimals are conversion residue, not something a cook
 * typed: 45 ml IS 3.0433 tbsp, and no kitchen measures that. Snapping to the
 * size lattice — rather than to a decimal grid — is what tells residue apart
 * from a real half, because 2.5 tbsp is itself a lattice point while 3.0433's
 * nearest point is 3. No decimal threshold can draw that line: 3.043 is 0.043
 * from 3, and 2.5022 is 0.0022 from 2.5, so whatever keeps the one rounds away
 * the other.
 *
 * @param tolerance - how far a size may sit from `value`, relative to it.
 * @returns null when no size is within the tolerance, and for a unit with no
 * lattice (ml, fl oz, every weight) or a value at or below 0 — every case where
 * the amount has no reading, and the caller shows the stored figure instead. A
 * reading of drift 0 is a real answer, which is why this is not a bare number:
 * "landed exactly on a size" and "found nothing" are opposite outcomes.
 */
export function snapToMeasuringSize(
  value: number,
  unit: string | null,
  tolerance = READING_TOLERANCE,
): MeasureReading | null {
  if (!unit || !Number.isFinite(value) || value <= 0) return null;
  const sizes = MEASURING_SIZES_PER_UNIT[unit];
  if (!sizes) return null;

  const whole = Math.floor(value);
  let best = value;
  let bestDelta = Infinity;
  // The floor and the floor plus one bracket `value` from both sides, so their
  // wholes and sizes are every point it can be nearest to. A whole of 0 offers
  // only its sizes, because 0 is not an amount.
  for (const w of [whole, whole + 1]) {
    if (w < 0) continue;
    for (const candidate of w > 0 ? [w, ...sizes.map((f) => w + f)] : sizes) {
      const delta = Math.abs(candidate - value);
      if (delta < bestDelta) {
        best = candidate;
        bestDelta = delta;
      }
    }
  }
  const drift = bestDelta / value;
  return drift <= tolerance ? { value: best, drift } : null;
}

/**
 * Read both ends of a range, or the value of a single. An end with no reading
 * stays the amount itself. Mirrors convertParsedAmount, and a nearer size is
 * never a smaller one over an ascending lattice, so `min <= max` survives it.
 */
export function snapParsedAmount(
  a: ParsedAmount,
  unit: string | null,
  tolerance = READING_TOLERANCE,
): ParsedAmount {
  const read = (v: number) => snapToMeasuringSize(v, unit, tolerance)?.value ?? v;
  return a.kind === "single"
    ? { kind: "single", value: read(a.value) }
    : { kind: "range", min: read(a.min), max: read(a.max) };
}

/**
 * Read an amount in another unit, the way a line shows it. Four cases, in the
 * order they are decided:
 *
 *   - the unit it is already in: the amount itself, untouched. Converting would
 *     multiply and divide by one constant and only incidentally land back on
 *     the same number, and this case exists to show the recipe's own figure.
 *   - another unit in the same group: converted and read onto the measuring
 *     sizes, because its decimals are conversion residue — 45 ml IS 3.0433
 *     tbsp, which reads as 3.
 *   - across the density boundary: the same reading where the unit has a
 *     lattice, and a glance-rounded figure where it has none. A cup of flour is
 *     125.39 g and the line says 125 g; 200 g of it is 1.5951 cup and the line
 *     says 1⅔, because rounding a size that landed on the lattice is precisely
 *     what would take its glyph away.
 *   - anything that cannot convert: null. The caller falls back to the
 *     recipe's own unit.
 *
 * A cross-group figure is approximate several times over: the rounding, the
 * reading (up to READING_TOLERANCE from the amount) and the density itself,
 * which for flour is the difference between a scooped cup and a spooned one.
 * Nothing here marks it, because the caller keeps the recipe's own figure on
 * the line beside it — that, and not a tighter tolerance, is what makes an
 * inexact headline safe.
 */
export function convertAmountForDisplay(
  amount: ParsedAmount,
  fromUnit: string | null,
  toUnit: string | null,
  densityGPerMl: number | null,
): ParsedAmount | null {
  if (fromUnit === toUnit) return amount;
  const converted = convertParsedAmountWithDensity(amount, fromUnit, toUnit, densityGPerMl);
  // Null already covers every unknown or unconvertible unit, so both groups are
  // known from here and comparing them cannot read undefined === undefined.
  if (!converted || !fromUnit || !toUnit) return null;
  if (UNIT_DEFS[fromUnit].group === UNIT_DEFS[toUnit].group) {
    return snapParsedAmount(converted, toUnit);
  }
  const read = (value: number) =>
    snapToMeasuringSize(value, toUnit)?.value ?? roundForGlance(value);
  return converted.kind === "single"
    ? { kind: "single", value: read(converted.value) }
    : { kind: "range", min: read(converted.min), max: read(converted.max) };
}

/**
 * Choose the unit an amount reads best in, and the size it reads as there.
 *
 * The unit a recipe stores is not the unit a cook measures in. 20 ml is 1.5 tbsp
 * — a tenth over, and the only tablespoon reading it has — but exactly 4 tsp, so
 * every measuring unit is tried and the size sitting closest to the amount wins.
 * A recipe that already states a measure keeps it: its own unit drifts by
 * nothing, so a deliberate 2.7 tbsp reads as itself and 8 tsp stays 8 tsp.
 *
 * @param value - in `storedUnit`, which must be a volume. A weight or a length
 * has no measuring lattice, and `convert` passes a value through unchanged
 * across groups — 454 g asked for in teaspoons is 454 of them — so the guard is
 * on the unit's group and not on whether a lattice happens to be missing.
 * @param tolerance - how far the size may sit from the amount; HINT_TOLERANCE
 * where the reading is a hint beside the recipe's own figure rather than the
 * number standing in for it.
 * @returns null when no unit has a size within the tolerance — the amount is
 * then shown as the recipe states it.
 */
export function readAsMeasure(
  value: number,
  storedUnit: string | null,
  tolerance = READING_TOLERANCE,
): { unit: string; value: number } | null {
  if (!isVolumeUnit(storedUnit) || !Number.isFinite(value) || value <= 0) return null;

  let best: { unit: string; value: number; drift: number } | null = null;
  for (const unit of MEASURE_UNITS) {
    const candidate =
      unit === storedUnit
        ? // The recipe's own figure, shown as stored, so there is nothing to
          // drift from and no scoop count to object to.
          { unit, value, drift: 0 }
        : readConverted(value, storedUnit, unit, tolerance);
    // MEASURE_UNITS runs largest first and the improvement must clear
    // TIE_EPSILON, so equal drifts leave the larger unit holding `best`.
    if (candidate && (!best || candidate.drift < best.drift - TIE_EPSILON)) best = candidate;
  }
  return best && { unit: best.unit, value: best.value };
}

/**
 * Read a COMPUTED volume — a scaled amount, say — as the measure it suits.
 *
 * readAsMeasure trusts the stored unit's figure as the recipe's own, which is
 * right for a figure the recipe states and wrong for one arithmetic produced:
 * ⅔ cup scaled by ⅔ is 0.444 cup, which no cup measure holds, while 7 tbsp sits
 * within 2% of it. Here the stored unit is one more candidate read onto its
 * lattice, exempt from MAX_SCOOPS as the recipe's own unit always is.
 *
 * @returns null when no unit has a size within the tolerance.
 */
export function readComputedAsMeasure(
  value: number,
  storedUnit: string | null,
  tolerance = READING_TOLERANCE,
): { unit: string; value: number } | null {
  if (!isVolumeUnit(storedUnit) || !Number.isFinite(value) || value <= 0) return null;

  let best: { unit: string; value: number; drift: number } | null = null;
  for (const unit of MEASURE_UNITS) {
    const snapped = unit === storedUnit ? snapToMeasuringSize(value, unit, tolerance) : null;
    const candidate =
      unit === storedUnit
        ? snapped && { unit, value: snapped.value, drift: snapped.drift }
        : readConverted(value, storedUnit, unit, tolerance);
    if (candidate && (!best || candidate.drift < best.drift - TIE_EPSILON)) best = candidate;
  }
  return best && { unit: best.unit, value: best.value };
}

/** One candidate for readAsMeasure: `value` converted into `to`, read there. */
function readConverted(
  value: number,
  from: string | null,
  to: (typeof MEASURE_UNITS)[number],
  tolerance: number,
): { unit: string; value: number; drift: number } | null {
  const reading = snapToMeasuringSize(convert(value, from, to), to, tolerance);
  // The cap applies to the size, not to the amount: what a cook counts out is
  // the reading on screen.
  if (!reading || reading.value > MAX_SCOOPS[to]) return null;
  return { unit: to, value: reading.value, drift: reading.drift };
}

/**
 * Read an amount in the other measuring system, for the hint beside a line.
 *
 * Volume in imperial goes through readAsMeasure, because the useful answer is a
 * size in the drawer and not a conversion ("⅔ cup", never "0.59 cup"). Every
 * other pairing is a plain conversion into the unit that system would state the
 * amount in: the largest one the amount reaches, so 454 g is a pound and 340 g
 * is 12 ounces.
 *
 * A range is read at both ends, in the unit its midpoint chooses.
 *
 * @returns null when the amount has no reading in `system` — for an unknown
 * unit, or a volume no measuring size comes within HINT_TOLERANCE of.
 */
export function readAmountInSystem(
  a: ParsedAmount,
  storedUnit: string | null,
  system: UnitSystem,
): { unit: string; amount: ParsedAmount } | null {
  const midpoint = a.kind === "single" ? a.value : (a.min + a.max) / 2;
  const group = storedUnit ? UNIT_DEFS[storedUnit]?.group : undefined;
  if (!storedUnit || !group || !Number.isFinite(midpoint) || midpoint <= 0) return null;

  if (system === "imperial" && group === "volume") {
    const reading = readAsMeasure(midpoint, storedUnit, HINT_TOLERANCE);
    if (!reading) return null;
    return {
      unit: reading.unit,
      amount:
        a.kind === "single"
          ? { kind: "single", value: reading.value }
          : snapParsedAmount(
              convertParsedAmount(a, storedUnit, reading.unit),
              reading.unit,
              HINT_TOLERANCE,
            ),
    };
  }

  const candidates = HINT_UNITS[system][group];
  if (!candidates) return null;
  // The largest unit the amount reaches one of, so grams become a pound at 454
  // and stay grams at 20. The first entry carries anything below all of them.
  const unit =
    candidates.filter((u) => convert(midpoint, storedUnit, u) >= 1).pop() ?? candidates[0];
  return { unit, amount: roundAmountForHint(convertParsedAmount(a, storedUnit, unit)) };
}

// A figure read at a glance carries no more digits than that: whole numbers
// once there are two of them, one decimal below. Shared by the hint beside a
// line and by a cross-group reading in a unit with no measuring sizes, which
// are the two places a converted number stands on its own.
function roundForGlance(value: number): number {
  return roundDecimal(value, Math.abs(value) >= 10 ? 0 : 1);
}

function roundAmountForHint(a: ParsedAmount): ParsedAmount {
  return a.kind === "single"
    ? { kind: "single", value: roundForGlance(a.value) }
    : { kind: "range", min: roundForGlance(a.min), max: roundForGlance(a.max) };
}

export interface ParsedIngredient {
  amount: ParsedAmount;
  unit: string | null;
  /**
   * The unit exactly as the source wrote it ("cups", "Tablespoon"), or null
   * when no unit matched. `unit` is the canonical key, whose `display` is
   * singular ("cup") — reconstructing a line from that turns "2 cups flour"
   * into "2 cup flour", so anything rebuilding source-shaped text uses this.
   */
  unitText: string | null;
  rest: string;
  original: string;
}

export function parseIngredient(str: string): ParsedIngredient | null {
  const m = str.match(AMOUNT_RANGE_RE);
  if (!m) return null;
  const amount = parseAmountToken(m[1]);
  if (!amount) return null;
  // The amount's own match stops at the hyphen in "2-inch": the range branch
  // needs a number after the separator and "inch" is not one. What is left
  // leads with that hyphen, which belongs to neither the amount nor the unit.
  const afterAmount = str.slice(m[0].length).replace(/^[-–—](?=\S)/, "");
  for (const [alias, unitKey] of ALIAS_ENTRIES) {
    const pattern = new RegExp(`^(${escapeRe(alias)})(?=\\s|$)`, "i");
    const um = afterAmount.match(pattern);
    if (um) {
      return {
        amount,
        unit: unitKey,
        unitText: um[0],
        rest: afterAmount.slice(um[0].length).trim(),
        original: str,
      };
    }
  }
  return {
    amount,
    unit: null,
    unitText: null,
    rest: afterAmount.trim(),
    original: str,
  };
}

export type MetricYieldUnit = (typeof METRIC_YIELD_UNITS)[number];

/**
 * A recipe's yield reduced to the four columns that store it: how many, of
 * what, and what the whole recipe weighs.
 */
export interface ParsedYield {
  amount: number;
  /** null when the source named no unit — callers apply SERVINGS_UNIT_FALLBACK. */
  unit: string | null;
  /** null when there is no whole-recipe weight, or its unit isn't metric. */
  weight: { amount: number; unit: MetricYieldUnit } | null;
}

function isMetricYieldUnit(u: string | undefined): u is MetricYieldUnit {
  return (METRIC_YIELD_UNITS as readonly string[]).includes(u?.trim() ?? "");
}

/**
 * The tail of a yield string after its amount, reduced to a unit. Cut at the
 * first bracket or clause break so a parenthetical stays out of the unit
 * ("wraps (about 9 inches each)" → "wraps", "meatballs, serves 3-4" →
 * "meatballs"), then accepted only as 1-3 digit-free words — anything longer or
 * numeric is prose, not a unit, and becomes null rather than a guess.
 */
function unitFromTail(tail: string): string | null {
  const clause = tail.split(/[(,;–—]/)[0].trim();
  if (!clause) return null;
  const words = clause.split(/\s+/);
  if (words.length > 3) return null;
  if (words.some((w) => /\d/.test(w))) return null;
  return clause;
}

/**
 * Whether a yield's unit measures a QUANTITY rather than counting servings.
 * "400g tofu", "300ml", "~1.5 cups" state how much the recipe makes, not how
 * many portions it divides into — reading the number as a serving count scales
 * every ingredient and nutrient by it. Keyed on the first word, so "g tofu"
 * and "cups" both match.
 *
 * This deliberately also rejects a yield like "9 tbsp" that MIGHT mean nine
 * one-tablespoon servings. Which of the two a string means is not recoverable
 * from the string, and the two answers differ by a factor of nine: a null
 * column offers no scaling, where a wrong count silently rewrites the recipe.
 */
function isMeasurementUnit(unit: string): boolean {
  return unitKeyForAlias(unit.split(/\s+/)[0]) !== null;
}

// A yield string's amount must sit at the FRONT, after at most a lead-in word.
// Scanning the whole string instead would take the first number anywhere in it:
// "Enough for one 350g brick of tofu" reads as 350 servings, and every amount
// and nutrient on that recipe is then divided by it, with nothing to flag.
const YIELD_LEAD_IN = `(?:(?:makes|serves|yields?|about|approx\\.?|approximately|~)\\s*)*`;
const YIELD_HEAD_RE = new RegExp(
  `^\\s*${YIELD_LEAD_IN}(${SINGLE_TOKEN}(?:${RANGE_SEP}${SINGLE_TOKEN})?)`,
  "i",
);

/**
 * Reduce any inbound `recipeYield` to the stored columns. This is the ONLY
 * yield parse in the app: it runs at the two inbound Schema.org edges
 * (`draftRecipeDocument`, `createRecipeRow`) and in the backfill, and every
 * reader downstream takes the columns instead.
 *
 * - QuantitativeValue → `value` verbatim (authoritative, no rounding), its
 *   `unitText`, and its `valueReference` when that names a metric unit.
 * - Array → its first element.
 * - String → the amount must be anchored at the front; ranges collapse to their
 *   rounded midpoint ("6-8 servings" → 7), which is what every consumer already
 *   computed.
 *
 * Returns null when there is no amount to be had. Null means UNPARSEABLE, and
 * callers must leave the columns alone and report it — never substitute a
 * default, because a wrong serving count silently rescales a whole recipe.
 */
export function parseYield(
  yld: string | string[] | QuantitativeValue | undefined | null,
): ParsedYield | null {
  if (yld && typeof yld === "object" && !Array.isArray(yld)) {
    if (typeof yld.value !== "number" || !Number.isFinite(yld.value)) return null;
    const vr = yld.valueReference;
    return {
      amount: yld.value,
      unit: yld.unitText?.trim() || null,
      weight:
        vr && typeof vr.value === "number" && vr.value > 0 && isMetricYieldUnit(vr.unitText)
          ? { amount: vr.value, unit: vr.unitText.trim() as MetricYieldUnit }
          : null,
    };
  }
  const raw = Array.isArray(yld) ? yld[0] : yld;
  if (!raw) return null;
  const m = raw.match(YIELD_HEAD_RE);
  if (!m) return null;
  const parsed = parseAmountToken(m[1]);
  if (!parsed) return null;
  const amount =
    parsed.kind === "single"
      ? Math.round(parsed.value)
      : Math.round((parsed.min + parsed.max) / 2);
  if (amount <= 0) return null;
  const unit = unitFromTail(raw.slice(m[0].length));
  if (unit && isMeasurementUnit(unit)) return null;
  return { amount, unit, weight: null };
}
