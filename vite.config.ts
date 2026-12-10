import { dirname, isAbsolute, join, resolve } from "node:path";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins, type Plugin } from "vite-plus";

const reactSource = join(import.meta.dirname, "stelis/src/react");
const adapters = [
  "api-client",
  "cloudflare",
  "fs",
  "http",
  "mcp",
  "postgres",
  "pty",
  "sqlite",
];
const nodeOnlyAdapters = adapters.filter(
  (adapter) => !["api-client", "http", "sqlite"].includes(adapter),
);

const importOutsideReactFromDist: Plugin = {
  name: "import-outside-react-from-dist",
  apply: "build",
  enforce: "pre",
  resolveId(source, importer) {
    if (!importer || !source.startsWith(".")) {
      return null;
    }
    if (resolve(dirname(importer), source).startsWith(`${reactSource}/`)) {
      return null;
    }
    return { id: source, external: "absolute" };
  },
};

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    printWidth: 80,
    sortPackageJson: false,
    ignorePatterns: [".claude/settings.local.json"],
  },
  lint: {
    plugins: ["react", "typescript", "oxc"],
    ignorePatterns: ["**/node_modules/**", "**/dist/**", "**/.stelis/**"],
    rules: {
      curly: ["error", "all"],
      "react/rules-of-hooks": "error",
      "react/only-export-components": ["warn", { allowConstantExport: true }],
      "no-comments/disallowComments": [
        "error",
        {
          allow: [
            "eslint",
            "oxlint",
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
      "stelis/no-inline-svg": "error",
      "stelis/no-cross-ui-imports": "error",
      "stelis/one-command-per-component": "error",
      "stelis/no-zod-extend": "error",
      "no-nested-ternary": "error",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    overrides: [
      layer("core", {
        patterns: [
          outside(
            "adapters",
            "main",
            "platforms",
            "client",
            "cli",
            "react",
            "testing",
          ),
          {
            regex: "^(?!\\.|zod(/|$)|uuidv7$)",
            message: "core/ imports only zod and uuidv7.",
          },
        ],
      }),
      layer("shared", {
        patterns: [
          outside(
            "core",
            "adapters",
            "main",
            "platforms",
            "client",
            "cli",
            "react",
            "testing",
          ),
          { regex: "^(?!\\.)", message: "shared/ imports no packages." },
        ],
      }),
      ...adapters.map((adapter) =>
        layer(`adapters/${adapter}`, { patterns: adapterRules(adapter) }),
      ),
      layer("adapters/http/web", {
        patterns: [
          ...adapterRules("http"),
          {
            regex: "^(express|ws|vite)(/|$)|^(\\.\\./)+(express|ui)/",
            message:
              "adapters/http/web/ runs on every runtime: no Express, ws, Vite, express/ or ui/.",
          },
        ],
      }),
      layer("main", {
        patterns: [
          outside("platforms", "client", "cli", "react", "testing"),
          {
            regex: `^\\.\\./adapters/(${[...nodeOnlyAdapters, "http/express", "http/ui"].join("|")})/|^\\.\\./adapters/(sqlite/node-sqlite|sqlite/log-file|api-client/machine-socket)\\.js$`,
            message:
              "main/ runs on every runtime: of the adapters it imports only http/web/, sqlite/ without node-sqlite.ts and log-file.ts, and api-client/ without machine-socket.ts.",
          },
          {
            regex: "^(express|ws|vite|pg|node-pty)(/|$)",
            message:
              "main/ runs on every runtime: no Express, ws, Vite, pg or node-pty.",
          },
          {
            group: ["node:*", "!node:async_hooks", "!node:crypto"],
            message:
              "main/ runs on every runtime: of the node: modules it imports only node:async_hooks and node:crypto.",
          },
        ],
      }),
      layer("platforms/cloudflare", {
        patterns: [
          outside("client", "cli", "react", "testing"),
          {
            regex: "^(\\.\\./)+node/",
            message: "platforms/cloudflare/ does not import platforms/node/.",
          },
        ],
      }),
      layer("platforms/node", {
        patterns: [
          outside("client", "cli", "react", "testing"),
          {
            regex: "^(\\.\\./)+cloudflare/",
            message: "platforms/node/ does not import platforms/cloudflare/.",
          },
        ],
      }),
      layer("client", {
        patterns: [
          outside("adapters", "main", "platforms", "cli", "react", "testing"),
        ],
      }),
      layer("cli", {
        patterns: [
          outside("adapters", "react", "testing"),
          {
            regex: "^(\\.\\./)+platforms/cloudflare/",
            message: "cli/ imports only platforms/node/ of the platforms.",
          },
        ],
      }),
      layer(
        "react",
        {
          paths: [
            {
              name: "react",
              importNames: ["useMemo", "useCallback", "memo"],
              message:
                "React Compiler memoizes this code; write the plain version.",
            },
          ],
          patterns: [
            outside("adapters", "main", "platforms", "cli", "testing"),
          ],
        },
        "**/*.{ts,tsx}",
      ),
      {
        files: ["stelis/src/**/tests/**"],
        rules: { "no-restricted-imports": "off" },
      },
      {
        files: ["templates/**"],
        rules: { "vite-plus/prefer-vite-plus-imports": "off" },
      },
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
      "eslint-plugin-no-comments",
      "./eslint-rules/plugin.js",
    ],
  },
  plugins: lazyPlugins(() => {
    const compiler = reactCompilerPreset();
    return [
      importOutsideReactFromDist,
      react(),
      babel({
        presets: [
          {
            ...compiler,
            rolldown: {
              ...compiler.rolldown,
              applyToEnvironmentHook: () => true,
              filter: {
                ...compiler.rolldown.filter,
                id: { include: `${reactSource}/**`, exclude: "**/tests/**" },
              },
            },
          },
        ],
      }),
    ];
  }),
  build: {
    outDir: join(import.meta.dirname, "stelis/dist/react"),
    emptyOutDir: false,
    target: "es2023",
    minify: false,
    sourcemap: true,
    lib: { entry: join(reactSource, "index.ts"), formats: ["es"] },
    rolldownOptions: {
      external: (id) =>
        !id.startsWith(".") && !isAbsolute(id) && !id.startsWith("\0"),
      output: {
        preserveModules: true,
        preserveModulesRoot: reactSource,
        entryFileNames: "[name].js",
      },
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: [
            "stelis/src/**/tests/**/*.test.{ts,tsx}",
            "plugins/**/tests/**/*.test.ts",
            "bots/**/tests/**/*.test.ts",
            "eslint-rules/tests/*.test.ts",
          ],
          exclude: [
            "stelis/src/**/tests/**/*.integration.test.{ts,tsx}",
            "stelis/src/**/tests/**/*.worker.test.ts",
          ],
          testTimeout: 30_000,
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["stelis/src/**/tests/**/*.integration.test.{ts,tsx}"],
          testTimeout: 45_000,
          hookTimeout: 45_000,
        },
      },
      cloudflareProject("cloudflare", "cloudflare-api", "api"),
      cloudflareProject(
        "cloudflare-no-roles",
        "cloudflare-api-no-roles",
        "no-roles",
      ),
    ],
  },
});

