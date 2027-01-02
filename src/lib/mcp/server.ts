import { ZodError } from "zod";
import { TOOL_SCHEMAS } from "./schemas";
import { RECIPE_TOKEN_TTL_LABEL } from "./recipeToken";
import { TOOL, TOOL_NAMES, type ToolName } from "./toolNames";
import {
  COOKING_NOTES_READ_ONLY,
  IMAGE_FORMAT_LIST,
  INGREDIENT_DETAIL_ONLY_LIST,
  INGREDIENT_SEARCH_MODE,
  METRIC_UNIT_SLASHES,
  NUTRITION_FIELD_LIST,
  RECIPE_INGREDIENT_ON_UPDATE_ERROR,
  RECIPE_INSTRUCTIONS_ON_UPDATE_ERROR,
  RECIPE_SCALARS_ON_UPDATE_ERROR,
  RECIPE_TIMES_ON_UPDATE_ERROR,
  RECIPE_TWO_URLS,
  RECIPE_YIELD_ON_UPDATE_ERROR,
  TBSP_ML_EXAMPLE,
} from "./copy";
import {
  DEFAULT_INGREDIENT_SOURCE,
  NUTRITION_BASIS_REQUIRED,
} from "@/lib/schemas/ingredient";
import { FOOD_PORTION_UNIQUE_RULE } from "@/lib/foodPortions";
import {
  ARCHIVED_RECIPE_STATUS,
  DEFAULT_RECIPE_STATUS,
} from "@/lib/schemas/recipe";
import {
  recipeCreateSimpleInputSchema,
  recipeCreateDetailedInputSchema,
  recipeIdInputSchema,
  recipeImageUploadInputSchema,
  recipeSearchInputSchema,
} from "@/lib/schemas/recipe";
import {
  DEFAULT_SCALE_AMOUNT_MODE,
  recipeScaleInputSchema,
  SCALE_ACTION,
  SCALE_ACTION_TYPES,
  SCALE_AMOUNT_MODES,
  SCALE_STATE_ROUND_TRIP,
} from "@/lib/schemas/scale";
import {
  ingredientCreateToolInputSchema,
  ingredientIdInputSchema,
  ingredientSearchInputSchema,
  ingredientUpdateToolInputSchema,
} from "@/lib/schemas/ingredient";
import {
  clearCookingNotes,
  createIngredient,
  createRecipeDetailed,
  createRecipeSimple,
  deleteIngredient,
  deleteRecipe,
  getIngredient,
  getRecipe,
  getToken,
  parseRecipeUpdateArgs,
  RECIPE_SEARCH_RESULT_FIELDS,
  scaleRecipe,
  searchIngredients,
  searchRecipes,
  ToolError,
  updateIngredient,
  updateRecipe,
  uploadRecipeImage,
} from "./tools";
import {
  JsonRpcErrorCode,
  JsonRpcMethod,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "./types";

// MCP protocol version — the spec uses date-stamped version strings
// (https://modelcontextprotocol.io/specification). Bumping requires
// reviewing the changelog for breaking changes in tools/list and
// tools/call response shapes.
export const PROTOCOL_VERSION = "2024-11-05";
export const SERVER_INFO = { name: "recipe-viewer-mcp", version: "1.0.0" } as const;

interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: Record<string, unknown>;
  call: (args: unknown) => Promise<unknown>;
}

