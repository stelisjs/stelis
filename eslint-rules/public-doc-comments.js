import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { defineRule } from "vite-plus/lint/plugins";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoots = ["stelis/src/", ""];

function source(types) {
  const output = types.replace(/^(\.\/)?stelis\/dist\//, "");
  for (const sourceRoot of sourceRoots) {
    for (const extension of [".ts", ".tsx"]) {
      const file = resolve(
        root,
        sourceRoot + output.replace(/\.d\.ts$/, extension),
      );
      if (existsSync(file)) {
        const dir = sourceRoot || output.split("/")[0] + "/";
        return [{ file, dir: resolve(root, dir) + "/" }];
      }
    }
  }
  return [];
}

const sources = Object.values(
  JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).exports,
).flatMap((target) =>
  typeof target === "object" && target.types ? source(target.types) : [],
);
const entries = sources.map(({ file }) => file);
const sourceDirs = [...new Set(sources.map(({ dir }) => dir))];

const { options } = ts.getParsedCommandLineOfConfigFile(
  resolve(root, "stelis/tsconfig.json"),
  {},
  { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} },
);
const compilerOptions = {
  ...options,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
  noEmit: true,
};

const overrides = new Map();
const host = ts.createCompilerHost(compilerOptions);
const readFile = host.readFile;
host.readFile = (fileName) => overrides.get(fileName) ?? readFile(fileName);
const getSourceFile = host.getSourceFile;
host.getSourceFile = (fileName, ...rest) =>
  overrides.has(fileName)
    ? ts.createSourceFile(
        fileName,
        overrides.get(fileName),
        ts.ScriptTarget.Latest,
        true,
      )
    : getSourceFile(fileName, ...rest);

let program;
let documentable;

function isPrivate(node) {
  return (
    (node.name && ts.isPrivateIdentifier(node.name)) ||
    (ts.canHaveModifiers(node) &&
      ts
        .getModifiers(node)
        ?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword))
  );
}

function collect() {
  const checker = program.getTypeChecker();
  const starts = new Map();
  const seen = new Set();

  const visit = (node) => {
    const fileName = node.getSourceFile().fileName;
    if (!sourceDirs.some((dir) => fileName.startsWith(dir))) {
      return;
    }
    if (!starts.has(fileName)) {
      starts.set(fileName, new Set());
    }
    starts.get(fileName).add(node.getStart());
    ts.forEachChild(node, (child) => {
      if (ts.isBlock(child) || isPrivate(child)) {
        return;
      }
      if (ts.isArrowFunction(node) && child === node.body) {
        return;
      }
      visit(child);
    });
  };

  const exportsOf = (moduleSymbol) => {
    if (seen.has(moduleSymbol)) {
      return;
    }
    seen.add(moduleSymbol);
    for (let symbol of checker.getExportsOfModule(moduleSymbol)) {
      if (symbol.flags & ts.SymbolFlags.Alias) {
        symbol = checker.getAliasedSymbol(symbol);
      }
      for (const declaration of symbol.declarations ?? []) {
        if (ts.isSourceFile(declaration)) {
          exportsOf(symbol);
        } else if (ts.isVariableDeclaration(declaration)) {
          visit(declaration.parent.parent);
        } else {
          visit(declaration);
        }
      }
    }
  };

  for (const entry of entries) {
    const sourceFile = program.getSourceFile(entry);
    const moduleSymbol = sourceFile && checker.getSymbolAtLocation(sourceFile);
    if (moduleSymbol) {
      exportsOf(moduleSymbol);
    }
  }
  return starts;
}

function rebuild() {
  program = ts.createProgram(entries, compilerOptions, host, program);
  documentable = collect();
}

function documentableStarts(fileName, text) {
  if (!program) {
    rebuild();
  }
  const current = program.getSourceFile(fileName);
  if (current && current.text !== text) {
    overrides.set(fileName, text);
    rebuild();
  }
  return documentable.get(fileName) ?? new Set();
}

export default defineRule({
  meta: {
    type: "problem",
    messages: {
      internal:
        "Doc comments are only for declarations exported from a stelisjs package.json entrypoint, where they ship in the .d.ts.",
    },
    schema: [],
  },
  create(context) {
    const { sourceCode } = context;
    return {
      Program() {
        const docs = sourceCode
          .getAllComments()
          .filter(
            (comment) =>
              comment.type === "Block" && comment.value.startsWith("*"),
          );
        if (docs.length === 0) {
          return;
        }
        const starts = documentableStarts(context.filename, sourceCode.text);
        for (const comment of docs) {
          const next = sourceCode.getTokenAfter(comment, {
            includeComments: false,
          });
          if (next && starts.has(next.range[0])) {
            continue;
          }
          context.report({ loc: comment.loc, messageId: "internal" });
        }
      },
    };
  },
});
