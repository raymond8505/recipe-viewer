import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { userEvent, within } from "storybook/test";
import { ingredientRowFixtures } from "@/fixtures";
import IngredientsTable from "./IngredientsTable";

// Note: the "New ingredient" toggle (CreatingIngredient) drives internal
// `showCreate` state, so the click genuinely reveals the create panel — a valid
// visual transition, not a callback assertion.

const meta: Meta<typeof IngredientsTable> = {
  component: IngredientsTable,
  title: "Components/Ingredients/IngredientsTable",
  parameters: { layout: "padded" },
};

export default meta;
type Story = StoryObj<typeof IngredientsTable>;

/**
 * The catalog as the admin sees it: USDA-sourced rows (badge shows the
 * FoodData Central id) alongside manual entries. The main-row nutrition is
 * read-only and scaled to each row's serving (its first portion, or 100 g when
 * it has none); the per-100 g values are editable in a row's details.
 *
 * Last checked is the date a row's data was last verified against a source —
 * an em dash where that has never happened, which is most of a young catalog.
 * The check beside it stamps the current time; it is the only UI route to that
 * date, since an ordinary save is an edit, not a verification.
 */
export const Populated: Story = {
  args: {
    initialIngredients: ingredientRowFixtures,
    initialCount: ingredientRowFixtures.length,
  },
};

/**
 * A fresh install before any recipe has been normalized — points at the two
 * ways the catalog fills up (manual add, or saving a recipe).
 */
export const Empty: Story = {
  args: { initialIngredients: [], initialCount: 0 },
};

/**
 * How the manager page composes this table. The caller has a height to give —
 * `max-h-[24rem]` here stands in for the screenful the app shell hands the
 * page — and the `className` arg passes it down, so the scroll box claims what
 * is left below the search row and the count/pager stays in view. The table is
 * then the only thing that scrolls; the page itself does not.
 */
export const BoundedHeight: Story = {
  args: {
    initialIngredients: ingredientRowFixtures,
    initialCount: ingredientRowFixtures.length,
    className: "flex max-h-[24rem] flex-col",
  },
};

/**
 * A dirty row: editing any cell keeps changes draft-local and reveals the
 * per-row Save. Demonstrates the save affordance without a network call.
 *
 * Also the Mark checked button's disabled state — stamping PATCHes the row,
 * which remounts it and would drop the draft, so the check greys out until
 * the edit is saved. The second row keeps its enabled one for comparison.
 */
export const EditingARow: Story = {
  args: {
    initialIngredients: ingredientRowFixtures.slice(0, 2),
    initialCount: 2,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const nameInput = canvas.getByLabelText("Name for cumin seed");
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "whole cumin seed");
  },
};

/**
 * Expanding a row (chevron in Actions) reveals the detail drawer: a live
 * FDA-style label preview on the left (with a portion selector, so entered
 * amounts can be checked against the physical package label) and the full
 * editable nutrition set — the six columns hidden from the main table plus
 * density — with portions and USDA provenance on the right. `expanded` is
 * internal row state, so the click genuinely changes what's shown.
 */
export const ExpandedDetail: Story = {
  args: {
    initialIngredients: ingredientRowFixtures.slice(0, 2),
    initialCount: 2,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByLabelText("Details for cumin seed"));
  },
};

/**
 * The "New ingredient" toggle opens the create panel (IngredientCreateForm)
 * inline above the table — name, aliases, a portions list seeded with the
 * default 100 g portion, and nutrition entered against a chosen portion.
 */
export const CreatingIngredient: Story = {
  args: {
    initialIngredients: ingredientRowFixtures.slice(0, 2),
    initialCount: 2,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "New ingredient" }));
  },
};

/**
 * Arriving from a deep link — the nutrition breakdown
 * (`/recipes/[id]/ingredients`) links here per matched line as
 * `/ingredients?q=<catalog name>`. The page filters the first page server-side
 * and passes the term down as `initialQuery`, so the box shows what was
 * searched and the list is already narrowed, with no client re-fetch.
 */
export const DeepLinkedSearch: Story = {
  args: {
    initialIngredients: ingredientRowFixtures.slice(0, 1),
    initialCount: 1,
    initialQuery: "cumin seed",
  },
};

/**
 * Long catalogs paginate 50 at a time; the pager only renders past one page.
 */
export const Paginated: Story = {
  args: {
    initialIngredients: ingredientRowFixtures,
    initialCount: 120,
  },
};