// Keyed by ToolName so a tool with a schema but no implementation — or an
// implementation with no schema — is a compile error rather than a tool that
// silently never lists.
//
// Descriptions interpolate the code they cite (see ./copy and ./toolNames):
// anything that enumerates fields, formats or units, and every mention of
// another tool, is rendered from its source so a rename or a new column can't
// leave an agent following a stale instruction.
const TOOL_IMPLS: {
  [K in ToolName]: Pick<ToolDefinition, "description" | "call">;
} = {
  search_recipes: {
    description: `Search recipes by name, by ingredient (either the catalog row a line is matched to or the recipe's own wording), source, or status. Returns a paginated list with total count; each result is trimmed to { ${RECIPE_SEARCH_RESULT_FIELDS.join(", ")} } — call ${TOOL.get_recipe} with an id for the full schema. Use this before ${TOOL.get_recipe} when you only have a name. ${RECIPE_TWO_URLS}

A query is a case-insensitive SUBSTRING, tried against THREE things, and results come back in that order of priority:

1. the recipe's NAME. A title says what a recipe IS, so every name hit outranks every ingredient hit.
2. the CATALOG name or any ALIAS of an ingredient one of its lines is matched to. This is the arm aliases exist for: it is what lets "cilantro" find a recipe whose line reads "fresh coriander".
3. the recipe's OWN ingredient wording — each line's parsed ingredient name, as the recipe words it.

Within one of those tiers, recipes are ordered by HOW MUCH OF THE RECIPE the matching ingredient accounts for BY WEIGHT: a stew built on the food you asked for outranks one that finishes with a spoonful of it. A match whose lines carry no resolved weight scores zero and still appears, below the weighted ones — absence of a weight is never treated as absence of a match.

Arm 3 is why an unmatched line is no longer invisible: a food the catalog does not cover yet is still findable by the words the recipe itself uses, so a thin result is no longer evidence of a catalog gap. What arm 3 cannot do is bridge wording — it is a substring test on the parsed name, so it finds "coriander" inside "fresh coriander" but will never connect "cilantro" to it. That bridge is arm 2's, and only a matched line has one. When a search comes up empty or reads thin, ${TOOL.search_ingredients} is still how you learn what the catalog calls a food and which spellings it answers to.`,
    call: (args) => searchRecipes(recipeSearchInputSchema.parse(args)),
  },
  search_ingredients: {
    description: `Hybrid keyword + semantic search over the known-ingredient catalog — the FIRST call to make before creating or updating any ingredient. Returns up to \`limit\` rows, each with its aliases, per-100g nutrition (${NUTRITION_FIELD_LIST}) and density_g_per_ml. Density converts volume↔weight: grams = ml × density_g_per_ml (e.g. ${TBSP_ML_EXAMPLE}). Data is USDA FoodData Central or manually curated; null fields mean not yet known.\n\nEVERY RESPONSE NAMES ITS RANKING in \`searchMode\`. \`${INGREDIENT_SEARCH_MODE.hybrid}\` is the normal one, judged below. \`${INGREDIENT_SEARCH_MODE.keyword}\` means semantic matching is temporarily unavailable: those rows were ranked by SPELLING ALONE and each carries a single \`similarity\` (0–1) in place of the three numbers. A near-exact name or alias hit still scores ~1.0 and is still strong evidence — but a row that means your food under wording it does not carry CANNOT surface at all, so a thin or empty \`${INGREDIENT_SEARCH_MODE.keyword}\` result is INCONCLUSIVE and never proof the catalog lacks the food. Retry with one or two bare words from how USDA would name it ("butter", "cumin") before drawing any conclusion, and do NOT let such a result send you to ${TOOL.create_ingredient}: a duplicate row is the one mistake here that is expensive to undo.\n\nJUDGING RESULTS — in \`${INGREDIENT_SEARCH_MODE.hybrid}\` mode each row carries THREE numbers, and picking the wrong one is the common failure:\n• semantic_similarity (0–1) — meaning-based, the closest thing to a match signal: higher is a better match, and the top result is usually the right food. There is no calibrated cutoff, so treat it as a ranking aid and DECIDE BY READING THE NAME, not by a threshold.\n• keyword_similarity (0–1) — spelling overlap against the name and every alias. ~1.0 means a near-exact name/alias hit, which is strong evidence. Low is NOT disqualifying: the catalog names foods the way USDA does ("Butter, without salt") and recipes don't.\n• score — RANKING ONLY. It is a reciprocal-rank fusion of the two, so it is a tiny number by construction: a PERFECT match scores about 0.04, never near 1.0. Use it to order results and for nothing else.\n\nWHEN UNSURE, PREFER THE EXISTING ROW. The two mistakes are not equal: adding an alias to the wrong row is cheap and reversible, while creating a row for a food already in the catalog splits its nutrition across duplicates and is invisible until someone notices. Judge on whether the name denotes the same food ("Butter, without salt" IS unsalted butter; "Butter oil, anhydrous" is not) and do not let a low number alone talk you out of a match.\n\nCheck the aliases on each result: if your recipe's wording is already there, that row is definitively your ingredient and needs no edit. If the row is the right food but your wording is missing, add it with ${TOOL.update_ingredient} (pass the aliases you see here back alongside the new one — the field replaces the whole array).`,
    call: (args) => searchIngredients(ingredientSearchInputSchema.parse(args)),
  },
  get_ingredient: {
    description: `Fetch the full catalog row for an ingredient UUID — includes fields ${TOOL.search_ingredients} results omit (${INGREDIENT_DETAIL_ONLY_LIST}). Get ids from ${TOOL.search_ingredients}. You do NOT need this just to edit aliases: ${TOOL.search_ingredients} already returns them, so you can pass those straight back to ${TOOL.update_ingredient}. Reach for it when you need the USDA provenance or portion list, or when working from an id you did not just search for.`,
    call: (args) => getIngredient(ingredientIdInputSchema.parse(args)),
  },
  create_ingredient: {
    description: `Add a NEW ingredient to the known-ingredient catalog — the last resort, not the first move. Both name (case-insensitively) and fdc_id are unique.\n\nBEFORE CALLING THIS, call ${TOOL.search_ingredients}. The catalog names foods the way USDA does, so the row you want usually already exists under wording you would not have guessed — "Butter, without salt" is the row for "unsalted butter". Check each result's aliases first — if your recipe's wording is already among them, that row is your ingredient and there is nothing to do. If a result is the same food (see ${TOOL.search_ingredients} on judging semantic_similarity) but lacks your wording, that IS still your ingredient: do NOT create a second row. Instead call ${TOOL.update_ingredient} adding your wording to the aliases the search already returned. Teaching an existing row a new alias is the normal, expected outcome — it is how the catalog learns recipe language, and it is nearly always right when create feels tempting.\n\nOnly create when nothing in the catalog is the same food. Put the canonical name in name and the recipe-language wording in aliases: matching searches both, so the aliases are what make the row findable from a recipe line. Give nutrition exactly as your source states it and say what it is measured against: ${NUTRITION_BASIS_REQUIRED} Omit both to create the row with no nutrition. The basis is arithmetic only and stores nothing — list the weights this food is sold or measured in through food_portions ("1/4 package" at 85 g), which is the only field that records them. ${FOOD_PORTION_UNIQUE_RULE} density_g_per_ml converts volume↔weight (grams = ml × density). The matching embedding is derived server-side from name + aliases — you never supply it. source defaults to '${DEFAULT_INGREDIENT_SOURCE}'.`,
    call: (args) => createIngredient(ingredientCreateToolInputSchema.parse(args)),
  },
  update_ingredient: {
    description: `Patch fields on a catalog ingredient — only the fields you pass change. This is also how you TEACH THE CATALOG A NEW NAME: when ${TOOL.search_ingredients} found the right food under wording a recipe would not use, add that recipe wording to this row's aliases rather than creating a second row. Renaming OR changing aliases re-derives the matching embedding server-side (it spans both), which is what makes the new wording findable afterwards. aliases REPLACES the whole array rather than appending — ALWAYS pass the row's existing aliases back alongside the one you are adding, or you will silently delete the names the catalog already learned. ${TOOL.search_ingredients} returns them, so no extra call is needed; use ${TOOL.get_ingredient} if you are working from an id you did not just search for. To change nutrition, give the values as your source states them: ${NUTRITION_BASIS_REQUIRED} The stored nutrition is REPLACED whole by that conversion; the one exception is nutrition: null, which clears it and needs no basis. The basis stores nothing — food_portions is the only field that records named weights, and it too replaces the whole list. ${FOOD_PORTION_UNIQUE_RULE}\n\nWHEN YOU HAVE JUST VERIFIED THIS ROW AGAINST A SOURCE, also pass last_checked with the current time — that stamp is what a curator sweeps for stale rows by, and nothing derives it. Only then: a rename, an alias, or a number you copied without checking leaves it alone.\n\nFails with 'conflict' if the new name (case-insensitive) or fdc_id collides with another row.`,
    call: (args) => updateIngredient(ingredientUpdateToolInputSchema.parse(args)),
  },
  delete_ingredient: {
    description: `PERMANENTLY delete a catalog ingredient (hard delete — there is no archive state, unlike ${TOOL.delete_recipe}). Recipe lines that referenced it keep their parsed text/quantities but detach (their ingredient_id nulls out), so those recipes lose ingredient-derived nutrition until re-matched. Prefer ${TOOL.update_ingredient} to fix a bad row.`,
    call: (args) => deleteIngredient(ingredientIdInputSchema.parse(args)),
  },
  get_recipe: {
    description: `Fetch the full recipe row for a given recipe UUID. \`ingredients\` is the ingredient list: ordered groups ({ name?, ingredients }) of lines, each line being the recipe_ingredients row — id, raw_text, the parsed quantity/unit/name_text, match_status — plus \`ingredient\`, the catalog row it is matched to (per-100g nutrition, density) or null. \`instructions\` is the step list: ordered groups ({ name?, steps }) of { text, name?, seconds? }, where a step's name is its cook-mode timer label and seconds its duration. The base servings are \`servings_amount\` / \`servings_unit\` and the whole recipe's raw weight \`total_weight_amount\` / \`total_weight_unit\` — set them through ${TOOL.update_recipe}'s \`servings\` / \`total_weight\`. The three times are \`prep_time\` / \`cook_time\` / \`total_time\`, in SECONDS, set through that tool's \`times\` (which speaks ISO 8601). Every other field the recipe has is top level too — \`name\`, \`image\`, \`description\`, \`notes\`, \`cooking_notes\`. \`metadata.schema\` is NOT where any of them lives: it holds only recipeCuisine and recipeCategory, plus a \`nutrition\` block derived from the ingredient catalog on this read and never stored — its \`servingSize\` comes from the servings columns. Keep each line's id when you send the list back through ${TOOL.update_recipe}. ${RECIPE_TWO_URLS}`,
    call: (args) => getRecipe(recipeIdInputSchema.parse(args)),
  },
  scale_recipe: {
    description: `Scale a recipe deterministically, with the same arithmetic the app uses. Quote each line's \`text\` rather than doing the math yourself. READ-ONLY: nothing is saved. To change what a recipe makes as written, set ${TOOL.update_recipe}'s \`servings\`.

The arguments are a reducer: \`recipe\` is the base (a stored recipe by id, or an unsaved one inline), \`state\` is where to start, and \`actions\` are applied to it in order — each one of ${SCALE_ACTION_TYPES.join(", ")}. The answer carries the resulting \`state\`. ${SCALE_STATE_ROUND_TRIP}

${SCALE_ACTION.scale_by_factor} is relative to the recipe AS WRITTEN, so replaying the same actions always gives the same answer. ${SCALE_ACTION.anchor_ingredient} names a line by the \`id\` or \`index\` each answer reports (a stored recipe's ids are the ones ${TOOL.get_recipe} returns). A recipe that states no serving count scales from 1 serving, its whole self — \`servings.baseIsDefault\` says when that is so — and its nutrition is the whole recipe's.

Each line answers with \`text\`, the scaled line as one string, stated in the \`amounts\` mode asked for (${SCALE_AMOUNT_MODES.join(" or ")}, default ${DEFAULT_SCALE_AMOUNT_MODE}). Rounded reads an amount onto a size a kitchen measures ("7 tbsp sugar", where the arithmetic says 0.444 cup) and gives the exact figure in the line's \`note\`; exact states the scaled amount in the line's own unit, unrounded. A parenthesised figure is the recipe's own equivalent where it states one ("4 lb (1.8 kg) brisket"), scaled with the line; otherwise, after ≈, the same amount in the other measuring system. \`reading\` is the headline as numbers, and \`inRecipeUnit\` always the unrounded amount in the unit the line states. \`nutrition\` is per displayed portion at this scale and split, null unless every line is matched to the ingredient catalog (an inline recipe never is).

An action that cannot apply — a line with no amount, a unit with no conversion path to the line's — FAILS the call, naming actions[i]; nothing after it runs. One applied inexactly (a clamp, a rounding) succeeds with a \`warnings\` entry.`,
    call: (args) => scaleRecipe(recipeScaleInputSchema.parse(args)),
  },
  get_token: {
    description: `Mint a short-lived (${RECIPE_TOKEN_TTL_LABEL}) bearer token scoped to a single recipe UUID. Required to authenticate agent-facing HTTP endpoints such as the multipart image upload (POST /api/recipes/<id>/upload-image) — call this first, then pass the returned token as \`Authorization: Bearer <token>\`. The token only works for the recipe id you pass here. Returns { token, recipeId, expiresInSeconds }.`,
    call: (args) => getToken(recipeIdInputSchema.parse(args)),
  },
  create_recipe_detailed: {
    description: `The long way round. ${TOOL.create_recipe_simple} creates a recipe from the same ingredient lines and HowTo steps with no wrapper object, and is what you want unless you need one of the three things it cannot express: a structured recipeYield carrying the recipe's total weight, an explicit status, or a source that is not the url's host. Needing none of them, use that tool — this one asks for strictly more and stores the same recipe.

Insert a new recipe row from a Schema.org Recipe object; defaults status to '${DEFAULT_RECIPE_STATUS}'. The server turns schema.recipeIngredient and schema.recipeInstructions into ingredient and instruction groups — read them back as \`ingredients\` and \`instructions\` via ${TOOL.get_recipe}. Give recipeYield's valueReference the recipe's raw weight in metric units (${METRIC_UNIT_SLASHES}) whenever the recipe states one, since that weight is what the per-serving nutrition is figured from; the server parses the yield once into the servings and total-weight columns, which is what ${TOOL.update_recipe} edits from then on. ${COOKING_NOTES_READ_ONLY} ${RECIPE_TWO_URLS} The response is the stored recipe with both urls named, so link a person to \`pageUrl\`.`,
    call: (args) => createRecipeDetailed(recipeCreateDetailedInputSchema.parse(args)),
  },
  create_recipe_simple: {
    description: `Create a recipe. This is the tool to reach for first, whether the recipe comes off a web page or you are writing it with the user. The arguments ARE the recipe, with no wrapper object: the field names are Schema.org's, so a page's JSON-LD Recipe can be pasted in as its fields, but this is not a conformant Recipe and you are not held to one. If the page publishes no JSON-LD, write these fields yourself from what it says. Keys this app has no use for are ignored rather than rejected, so a whole blob can go in as-is.

Do not look anything up first: the server parses every ingredient line and matches it against the ingredient catalog itself, then leaves whatever it cannot match unmatched for a person to fix in the app. That happens after this call returns, so the response cannot tell you which lines matched — open the returned url, or call ${TOOL.get_recipe}, to see.

The recipe defaults status to '${DEFAULT_RECIPE_STATUS}', and no image is stored from the page — set one afterwards with ${TOOL.upload_recipe_image}. Returns the new recipe's id and url, and nothing else. That url is the recipe's page on this instance — pass an upstream url and you still get the new page back, not the page you scraped.`,
    call: (args) => createRecipeSimple(recipeCreateSimpleInputSchema.parse(args)),
  },
  update_recipe: {
    description: `Patch fields on an existing recipe — only the fields you pass change. The recipe's own scalars are top-level arguments: \`name\`, \`description\`, \`notes\`, \`image\`. ${RECIPE_TWO_URLS} \`sourceUrl\` is the only one you can set; \`pageUrl\` follows from the recipe's id. Sending \`url\` FAILS the call rather than being ignored. \`schema\` carries what is left of the stored Schema.org blob (recipeCuisine, recipeCategory) and is merged into it, not replaced. The three times are the top-level \`times\` argument. ${RECIPE_SCALARS_ON_UPDATE_ERROR} ${RECIPE_INGREDIENT_ON_UPDATE_ERROR} ${RECIPE_INSTRUCTIONS_ON_UPDATE_ERROR} ${RECIPE_YIELD_ON_UPDATE_ERROR} ${RECIPE_TIMES_ON_UPDATE_ERROR} \`total_weight.unit\` must be one of ${METRIC_UNIT_SLASHES}. Rewording a line re-opens which catalog ingredient it names: the server re-matches that line after this call returns, and a re-match that finds nothing leaves it unmatched. So the ingredient lines in the response carry no match at all — no \`ingredient_id\`, no \`match_status\`, no \`ingredient\` — because any match here could be one that run is replacing. Read matches from ${TOOL.get_recipe} once they have settled. ${COOKING_NOTES_READ_ONLY}`,
    call: (args) => updateRecipe(parseRecipeUpdateArgs(args)),
  },
  clear_cooking_notes: {
    description:
      "Clear a recipe's cooking notes. This is the ONLY agent-writable path for cookingNotes — use it only when the user explicitly asks to clear the notes, e.g. after you've applied them.",
    call: (args) => clearCookingNotes(recipeIdInputSchema.parse(args)),
  },
  delete_recipe: {
    description: `Soft-delete a recipe by setting its status to '${ARCHIVED_RECIPE_STATUS}'. Reversible via ${TOOL.update_recipe}.`,
    call: (args) => deleteRecipe(recipeIdInputSchema.parse(args)),
  },
  upload_recipe_image: {
    description: `Set a recipe's image (Supabase Storage + schema.image). Two ways to provide the image: (1) imageUrl when it is reachable at a public http(s) URL — pass it as the imageUrl argument and the server fetches, validates, and uploads it (do NOT fetch it yourself or base64-encode a URL); (2) a local file when you have shell access — this tool does NOT take file bytes; instead first call the ${TOOL.get_token} tool with this recipe's id to obtain a short-lived (${RECIPE_TOKEN_TTL_LABEL}) upload token, then: curl -H "Authorization: Bearer <token-from-${TOOL.get_token}>" -F "file=@<path>" <origin>/api/recipes/<id>/upload-image (same origin as this MCP server; the route returns 401 without a valid token; it sets schema.image by default — add -F "updateSchema=false" only to upload the bytes without repointing the recipe) — the <origin> domain may need to be in your shell/network allowlist for the curl to reach it. Accepts ${IMAGE_FORMAT_LIST}.`,
    call: (args) => uploadRecipeImage(recipeImageUploadInputSchema.parse(args)),
  },
};

