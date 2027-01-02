import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn } from "storybook/test";
import TimeYieldStats from "./TimeYieldStats";

const meta: Meta<typeof TimeYieldStats> = {
  component: TimeYieldStats,
  title: "Components/Recipes/TimeYieldStats",
  parameters: {
    layout: "fullscreen",
  },
  args: {
    prepTime: "15 min",
    cookTime: "45 min",
    totalTime: "1 hr",
    servingsAmount: 4,
    servingsUnit: "servings",
  },
};

export default meta;

type Story = StoryObj<typeof TimeYieldStats>;

/** The full band: three times plus a static servings stat from the columns. */
export const Default: Story = {};

/**
 * When the recipe is scalable (currentServings set), the servings cell becomes
 * a +/− stepper instead of a static value.
 */
export const WithServingsControl: Story = {
  args: {
    currentServings: 4,
    onServingsChange: fn(),
  },
};

/**
 * An object-form (QuantitativeValue) yield: the scalable stepper is labeled
 * with the yield's own unit ("kebabs") instead of the generic "Servings".
 */
export const QuantitativeValueYield: Story = {
  args: {
    servingsAmount: 4,
    servingsUnit: "kebabs",
    currentServings: 4,
    onServingsChange: fn(),
  },
};

/**
 * A recipe that states no serving count still scales: the stepper counts from
 * one serving, the whole recipe as written.
 */
export const ScalableWithoutServingCount: Story = {
  args: {
    servingsAmount: null,
    servingsUnit: null,
    currentServings: 1,
    onServingsChange: fn(),
  },
};

/** Missing stats are skipped — the grid simply has fewer cells. */
export const TimesOnly: Story = {
  args: {
    servingsAmount: null,
  },
};

/**
 * Edit mode, the shape RecipeDetail actually renders: all four cells become
 * inputs at once. The times are HH:MM over the persisted values, and the
 * servings cell edits BASE servings — both the count and its unit — unlike the
 * stepper, which only scales the display.
 */
export const Editing: Story = {
  args: {
    servingsEdit: {
      value: "4",
      onChange: fn(),
      unit: "servings",
      onUnitChange: fn(),
    },
    timesEdit: {
      prep: { value: "0:15", onChange: fn() },
      cook: { value: "0:45", onChange: fn() },
      total: { value: "1:00", onChange: fn() },
    },
  },
};

/**
 * A recipe with nothing recorded still shows the full band while editing — the
 * recipe that has never had a cook time is exactly the one that needs
 * somewhere to type one.
 */
export const EditingEmptyRecipe: Story = {
  args: {
    prepTime: undefined,
    cookTime: undefined,
    totalTime: undefined,
    servingsAmount: null,
    servingsEdit: { value: "", onChange: fn(), unit: "", onUnitChange: fn() },
    timesEdit: {
      prep: { value: "", onChange: fn() },
      cook: { value: "", onChange: fn() },
      total: { value: "", onChange: fn() },
    },
  },
};

/**
 * Saving: every cell is disabled together, so the band can't be edited while
 * the write is in flight.
 */
export const EditingWhileSaving: Story = {
  args: {
    servingsEdit: {
      value: "4",
      onChange: fn(),
      unit: "servings",
      onUnitChange: fn(),
      disabled: true,
    },
    timesEdit: {
      prep: { value: "0:15", onChange: fn(), disabled: true },
      cook: { value: "0:45", onChange: fn(), disabled: true },
      total: { value: "1:00", onChange: fn(), disabled: true },
    },
  },
};
