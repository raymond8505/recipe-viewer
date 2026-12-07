import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { userEvent, fn } from "storybook/test";
import IngredientItem from "./IngredientItem";
import { makeScaledIngredient as scaled } from "@/fixtures";

const meta: Meta<typeof IngredientItem> = {
  component: IngredientItem,
  title: "Components/Recipes/IngredientItem",
  parameters: { layout: "centered" },
  decorators: [
    (Story) => (
      <ul className="list-disc pl-6 text-gray-800 text-base">
        <li>
          <Story />
        </li>
      </ul>
    ),
  ],
  args: { onAnchor: fn() },
};

export default meta;
type Story = StoryObj<typeof IngredientItem>;

// Amount is a clickable button; unit select is visible (cups ↔ ml, etc.)
export const Default: Story = {
  args: { ingredient: scaled("2 cups flour") },
};

// No onAnchor → amount renders as plain <span>, no edit button
export const ReadOnly: Story = {
  args: { ingredient: scaled("2 cups flour"), onAnchor: undefined },
};

// Recipe scaled 2x — 2 cups × 2 = 4 cups displayed
export const Scaled: Story = {
  args: { ingredient: scaled("2 cups flour", 2) },
};

// Ingredient without a parseable unit (no unit select rendered)
export const NoUnit: Story = {
  args: { ingredient: scaled("3 cloves garlic") },
};

// Ingredient that cannot be parsed at all → renders as plain text
export const Unparseable: Story = {
  args: { ingredient: scaled("a handful of fresh herbs") },
};

// Range source — display renders both ends with a hyphen
export const RangeAmount: Story = {
  args: { ingredient: scaled("3-5 cloves garlic") },
};

// Range source scaled 2x — both ends double
export const RangeScaled: Story = {
  args: { ingredient: scaled("3-5 cloves garlic", 2) },
};

// Half a cup is a size a measuring set holds, so the line is labelled with it
export const UnicodeFraction: Story = {
  args: { ingredient: scaled("1/2 cup milk") },
};

// Stored in ml and read in the unit it reads best in: 45 ml is 3.0433 tbsp, read
// as the 3 tbsp a kitchen can scoop, with the stored figure kept beside it.
export const SnappedConversion: Story = {
  args: { ingredient: scaled("45 ml olive oil") },
};

export const ReadsInASmallerUnit: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "The unit is whichever one reads closest, not whichever one the size of the amount suggests. 20 ml is 1.35 tbsp, and a half is the only tablespoon size near it — a tenth over. The same amount is 4.06 tsp, which reads as 4 to within 1.4%, so the line drops to teaspoons.",
      },
    },
  },
  args: { ingredient: scaled("20 ml rice vinegar") },
};

export const GlyphReading: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "140 ml is 0.5917 cup, which reads as two thirds — 12.7% over, and the only cup-sized reading it has. The glyph is what a cook looks for in a drawer; the 140 ml beside it is what the recipe says, because a reading this loose is a measure of its own rather than the recipe's figure.",
      },
    },
  },
  args: { ingredient: scaled("140 ml water") },
};

export const AmountWithNoReading: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "3 ml is 0.61 tsp, and half a teaspoon — the nearest size in the drawer — is 18% less than that. Past a seventh of the amount a size stops being a reading of it and starts overstating the recipe, so the line keeps the recipe's own unit and prints no second figure.",
      },
    },
  },
  args: { ingredient: scaled("3 ml vanilla extract") },
};

export const StoredUnitRevealsExactAmount: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Only a converted amount is read onto a measuring size. Choosing the unit the recipe stored — ml here — makes the amount the headline figure, and the parenthetical drops away because the number is now exact.",
      },
    },
  },
  args: { ingredient: scaled("45 ml olive oil") },
  play: async ({ canvas }) => {
    await userEvent.selectOptions(canvas.getByRole("combobox", { name: "unit" }), "ml");
  },
};

export const EditingAGlyphReading: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "The glyph is a label, and the amount under it is a number. Opening the editor on a line that reads ⅔ seeds the input with 0.67, because a text input is where someone types 0.75 and not three quarters — and what is committed anchors the whole recipe, so it has to be a figure.",
      },
    },
  },
  args: { ingredient: scaled("140 ml water") },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: /edit amount/i }));
  },
};

export const EditingAmount: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Clicking the amount reveals a text input. Accepts integers, decimals, fractions (3/4), unicode fractions (½), and mixed (1½). Range input is rejected; single numbers anchor the whole recipe. Committing the value unchanged anchors nothing, so the amount on display need not round-trip.",
      },
    },
  },
  args: { ingredient: scaled("2 cups flour") },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: /edit amount/i }));
  },
};