function cloudflareProject(name: string, fixture: string, test: string) {
  return {
    plugins: [
      import("@cloudflare/vitest-plugin").then(({ cloudflareTest }) =>
        cloudflareTest({
          wrangler: {
            configPath: join(
              import.meta.dirname,
              "stelis/test/fixtures",
              fixture,
              "wrangler.toml",
            ),
          },
          miniflare: { bindings: { STELIS_TOKEN: "secret" } },
        }),
      ),
    ],
    test: {
      name,
      include: [`stelis/src/platforms/cloudflare/tests/${test}.worker.test.ts`],
    },
  };
}

function layer(dir: string, restrictions: object, files = "**/*.ts") {
  return {
    files: [`stelis/src/${dir}/${files}`],
    rules: {
      "no-restricted-imports": ["error", restrictions] as ["error", object],
    },
  };
}

function adapterRules(adapter: string) {
  return [
    outside("main", "platforms", "client", "cli", "react", "testing"),
    {
      regex: `^(\\.\\./)+(${adapters.filter((other) => other !== adapter).join("|")})/`,
      message:
        "An adapter never imports another adapter; main/ and platforms/ wire them together.",
    },
  ];
}

function outside(...dirs: string[]) {
  return {
    regex: `^(\\.\\./)+(${dirs.join("|")})/`,
    message: `This layer does not import ${dirs.map((dir) => `${dir}/`).join(", ")}.`,
  };
}