export const TOOLS: ToolDefinition[] = TOOL_NAMES.map((name) => ({
  name,
  description: TOOL_IMPLS[name].description,
  inputSchema: TOOL_SCHEMAS[name],
  call: TOOL_IMPLS[name].call,
}));

// Keyed by plain string: the lookup argument is whatever a JSON-RPC caller sent.
const toolByName = new Map<string, ToolDefinition>(TOOLS.map((t) => [t.name, t]));

export async function handleJsonRpc(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  // Notifications (no id) get no response per JSON-RPC 2.0.
  if (req.id == null) return null;
  const id = req.id;

  if (req.method === JsonRpcMethod.INITIALIZE) {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (req.method === JsonRpcMethod.TOOLS_LIST) {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      },
    };
  }

  if (req.method === JsonRpcMethod.TOOLS_CALL) {
    const params = (req.params ?? {}) as { name?: string; arguments?: unknown };
    const tool = params.name ? toolByName.get(params.name) : undefined;
    if (!tool) {
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: JsonRpcErrorCode.INVALID_PARAMS,
          message: `Unknown tool: ${params.name}`,
        },
      };
    }

    try {
      const result = await tool.call(params.arguments ?? {});
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result) }],
        },
      };
    } catch (err) {
      if (err instanceof ToolError) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: `${err.code}: ${err.message}` }],
          },
        };
      }
      // Argument validation failures otherwise surface as a raw JSON issues
      // array with no framing — an agent got stuck retrying against exactly
      // that. Name the tool and each offending field so the caller can fix
      // the arguments instead of guessing.
      if (err instanceof ZodError) {
        const detail = err.issues
          .map((i) => `${i.path.length > 0 ? i.path.join(".") : "(arguments)"}: ${i.message}`)
          .join("; ");
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              { type: "text", text: `invalid_arguments: ${params.name} — ${detail}` },
            ],
          },
        };
      }
      const message = err instanceof Error ? err.message : "Tool execution failed";
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: message }],
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: {
      code: JsonRpcErrorCode.METHOD_NOT_FOUND,
      message: `Method not found: ${req.method}`,
    },
  };
}
