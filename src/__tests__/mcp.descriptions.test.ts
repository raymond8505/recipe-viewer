// @vitest-environment node
//
// Drift guards for the MCP tool descriptions and JSON schemas.
//
// The descriptions are the agent's entire instruction surface, and most of what
// they assert about the code is enforced by the compiler (see ./copy,
// ./toolNames, the exhaustiveKeys arrays). These cover what the type system
// cannot see: JSON-Schema property keys (the schemas are structurally
// `object`), the rendered prose strings, and the array/registry agreement that
// only exists at runtime.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/env", () => ({
  env: {
    OAUTH_JWT_SECRET: "test-secret-must-be-at-least-32-characters-long!",
    MCP_PUBLIC_URL: "http://localhost:3000",
    MAX_IMAGE_BYTES: 4_000_000,
  },
}));
vi.mock("@/lib/recipes", () => ({
  getRecipes: vi.fn(),
  getRecipeById: vi.fn(),
  createRecipeRow: vi.fn(),
  updateRecipeRow: vi.fn(),
  archiveRecipe: vi.fn(),
  RecipeRepoError: class RecipeRepoError extends Error {},
}));
vi.mock("@/lib/supabase", () => ({
  getSupabaseClient: vi.fn(),
  // ingredients.ts builds INGREDIENT_COLUMNS at module load via selectColumns.
  selectColumns: () => (cols: readonly string[]) => cols.join(", "),
}));

import { TOOLS } from "@/lib/mcp/server";
import { TOOL_SCHEMAS } from "@/lib/mcp/schemas";
import { TOOL, TOOL_NAMES } from "@/lib/mcp/toolNames";
import {
  ingredientCreateInputSchema,
  NUTRITION_BASIS_REQUIRED,
} from "@/lib/schemas/ingredient";
import { FOOD_PORTION_UNIQUE_RULE } from "@/lib/foodPortions";
import {
  COOKING_NOTES_READ_ONLY,
  IMAGE_FORMAT_LIST,
  INGREDIENT_SEARCH_MODE,
  METRIC_UNIT_OR_LIST,
  METRIC_UNIT_SLASHES,
  orList,
  RECIPE_INGREDIENT_ON_UPDATE_ERROR,
  RECIPE_INSTRUCTIONS_ON_UPDATE_ERROR,
  RECIPE_TIMES_ON_UPDATE_ERROR,
  RECIPE_TWO_URLS,
  TIME_UPDATE_ARGS,
  TBSP_ML_EXAMPLE,
  URL_ON_UPDATE_ERROR,
} from "@/lib/mcp/copy";
import { NUTRITION_FIELDS } from "@/lib/nutritionFields";
import {
  DEFAULT_INGREDIENT_SOURCE,
  INGREDIENT_SOURCES,
} from "@/lib/schemas/ingredient";
import {
  ARCHIVED_RECIPE_STATUS,
  DEFAULT_RECIPE_STATUS,
  INGREDIENT_LINE_MAX_LENGTH,
} from "@/lib/schemas/recipe";
import { IMAGE_CONTENT_TYPES } from "@/lib/imageTypes";
import {
  DEFAULT_SCALE_AMOUNT_MODE,
  recipeScaleInputSchema,
  SCALE_ACTION_TYPES,
  SCALE_AMOUNT_MODES,
  SCALE_STATE_ROUND_TRIP,
} from "@/lib/schemas/scale";
import { UNIT_NAMES } from "@/lib/units";

