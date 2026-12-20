import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { userEvent } from "storybook/test";
import UnitSelector from "./UnitSelector";
// Densities come from real catalog rows: flour 0.53 g/ml, olive oil 0.92, and
// the deliberate null on yellow onion.
import { flourRowFixture, oliveOilRowFixture, yellowOnionRowFixture } from "@/fixtures";
import { convertAmountForDisplay, formatMeasureAmount, getUnitDisplay, parseAmountToken } from "@/lib/units";

/**
 * Holds the pick, and reads the amount out in it through the same
 * convertAmountForDisplay path a recipe line takes — so each story shows what
 * an option does to an amount, not only that it is on offer.
 */
function ConversionDemo({
  amount,
  unit,
  densityGPerMl,
  rest,
}: {
  amount: string;
  unit: string | null;
  densityGPerMl: number | null;
  /** The rest of the line, after the unit: the ingredient it measures. */
  rest: string;
}) {
  const [picked, setPicked] = useState(unit ?? "");
  const parsed = parseAmountToken(amount);
  const converted = parsed ? convertAmountForDisplay(parsed, unit, picked, densityGPerMl) : null;
  return (
    // Amount, dropdown, then the ingredient, in the order a recipe line puts them.
    <div className="flex items-baseline gap-1 text-base text-gray-800">
      <span>
        <span className="text-sm text-muted-foreground">
          {amount} {unit && getUnitDisplay(unit)} →
        </span>{" "}
        {converted ? formatMeasureAmount(converted) : "can't convert"}
      </span>
      <UnitSelector unit={unit} densityGPerMl={densityGPerMl} value={picked} onChange={setPicked} />
      <span>{rest}</span>
    </div>
  );
}

const meta: Meta<typeof UnitSelector> = {
  component: UnitSelector,
  title: "Components/Recipes/UnitSelector",
  parameters: { layout: "centered" },
};

export default meta;
type Story = StoryObj<typeof UnitSelector>;

const pick = (unit: string): Story["play"] =>
  async ({ canvas }) => {
    await userEvent.selectOptions(canvas.getByRole("combobox", { name: "unit" }), unit);
  };

export const VolumeNoDensity: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "A line with no catalog row, which is the common case on a recipe page. Volumes restate as volumes, read onto the measuring sizes: 2 cups is 32 tbsp. The weights are offered but disabled, under a label that says why.",
      },
    },
  },
  render: () => <ConversionDemo amount="2" unit="cup" densityGPerMl={null} rest="whole milk" />,
  play: pick("tbsp"),
};

export const WithinGroupSnap: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "90 ml is 6.09 tbsp. The conversion is read onto the tablespoon lattice, not rounded to a decimal grid, so the residue disappears and the line says 6.",
      },
    },
  },
  render: () => <ConversionDemo amount="90" unit="ml" densityGPerMl={null} rest="distilled white vinegar" />,
  play: pick("tbsp"),
};

export const VolumeToWeight: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Flour is 0.53 g/ml in the catalog, so both groups are on offer and enabled, the line's own group first. Two cups is 250.78 g, read at a glance as 251.",
      },
    },
  },
  render: () => <ConversionDemo amount="2" unit="cup" densityGPerMl={flourRowFixture.density_g_per_ml} rest={flourRowFixture.name} />,
  play: pick("g"),
};

export const WeightToVolume: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "The boundary is crossed in both directions, and a weight asked for in cups lands on the measuring sizes: 200 g of flour is 1.5951 cup, whose nearest size in the drawer is 1⅔. It is snapped before it is rounded, which is why it shows a glyph and not 1.7.",
      },
    },
  },
  render: () => <ConversionDemo amount="200" unit="g" densityGPerMl={flourRowFixture.density_g_per_ml} rest={flourRowFixture.name} />,
  play: pick("cup"),
};

export const GlanceRoundedWeight: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "A tablespoon of olive oil is 13.604 g. Grams have no measuring lattice to land on, so the figure is rounded for a glance: whole numbers from 10 up, one decimal below.",
      },
    },
  },
  render: () => <ConversionDemo amount="1" unit="tbsp" densityGPerMl={oliveOilRowFixture.density_g_per_ml} rest={oliveOilRowFixture.name} />,
  play: pick("g"),
};

export const NoDensityCatalogRow: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Yellow onion is in the catalog with no density — USDA ships it no volume portions and the estimator declined — so nothing converts this line to a weight. The weights are still offered, disabled, under a label that says why: a cook who came looking for grams learns the catalog cannot answer, where dropping them silently says nothing. It also keeps the control the same size as the line above it. Both effects live inside the closed dropdown, so this story is a record of the markup rather than a picture of it.",
      },
    },
  },
  render: () => <ConversionDemo amount="1" unit="cup" densityGPerMl={yellowOnionRowFixture.density_g_per_ml} rest={`${yellowOnionRowFixture.name}, diced`} />,
};

export const LengthCrossesNothing: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "A length states the size of one object, so it restates only as another length. This line has flour's density and the weights are still absent, because no density answers what a piece that big weighs. With one group on offer the dropdown carries no headings at all. 2 inches is 5.08 cm.",
      },
    },
  },
  render: () => <ConversionDemo amount="2" unit="inch" densityGPerMl={flourRowFixture.density_g_per_ml} rest="piece ginger" />,
  play: pick("cm"),
};

export const UnknownUnit: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "A unit the converter does not know gets a dropdown of itself alone. There is nothing to restate it as, and the amount stays as written.",
      },
    },
  },
  render: () => <ConversionDemo amount="1" unit="pinch" densityGPerMl={null} rest="saffron threads" />,
};
