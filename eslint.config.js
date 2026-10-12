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
  ...layer("core", {
    patterns: [
      outside("adapters", "main", "client", "cli", "react", "testing"),
      { regex: "^(?!\\.|zod(/|$)|uuidv7$)", message: "core/ imports only zod and uuidv7." },
    ],
  }),
  ...layer("shared", {
    patterns: [
      outside("core", "adapters", "main", "client", "cli", "react", "testing"),
      { regex: "^(?!\\.)", message: "shared/ imports no packages." },
    ],
  }),
  ...["fs", "http", "mcp", "postgres", "pty"]
    .map((adapter) =>
      layer(`adapters/${adapter}`, {
        patterns: [
          outside("main", "client", "cli", "react", "testing"),
          {
            regex: `^(\\.\\./)+(${["fs", "http", "mcp", "postgres", "pty"]
              .filter((other) => other !== adapter)
              .join("|")})/`,
            message: "An adapter never imports another adapter; main/ wires them together.",
          },
        ],
      }),
    )
    .flat(),
  ...layer("client", { patterns: [outside("adapters", "main", "cli", "react", "testing")] }),
  ...layer("cli", { patterns: [outside("adapters", "react", "testing")] }),
  ...layer("react", {
    paths: [
      {
        name: "react",
        importNames: ["useMemo", "useCallback", "memo"],
        message: "React Compiler memoizes this code; write the plain version.",
      },
    ],
    patterns: [outside("adapters", "main", "cli", "testing")],
    files: "**/*.{ts,tsx}",
  }),
];

function layer(dir, { files = "**/*.ts", ...restrictions }) {
  return [
    {
      files: [`stelis/src/${dir}/${files}`],
      ignores: ["stelis/src/**/tests/**"],
      rules: { "no-restricted-imports": ["error", restrictions] },
    },
  ];
}

function outside(...dirs) {
  return {
    regex: `^(\\.\\./)+(${dirs.join("|")})/`,
    message: `This layer does not import ${dirs.map((dir) => `${dir}/`).join(", ")}.`,
  };
}