const descriptionOf = (name: string) => {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool named ${name}`);
  return tool.description;
};

const ALL_DESCRIPTIONS = TOOLS.map((t) => t.description).join("\n");

describe("MCP tool registry", () => {
  it("implements exactly the tools TOOL_NAMES declares, in order", () => {
    expect(TOOLS.map((t) => t.name)).toEqual([...TOOL_NAMES]);
  });

  it("has a JSON schema for every tool and no orphan schemas", () => {
    expect(Object.keys(TOOL_SCHEMAS).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("gives every tool the schema registered under its own name", () => {
    for (const tool of TOOLS) {
      expect(tool.inputSchema).toBe(TOOL_SCHEMAS[tool.name]);
    }
  });
});

describe("cross-tool citations", () => {
  // ${TOOL.x} makes a rename fail the build, but only where it was used. This
  // catches a tool name typed straight into a sentence and then left behind.
  it("only ever names tools that exist", () => {
    // scale_recipe's action types share its prefix and are not tools; they
    // are cited from their own list, which is guarded below.
    const actionTypes: readonly string[] = SCALE_ACTION_TYPES;
    const cited = new Set(
      (
        [ALL_DESCRIPTIONS, JSON.stringify(TOOL_SCHEMAS)]
          .join("\n")
          .match(/\b(?:search|get|create|update|delete|clear|upload|scale)_[a-z_]+\b/g) ?? []
      ).filter((name) => !actionTypes.includes(name)),
    );
    expect([...cited].sort()).toEqual(
      [...cited].filter((name) => (TOOL_NAMES as readonly string[]).includes(name)).sort(),
    );
  });

  it("actually cites something (the scanner isn't matching an empty set)", () => {
    expect(ALL_DESCRIPTIONS).toContain("search_ingredients");
  });
});

describe("scale_recipe's action contract", () => {
  const actions = TOOL_SCHEMAS.scale_recipe.properties.actions.items.oneOf;

  it("offers exactly the actions the validator takes, in its order", () => {
    expect(actions.map((a) => a.properties.type.const)).toEqual([...SCALE_ACTION_TYPES]);
  });

  it("names every action in the description, as one list", () => {
    expect(descriptionOf(TOOL.scale_recipe)).toContain(SCALE_ACTION_TYPES.join(", "));
  });

  it("offers an anchor in the units a parsed line carries", () => {
    const anchor = actions.find((a) => a.properties.type.const === "anchor_ingredient");
    expect(anchor?.properties).toMatchObject({ unit: { enum: [...UNIT_NAMES] } });
  });

  it("offers the amounts modes the validator takes, with the default it applies", () => {
    expect(TOOL_SCHEMAS.scale_recipe.properties.amounts).toMatchObject({
      enum: [...SCALE_AMOUNT_MODES],
      default: DEFAULT_SCALE_AMOUNT_MODE,
    });
    expect(recipeScaleInputSchema.parse({ recipe: { id: "r1" } }).amounts).toBe(
      DEFAULT_SCALE_AMOUNT_MODE,
    );
    expect(descriptionOf(TOOL.scale_recipe)).toContain(SCALE_AMOUNT_MODES.join(" or "));
  });

  it("states the state round trip on the field and in the description", () => {
    expect(TOOL_SCHEMAS.scale_recipe.properties.state.description).toContain(
      SCALE_STATE_ROUND_TRIP,
    );
    expect(descriptionOf(TOOL.scale_recipe)).toContain(SCALE_STATE_ROUND_TRIP);
  });
});

describe("nutrition field list", () => {
  it("exposes every nutrient in the create_ingredient JSON schema", () => {
    const properties =
      TOOL_SCHEMAS.create_ingredient.properties.nutrition.properties;
    expect(Object.keys(properties)).toEqual([...NUTRITION_FIELDS]);
  });

  it("names every nutrient in the search_ingredients description", () => {
    const description = descriptionOf("search_ingredients");
    for (const field of NUTRITION_FIELDS) {
      expect(description).toContain(field);
    }
  });

  it("renders the nutrients as one parenthesised list, not scattered mentions", () => {
    expect(descriptionOf("search_ingredients")).toContain(
      `per-100g nutrition (${NUTRITION_FIELDS.join(", ")})`,
    );
  });
});

describe("rendered prose constants", () => {
  it("derives the tbsp example from the unit table", () => {
    expect(TBSP_ML_EXAMPLE).toBe("1 tbsp = 14.79 ml");
  });

  it("uses that one example in both the tool description and the schema", () => {
    expect(descriptionOf("search_ingredients")).toContain(TBSP_ML_EXAMPLE);
    expect(
      TOOL_SCHEMAS.create_ingredient.properties.density_g_per_ml.description,
    ).toContain(TBSP_ML_EXAMPLE);
  });

  it("keeps the similarity guidance free of stale numeric thresholds", () => {
    // The scores were recalibrated when catalog names became USDA descriptions;
    // pinned here (not just on the HTTP response) so an interpolated number
    // can't quietly reintroduce one.
    expect(descriptionOf("search_ingredients")).not.toMatch(/0\.85|0\.6\b/);
  });

  it("names every search mode the ingredient tool can answer with", () => {
    // The mode is the agent's only signal for which score fields it got, so a
    // mode the tool can return but the description never mentions is a number
    // the agent has no instruction for.
    const description = descriptionOf("search_ingredients");
    for (const mode of Object.values(INGREDIENT_SEARCH_MODE)) {
      expect(description).toContain(`\`${mode}\``);
    }
  });

  it("tells an agent not to read a degraded result as an empty catalog", () => {
    // The expensive mistake in keyword mode: a semantic-only match can't
    // surface, and an agent that reads the gap as "absent" creates a duplicate.
    const description = descriptionOf("search_ingredients");
    expect(description).toContain("INCONCLUSIVE");
    expect(description).toContain(TOOL.create_ingredient);
  });

  it("accounts for all three search arms and their precedence", () => {
    // The search matches on the recipe name, a matched line's catalog
    // name/alias, and the recipe's own parsed line wording (db/migrations/0027
    // + 0029). An agent ranks its own next move on this precedence, so a
    // description naming fewer arms than the SQL has sends it to
    // search_ingredients to explain a gap search does not have.
    const description = descriptionOf("search_recipes");
    expect(description).toContain("NAME");
    expect(description).toContain("ALIAS");
    expect(description).toContain("OWN ingredient wording");
    expect(description).toContain("BY WEIGHT");
    // A line with no catalog match is still searched, by its own wording, so
    // any sentence claiming otherwise contradicts the third arm.
    expect(description).not.toContain("is NOT searched");
  });

  it("renders every accepted image format in the upload description", () => {
    expect(IMAGE_FORMAT_LIST).toBe("PNG, JPEG, or WebP");
    for (const { label } of Object.values(IMAGE_CONTENT_TYPES)) {
      expect(descriptionOf("upload_recipe_image")).toContain(label);
    }
  });

  it("renders the metric yield units in both forms", () => {
    expect(METRIC_UNIT_SLASHES).toBe("g/kg/ml/l");
    expect(METRIC_UNIT_OR_LIST).toBe('"g", "kg", "ml", or "l"');
    expect(descriptionOf("create_recipe_detailed")).toContain(METRIC_UNIT_SLASHES);
    expect(descriptionOf("update_recipe")).toContain(METRIC_UNIT_SLASHES);
  });

  it("joins lists deterministically regardless of length", () => {
    expect(orList([])).toBe("");
    expect(orList(["a"])).toBe("a");
    expect(orList(["a", "b"])).toBe("a or b");
    expect(orList(["a", "b", "c"])).toBe("a, b, or c");
  });
});

