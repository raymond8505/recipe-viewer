// The scaling contract: what a caller may ask a ScalableRecipe to do, and the
// state it hands back to continue from. Client-safe — the reducer that applies
// it (src/lib/scaleRecipe.ts) is pure, and only the MCP tool reaches a row.

import { z } from "zod";
import { UNIT_NAMES } from "@/lib/units";
import { recipeIngredientsInputSchema } from "./recipe";

/** A line named by its `RecipeIngredient.id`, or by its position in reading order. */
export const ingredientRefSchema = z.union([
  z.strictObject({ id: z.string().min(1) }),
  z.strictObject({ index: z.int().min(0) }),
]);

export const scaleActionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("scale_to_servings"),
    servings: z.number().positive(),
  }),
  z.strictObject({
    type: z.literal("scale_by_factor"),
    factor: z.number().positive(),
  }),
  z.strictObject({
    type: z.literal("anchor_ingredient"),
    ingredient: ingredientRefSchema,
    amount: z.number().positive(),
    unit: z.enum(UNIT_NAMES).optional(),
  }),
  z.strictObject({
    type: z.literal("split_portions"),
    portions: z.number().positive(),
  }),
  z.strictObject({ type: z.literal("reset") }),
]);

export type ScaleAction = z.infer<typeof scaleActionSchema>;
export type ScaleActionType = ScaleAction["type"];

/** Every action type, in declaration order — what descriptions enumerate. */
export const SCALE_ACTION_TYPES: readonly ScaleActionType[] = scaleActionSchema.options.map(
  (option) => option.shape.type.value,
);

/** Identity map for naming one action in prose, so a rename fails the build there too. */
export const SCALE_ACTION = Object.fromEntries(
  SCALE_ACTION_TYPES.map((type) => [type, type]),
) as { [K in ScaleActionType]: K };

/**
 * How a caller continues from a returned state, said once: in the tool
 * description, on the `state` field, and in the error a mismatched state
 * raises.
 */
export const SCALE_STATE_ROUND_TRIP =
  "Pass back the `state` a previous call returned for the same recipe to continue from it, or omit `state` to start from the recipe as written.";

/**
 * `ScalableRecipeState` on the wire. JSON object keys are strings, so
 * `rangeAnchors` is keyed by a line index written as digits.
 */
export const scaleStateSchema = z.strictObject({
  ingredientScale: z.number().positive(),
  nutritionPortions: z.int().min(1).nullable(),
  rangeAnchors: z.record(z.string().regex(/^\d+$/), z.number().positive()),
});

export type ScaleState = z.infer<typeof scaleStateSchema>;

/**
 * The recipe to scale: a stored one by id, or a draft given inline as its
 * ingredient groups and serving count. Strict on both sides, so an argument
 * carrying an id AND lines is rejected rather than silently read as one.
 */
export const scaleRecipeSourceSchema = z.union([
  z.strictObject({ id: z.string().min(1) }),
  z.strictObject({
    ingredients: recipeIngredientsInputSchema,
    servings: z
      .strictObject({
        amount: z.number().positive(),
        unit: z.string().trim().min(1).optional(),
      })
      .optional(),
  }),
]);

/**
 * How a scaled line's amounts are stated: `rounded` onto the sizes a kitchen
 * measures in, each rounding noted with the exact figure; or `exact`, in the
 * unit the recipe states at full precision. The first is the default.
 */
export const SCALE_AMOUNT_MODES = ["rounded", "exact"] as const;
export type ScaleAmountMode = (typeof SCALE_AMOUNT_MODES)[number];
export const DEFAULT_SCALE_AMOUNT_MODE: ScaleAmountMode = "rounded";

/** The cap on one call's action list — a sanity bound, not a cost limit. */
export const SCALE_ACTIONS_MAX = 50;

export const recipeScaleInputSchema = z.strictObject({
  recipe: scaleRecipeSourceSchema,
  state: scaleStateSchema.optional(),
  actions: z.array(scaleActionSchema).max(SCALE_ACTIONS_MAX).default([]),
  amounts: z.enum(SCALE_AMOUNT_MODES).default(DEFAULT_SCALE_AMOUNT_MODE),
});

export type RecipeScaleInput = z.infer<typeof recipeScaleInputSchema>;
