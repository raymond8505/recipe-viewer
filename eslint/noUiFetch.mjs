// UI code reaches the API only through the named wrappers in src/lib/api/*.
const message =
  "Call the API through a named wrapper in src/lib/api/* (recipes.ts, ingredients.ts, auth.ts), not fetch.";

const noUiFetch = {
  files: ["src/components/**", "src/hooks/**"],
  rules: {
    "no-restricted-globals": ["error", { name: "fetch", message }],
    "no-restricted-properties": [
      "error",
      { object: "window", property: "fetch", message },
      { object: "globalThis", property: "fetch", message },
    ],
  },
};

export default noUiFetch;
