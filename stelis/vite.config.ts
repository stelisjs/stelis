import { dirname, isAbsolute, join, resolve } from "node:path";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const reactSource = join(import.meta.dirname, "src/react");
const compiler = reactCompilerPreset();

const importOutsideReactFromDist: Plugin = {
  name: "import-outside-react-from-dist",
  apply: "build",
  enforce: "pre",
  resolveId(source, importer) {
    if (!importer || !source.startsWith(".")) return null;
    if (resolve(dirname(importer), source).startsWith(`${reactSource}/`)) return null;
    return { id: source, external: "absolute" };
  },
};

export default defineConfig({
  plugins: [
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
  ],
  build: {
    outDir: join(import.meta.dirname, "dist/react"),
    emptyOutDir: false,
    target: "es2023",
    minify: false,
    sourcemap: true,
    lib: { entry: join(reactSource, "index.ts"), formats: ["es"] },
    rolldownOptions: {
      external: (id) => !id.startsWith(".") && !isAbsolute(id) && !id.startsWith("\0"),
      output: {
        preserveModules: true,
        preserveModulesRoot: reactSource,
        entryFileNames: "[name].js",
      },
    },
  },
});
