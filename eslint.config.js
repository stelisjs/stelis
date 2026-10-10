import { createRequire } from "node:module";
import js from "@eslint/js";
import noComments from "eslint-plugin-no-comments";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import sonarjs from "eslint-plugin-sonarjs";
import globals from "globals";
import tseslint from "typescript-eslint";
import publicDocComments from "./eslint-rules/public-doc-comments.js";

const reactVersion = createRequire(import.meta.url)("react/package.json").version;

export default [
  { ignores: ["**/dist/**", "**/.stelis/**"] },
  js.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"],
    languageOptions: { parser: tseslint.parser, globals: globals.node },
    plugins: {
      "no-comments": noComments,
      sonarjs,
      stelis: { rules: { "public-doc-comments": publicDocComments } },
    },
    rules: {
      "no-comments/disallowComments": [
        "error",
        {
          allow: [
            "eslint",
            "global",
            "@ts-",
            "@vitest-environment",
            "/ <reference",
            "\\*",
            "/(?:usr/)?bin/",
          ],
        },
      ],
      "stelis/public-doc-comments": "error",
      "sonarjs/cognitive-complexity": "error",
    },
  },
  { ...tseslint.configs.eslintRecommended, files: ["**/*.{ts,mts,cts,tsx}"] },
  {
    files: ["**/*.{ts,mts,cts,tsx}"],
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: { "no-unused-vars": "off", "@typescript-eslint/no-unused-vars": "error" },
  },
  {
    ...react.configs.flat.recommended,
    files: ["**/*.{jsx,tsx}"],
    settings: { react: { version: reactVersion } },
  },
  { ...react.configs.flat["jsx-runtime"], files: ["**/*.{jsx,tsx}"] },
  { ...reactHooks.configs.flat.recommended, files: ["**/*.{js,mjs,jsx,ts,mts,tsx}"] },
  {
    files: ["**/*.{jsx,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name='svg']",
          message:
            "Use an icon from lucide-react (https://lucide.dev/icons) or Material via @iconify-icons/ic instead of drawing an inline <svg>.",
        },
      ],
    },
  },
  {
    files: ["stelis/src/react/**/*.{ts,tsx}"],
    ignores: ["stelis/src/react/tests/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react",
              importNames: ["useMemo", "useCallback", "memo"],
              message: "React Compiler memoizes this code; write the plain version.",
            },
          ],
        },
      ],
    },
  },
];
