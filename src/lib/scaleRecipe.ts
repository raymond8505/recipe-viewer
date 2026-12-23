import { convertWithDensity, isLengthUnit } from "./units";
import type { ScalableRecipe, ScaledIngredient } from "./ScalableRecipe";
import type { ScaleAction, ScaleState } from "./schemas/scale";

// The reducer over ScalableRecipe: (recipe, action) → recipe, for a caller
// that drives scaling with data rather than clicks. Pure and client-safe.
//
// ScalableRecipe answers a request it cannot honour by returning itself, which
// suits a UI (a click on nothing does nothing) and misleads a caller reading
// the result — an unchanged recipe reads as a scale that worked. So every
// precondition the class would swallow is checked here first and thrown.

/** An action that cannot be applied to this recipe; the message says why. */
export class ScaleActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScaleActionError";
  }
}

export interface ScaleStep {
  recipe: ScalableRecipe;
  /** Set when the action was applied, but not exactly as asked (a clamp, a rounding). */
  warning?: string;
}

function findLine(
  recipe: ScalableRecipe,
  ref: Extract<ScaleAction, { type: "anchor_ingredient" }>["ingredient"],
): ScaledIngredient {
  const lines = recipe.ingredients;
  const line = "id" in ref ? lines.find((l) => l.id === ref.id) : lines[ref.index];
  if (!line) {
    const named = "id" in ref ? `id "${ref.id}"` : `index ${ref.index}`;
    throw new ScaleActionError(
      `no ingredient line has ${named} — the recipe has ${lines.length} lines`,
    );
  }
  return line;
}

function midpoint(line: ScaledIngredient): number {
  const a = line.parsed!.amount;
  return a.kind === "single" ? a.value : (a.min + a.max) / 2;
}

export function applyScaleAction(recipe: ScalableRecipe, action: ScaleAction): ScaleStep {
  switch (action.type) {
    case "scale_to_servings":
      return {
        recipe: recipe.scalePortionsTo(action.servings),
        ...(action.servings < 1
          ? { warning: `${action.servings} servings is under one; scaled to 1 serving` }
          : {}),
      };
    case "scale_by_factor":
      return { recipe: recipe.scaleBy(action.factor) };
    case "anchor_ingredient": {
      const line = findLine(recipe, action.ingredient);
      if (!line.parsed) {
        throw new ScaleActionError(
          `line ${line.index} ("${line.original}") has no amount to scale from`,
        );
      }
      if (midpoint(line) <= 0) {
        throw new ScaleActionError(
          `line ${line.index} ("${line.original}") states an amount of 0, which nothing scales from`,
        );
      }
      // Back to the unit the recipe states, which is what the scale is derived
      // against — exactly as IngredientItem.commitEdit converts a typed figure.
      // Null is refused rather than anchored: `convert` would hand back the
      // figure unchanged, and anchoring grams as cups rescales the whole recipe.
      const unit = action.unit ?? line.unit;
      const inLineUnit = convertWithDensity(action.amount, unit, line.unit, line.densityGPerMl);
      if (inLineUnit == null) {
        throw new ScaleActionError(
          line.unit == null
            ? `line ${line.index} ("${line.original}") has no unit, so its amount is a count — omit unit`
            : `line ${line.index} ("${line.original}") is stated in ${line.unit} and cannot be restated from ${unit}: ${
                isLengthUnit(line.unit) || isLengthUnit(unit)
                  ? "a length converts only to another length"
                  : "a volume and a weight convert only through the line's catalog density, and this line has none"
              }`,
        );
      }
      return { recipe: recipe.anchorIngredientAmount(line.index, inLineUnit) };
    }
    case "split_portions": {
      const applied = Math.max(1, Math.round(action.portions));
      return {
        recipe: recipe.splitPortions(action.portions),
        ...(applied !== action.portions
          ? { warning: `${action.portions} portions is not a whole count; split into ${applied}` }
          : {}),
      };
    }
    case "reset":
      return { recipe: recipe.reset() };
  }
}

/**
 * Apply each action in order. A failure names the action it stopped at, and
 * the rest are not applied — each may depend on the ones before it.
 */
export function applyScaleActions(
  recipe: ScalableRecipe,
  actions: readonly ScaleAction[],
): { recipe: ScalableRecipe; warnings: string[] } {
  const warnings: string[] = [];
  let current = recipe;
  actions.forEach((action, i) => {
    try {
      const step = applyScaleAction(current, action);
      current = step.recipe;
      if (step.warning) warnings.push(`actions[${i}] (${action.type}): ${step.warning}`);
    } catch (err) {
      if (err instanceof ScaleActionError) {
        throw new ScaleActionError(`actions[${i}] (${action.type}): ${err.message}`);
      }
      throw err;
    }
  });
  return { recipe: current, warnings };
}

/**
 * The state a caller handed back, checked against the recipe it is meant for.
 *
 * `rangeAnchors` carries an invariant the class relies on and never checks: a
 * key is the index of a RANGE line, and its value is that range's midpoint. A
 * state from another recipe, or from this one before a line was edited, breaks
 * it silently — so it is refused here rather than scaled from.
 */
export function checkScaleState(recipe: ScalableRecipe, state: ScaleState): void {
  const lines = recipe.ingredients;
  for (const [key, value] of Object.entries(state.rangeAnchors)) {
    const line = lines[Number(key)];
    const ok =
      line?.parsed?.amount.kind === "range" && Math.abs(midpoint(line) - value) < 1e-9;
    if (!ok) {
      throw new ScaleActionError(
        `state.rangeAnchors["${key}"] does not match this recipe — pass back the state a previous call returned for the same recipe, or omit state to start from the base`,
      );
    }
  }
}