describe("enum defaults", () => {
  it("documents the source default the validator actually applies", () => {
    expect(TOOL_SCHEMAS.create_ingredient.properties.source.enum).toEqual(
      INGREDIENT_SOURCES,
    );
    expect(descriptionOf("create_ingredient")).toContain(
      `source defaults to '${DEFAULT_INGREDIENT_SOURCE}'`,
    );
  });

  it("documents the statuses the repo writes", () => {
    for (const tool of ["create_recipe_detailed", "create_recipe_simple"] as const) {
      expect(descriptionOf(tool)).toContain(
        `defaults status to '${DEFAULT_RECIPE_STATUS}'`,
      );
    }
    expect(descriptionOf("delete_recipe")).toContain(
      `status to '${ARCHIVED_RECIPE_STATUS}'`,
    );
  });
});

// Two create tools is a choice an agent has to make before it has read either
// one, and the names alone do not say which is the default — so the detailed
// one has to hand the ordinary case over. These pin that handoff and the shape
// difference the choice turns on.
describe("the two recipe-create tools", () => {
  it("sends create_recipe_detailed's callers to the simple tool by default", () => {
    expect(descriptionOf("create_recipe_detailed")).toContain(TOOL.create_recipe_simple);
  });

  // The simple tool is listed first so an agent reading tools/list meets the
  // default before the exception.
  it("lists the simple tool ahead of the detailed one", () => {
    expect(TOOL_NAMES.indexOf(TOOL.create_recipe_simple)).toBeLessThan(
      TOOL_NAMES.indexOf(TOOL.create_recipe_detailed),
    );
  });

  it("takes the recipe's fields flat, with no wrapper and no status", () => {
    const { properties } = TOOL_SCHEMAS.create_recipe_simple;
    expect(properties).toHaveProperty("recipeIngredient");
    expect(properties).toHaveProperty("recipeInstructions");
    expect(properties).not.toHaveProperty("schema");
    expect(properties).not.toHaveProperty("status");
    expect(properties).not.toHaveProperty("source");
  });

  // A pasted JSON-LD blob carries keys this app has no use for; a client that
  // validates arguments against the schema must not reject the call for them.
  it("lets a whole JSON-LD blob through for the validator to trim", () => {
    expect(TOOL_SCHEMAS.create_recipe_simple.additionalProperties).toBe(true);
  });

  // The string spelling is what makes this the easy tool, and it is listed
  // first for that reason; the object spellings are what keep a recipe with
  // groups, sections or timers from having to drop to create_recipe_detailed.
  it("offers lines and steps in both spellings, the plain string first", () => {
    const { properties } = TOOL_SCHEMAS.create_recipe_simple;
    expect(properties.recipeIngredient.items.oneOf.map((form) => form.type)).toEqual([
      "string",
      "object",
    ]);
    expect(properties.recipeInstructions.items.oneOf.map((form) => form.type)).toEqual([
      "string",
      "object",
      "object",
    ]);
  });

  // A client validating arguments against this schema must reject exactly the
  // lines the server's validator would, so the cap is one constant.
  it("caps an ingredient line where the validator caps it, in both spellings", () => {
    const [asString, asObject] =
      TOOL_SCHEMAS.create_recipe_simple.properties.recipeIngredient.items.oneOf;
    expect(asString.maxLength).toBe(INGREDIENT_LINE_MAX_LENGTH);
    expect(asObject.properties.name.maxLength).toBe(INGREDIENT_LINE_MAX_LENGTH);
  });

  // A section's steps are HowToSteps, so both places that take one must offer
  // the same fields — including timeRequired, or a timer inside a section has
  // nowhere to be declared.
  it("describes a section's steps with the same HowToStep shape as a top-level step", () => {
    const [, topLevelStep, section] =
      TOOL_SCHEMAS.create_recipe_simple.properties.recipeInstructions.items.oneOf;
    expect(section.properties.itemListElement.items).toBe(topLevelStep);
    expect(Object.keys(topLevelStep.properties)).toEqual([
      "@type",
      "text",
      "name",
      "timeRequired",
    ]);
  });
});

