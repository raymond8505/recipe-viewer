import nextConfig from "eslint-config-next/core-web-vitals";

const NO_UI_FETCH =
  "Call the API through a named wrapper in src/lib/api/* (recipes.ts, ingredients.ts, auth.ts), not fetch.";

const config = [
  { ignores: [".next/**", "public/**", "storybook-static/**", "node_modules/**"] },
  ...nextConfig,
  {
    rules: {
      // react-hooks v7 introduced these rules targeting React 19 patterns.
      // The codebase is on React 18 where these patterns (sync setState in effects,
      // "latest ref" idiom) are valid and recommended.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
    },
  },
  {
    // UI code reaches the API only through the named wrappers in src/lib/api/*.
    files: ["src/components/**", "src/hooks/**"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: NO_UI_FETCH },
      ],
      "no-restricted-properties": [
        "error",
        { object: "window", property: "fetch", message: NO_UI_FETCH },
        { object: "globalThis", property: "fetch", message: NO_UI_FETCH },
      ],
    },
  },
];

export default config;
