import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { userEvent, fn } from "storybook/test";
import IngredientItem from "./IngredientItem";
import { ingredientFixtures, makeScaledIngredient as scaled } from "@/fixtures";

// A line restates itself across the volume/weight boundary only when the
// catalog knows its food's density, and `scaled` takes a catalog row to give it
// one. So every story below that passes no row is an UNMATCHED line: its
// dropdown carries the other group disabled, under a label saying why. That is
// the common case on a recipe page, which is why it is also the default here.
const [, flour, oliveOil, , onion] = ingredientFixtures;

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
          "3 ml is 0.61 tsp, and half a teaspoon — the nearest size in the drawer — is 18% less than that. Past a seventh of the amount a size stops being able to stand in for the recipe's figure, so the line keeps the 3 ml. It is still the only useful thing to say about 3 ml in a US kitchen, so it moves to the hint, where the approximate sign is what makes it honest.",
      },
    },
  },
  args: { ingredient: scaled("3 ml vanilla extract") },
};

export const WeightHintsAcrossSystems: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "The hint is not only for volumes. A weight read in the unit the recipe stores shows the largest imperial unit the amount reaches — a pound here, ounces below one. Weights have no measuring lattice: a pound is not scooped in thirds, so this is a conversion rounded for a glance rather than a size.",
      },
    },
  },
  args: { ingredient: scaled("454 g lean ground chicken") },
};

export const StoredUnitRevealsExactAmount: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Choosing the unit the recipe stored — ml here — makes the stored amount the headline figure, and the hint flips rather than disappearing: with nothing left to repeat, it crosses to the other system and shows the size a cook would reach for, marked approximate.",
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

export const CrossGroupConversion: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Flour is 0.53 g/ml in the catalog, so two cups of it can be asked for in grams: 250.78, which the line reads at a glance as 251. The recipe's own figure stays beside it, exact and unmarked — a density-derived headline absorbs the rounding, the measuring-size reading, and the density's own spread, which for flour is the difference between a scooped cup and a spooned one. The figure in brackets is what makes showing it safe.",
      },
    },
  },
  args: { ingredient: scaled("2 cups flour", 1, flour) },
  play: async ({ canvas }) => {
    await userEvent.selectOptions(canvas.getByRole("combobox", { name: "unit" }), "g");
  },
};

export const WeightReadAsAMeasure: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "The boundary is crossed in both directions, and a weight asked for in cups lands on the measuring sizes like any other conversion: 200 g of flour is 1.5951 cup, whose nearest size in the drawer is 1⅔. The glyph is why the reading is snapped before it is rounded — 1.7 is the same number and names nothing you own.",
      },
    },
  },
  args: { ingredient: scaled("200 g flour", 1, flour) },
  play: async ({ canvas }) => {
    await userEvent.selectOptions(canvas.getByRole("combobox", { name: "unit" }), "cup");
  },
};

export const NoDensityDisablesTheOtherGroup: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Yellow onion is in the catalog with no density — USDA ships it no volume portions and the estimator declined — so nothing converts this line to a weight. The weights are still offered, disabled, under a label that says why: a cook who came looking for grams learns the catalog cannot answer, where dropping them silently says nothing. It also keeps the control the same size as the line above it. Both effects live inside the closed dropdown, so this story is a record of the markup rather than a picture of it.",
      },
    },
  },
  args: { ingredient: scaled("1 cup onion, diced", 1, onion) },
};

export const GlanceRoundedWeight: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "A tablespoon of olive oil is 13.604 g and the line says 14, because grams have no measuring lattice to land on and a figure read at a glance carries no more digits than that. The rounding is also why committing this amount untouched anchors nothing: re-deriving the recipe's scale from 14 g would move every other line by the 2.9% the display rounded away.",
      },
    },
  },
  args: { ingredient: scaled("1 tbsp olive oil", 1, oliveOil) },
  play: async ({ canvas }) => {
    await userEvent.selectOptions(canvas.getByRole("combobox", { name: "unit" }), "g");
  },
};

export const LengthCrossesNothing: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "A length states the size of one object, so it restates only as another length — this line is matched to a food whose density IS known and the weights are still absent, because no density answers what a piece that big weighs. With one group on offer the dropdown carries no headings at all.",
      },
    },
  },
  args: { ingredient: scaled("2-inch piece ginger", 1, flour) },
};