// Four tools answer with both urls and the fifth surface is the error a bare
// `url` raises, so the account of which is which is one constant interpolated
// into each. These catch a second copy typed into a sentence by hand — the
// drift that a shared constant cannot prevent by itself.
describe("the two-urls account", () => {
  const ANSWERS_WITH_BOTH_URLS = [
    TOOL.search_recipes,
    TOOL.get_recipe,
    TOOL.create_recipe_detailed,
    TOOL.update_recipe,
  ] as const;

  for (const tool of ANSWERS_WITH_BOTH_URLS) {
    it(`gives ${tool} the shared wording`, () => {
      expect(descriptionOf(tool)).toContain(RECIPE_TWO_URLS);
    });
  }

  it("states it once per description, not twice", () => {
    for (const tool of ANSWERS_WITH_BOTH_URLS) {
      expect(descriptionOf(tool).split(RECIPE_TWO_URLS)).toHaveLength(2);
    }
  });

  it("is the wording a bare url is rejected with", () => {
    expect(URL_ON_UPDATE_ERROR).toContain(RECIPE_TWO_URLS);
  });
});

// Ignoring cookingNotes is a silent outcome on a successful call, so both
// tools that take a schema say so in the same words, and the field itself
// repeats it where a caller filling the schema will read it.
describe("the cookingNotes read-only contract", () => {
  for (const tool of ["create_recipe_detailed", "update_recipe"] as const) {
    it(`states the rule in ${tool}'s description`, () => {
      expect(descriptionOf(tool)).toContain(COOKING_NOTES_READ_ONLY);
    });
  }

  it("names the one tool that may write it", () => {
    expect(COOKING_NOTES_READ_ONLY).toContain(TOOL.clear_cooking_notes);
  });

  it("states it on the schema field it constrains", () => {
    expect(
      TOOL_SCHEMAS.update_recipe.properties.schema.properties.cookingNotes.description,
    ).toContain("READ-ONLY");
  });
});

describe("update_recipe's ingredient contract", () => {
  // An agent must be able to get the payload shape right from the docs alone.
  // Both description surfaces carry the same words the tool throws on failure,
  // so reading and failing teach the same lesson — and the shared constant is
  // what stops the three drifting apart.
  it("states the rule in the tool description", () => {
    expect(descriptionOf("update_recipe")).toContain(
      RECIPE_INGREDIENT_ON_UPDATE_ERROR,
    );
  });

  it("states the rule on the schema field it constrains", () => {
    expect(TOOL_SCHEMAS.update_recipe.properties.schema.description).toContain(
      RECIPE_INGREDIENT_ON_UPDATE_ERROR,
    );
  });

  it("is the message the tool actually throws", async () => {
    const { updateRecipe } = await import("@/lib/mcp/tools");
    await expect(
      updateRecipe({ id: "r1", schema: { recipeIngredient: ["1 egg"] } as never }),
    ).rejects.toMatchObject({ message: RECIPE_INGREDIENT_ON_UPDATE_ERROR });
  });
});

describe("update_recipe's time contract", () => {
  // The times twin of the blocks around it: one constant, three surfaces.
  it("states the rule in the tool description", () => {
    expect(descriptionOf("update_recipe")).toContain(RECIPE_TIMES_ON_UPDATE_ERROR);
  });

  it("states the rule on the schema field it constrains", () => {
    expect(TOOL_SCHEMAS.update_recipe.properties.schema.description).toContain(
      RECIPE_TIMES_ON_UPDATE_ERROR,
    );
  });

  it("is the message the tool actually throws", async () => {
    const { updateRecipe } = await import("@/lib/mcp/tools");
    await expect(
      updateRecipe({ id: "r1", schema: { cookTime: "PT5M" } as never }),
    ).rejects.toMatchObject({ message: RECIPE_TIMES_ON_UPDATE_ERROR });
  });

  it("offers the times as a top-level argument and nowhere inside schema", () => {
    const update = TOOL_SCHEMAS.update_recipe.properties;
    expect(Object.keys(update.times.properties)).toEqual(["prep", "cook", "total"]);
    for (const key of Object.keys(TIME_UPDATE_ARGS)) {
      expect(update.schema.properties).not.toHaveProperty(key);
    }
  });

  it("still advertises the ISO times on create, which is a Schema.org edge", () => {
    // They left `update_recipe`, not the create door: a scrape speaks
    // `prepTime`, and the server reduces it to the column once. The two tools
    // shared one JSON Schema const, so removing the keys from the stored shape
    // would have silently taken them off create as well.
    const created = TOOL_SCHEMAS.create_recipe_detailed.properties.schema.properties;
    for (const key of Object.keys(TIME_UPDATE_ARGS)) {
      expect(created).toHaveProperty(key);
    }
  });
});

describe("update_recipe's instruction contract", () => {
  // The instructions twin of the block above: one constant, three surfaces.
  it("states the rule in the tool description", () => {
    expect(descriptionOf("update_recipe")).toContain(
      RECIPE_INSTRUCTIONS_ON_UPDATE_ERROR,
    );
  });

  it("states the rule on the schema field it constrains", () => {
    expect(TOOL_SCHEMAS.update_recipe.properties.schema.description).toContain(
      RECIPE_INSTRUCTIONS_ON_UPDATE_ERROR,
    );
  });

  it("offers the instructions field the rule points at", () => {
    expect(TOOL_SCHEMAS.update_recipe.properties).toHaveProperty("instructions");
    expect(TOOL_SCHEMAS.update_recipe.properties.schema.properties).not.toHaveProperty(
      "recipeInstructions",
    );
  });

  it("is the message the tool actually throws", async () => {
    const { updateRecipe } = await import("@/lib/mcp/tools");
    await expect(
      updateRecipe({ id: "r1", schema: { recipeInstructions: [{ text: "Mix." }] } as never }),
    ).rejects.toMatchObject({ message: RECIPE_INSTRUCTIONS_ON_UPDATE_ERROR });
  });
});

// The two fields agents kept conflating. Both contracts are single constants
// interpolated into every model-facing surface AND raised as the failure, so
// an agent that reads the docs and one that learns by failing are told the
// same thing in the same words.
describe("the nutrition basis contract", () => {
  for (const tool of ["create_ingredient", "update_ingredient"] as const) {
    it(`states the rule in ${tool}'s description`, () => {
      expect(descriptionOf(tool)).toContain(NUTRITION_BASIS_REQUIRED);
    });
  }

  it("states the rule on the nutrition field it constrains", () => {
    expect(
      TOOL_SCHEMAS.create_ingredient.properties.nutrition.description,
    ).toContain(NUTRITION_BASIS_REQUIRED);
  });

  it("states the rule on the basis field itself", () => {
    expect(
      TOOL_SCHEMAS.create_ingredient.properties.nutrition_basis_g.description,
    ).toContain(NUTRITION_BASIS_REQUIRED);
  });

  // A number, not a portion object — the shape difference is what makes the
  // field unconfusable with food_portions, so it is worth pinning.
  it("offers the basis as a plain positive number on both tools", () => {
    for (const tool of ["create_ingredient", "update_ingredient"] as const) {
      const field = TOOL_SCHEMAS[tool].properties.nutrition_basis_g;
      expect(field.type).toBe("number");
      expect(field.exclusiveMinimum).toBe(0);
    }
  });

  it("declares the dependency machine-readably on create", () => {
    expect(TOOL_SCHEMAS.create_ingredient.dependentRequired).toEqual({
      nutrition: ["nutrition_basis_g"],
    });
  });

  // The field that caused two separate agent spirals must be gone, not merely
  // de-emphasised — a stale mention would send an agent looking for it.
  it("names no nutrition_portion anywhere on the wire", () => {
    const wire =
      JSON.stringify(TOOLS.map((t) => t.description)) + JSON.stringify(TOOL_SCHEMAS);
    expect(wire).not.toMatch(/nutrition_portion/);
  });
});

describe("the food_portions uniqueness contract", () => {
  it("states the rule on the field it constrains", () => {
    expect(
      TOOL_SCHEMAS.create_ingredient.properties.food_portions.description,
    ).toContain(FOOD_PORTION_UNIQUE_RULE);
  });

  for (const tool of ["create_ingredient", "update_ingredient"] as const) {
    it(`states the rule in ${tool}'s description`, () => {
      expect(descriptionOf(tool)).toContain(FOOD_PORTION_UNIQUE_RULE);
    });
  }

  it("is the wording the validator raises", () => {
    const result = ingredientCreateInputSchema.safeParse({
      name: "test",
      food_portions: [
        { gramWeight: 85, modifier: "cup" },
        { gramWeight: 90, modifier: "cup" },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain(FOOD_PORTION_UNIQUE_RULE);
    }
  });
});
