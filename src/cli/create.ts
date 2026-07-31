// `orchid create`: a template bundled in this package, copied into a new
// directory with the project's name and this orchid's version substituted in.
// The templates ship as sources rather than as a fetched starter, so scaffolding
// works offline and a created project can only ever depend on the library it was
// created by.

import { cp, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CliError, orchidVersion } from "./shared.js";

export interface CreateOptions {
  template?: string;
}

export const DEFAULT_TEMPLATE = "minimal";

// `<package>/templates`, from `<package>/dist/cli/create.js`.
const TEMPLATES_DIR = fileURLToPath(new URL("../../templates", import.meta.url));

// npm leaves a file named `.gitignore` out of a published tarball, so a template
// carries it under a name that survives packing and gets its real one here.
const PACKED_GITIGNORE = "_gitignore";

// The files a template writes the project's own details into. Substitution is
// textual so a template file stays a valid file of its kind in this repo, where
// the typecheck test reads it.
const SUBSTITUTED = ["package.json", "README.md"];

/**
 * Scaffolds `name` from `options.template` into `<cwd>/<name>`. Refuses a target
 * that already has anything in it: this writes a whole project, and there is no
 * way to merge one into a directory someone else is using.
 */
export async function create(
  name: string,
  options: CreateOptions = {},
  cwd = process.cwd(),
): Promise<void> {
  const template = options.template ?? DEFAULT_TEMPLATE;
  // A template is named, not pathed: `../src` would otherwise copy a directory of
  // this package out as a project.
  const source = join(TEMPLATES_DIR, template);
  if (basename(template) !== template || !(await isDirectory(source))) {
    throw new CliError(
      `There is no "${template}" template. Available: ${(await templates()).join(", ")}.`,
    );
  }

  const target = resolve(cwd, name);
  const existing = await readdir(target).catch((err: NodeJS.ErrnoException) => {
    // Nothing there yet is the normal case. Anything else — a file under that
    // name, a directory that cannot be read — is a reason a human can act on,
    // and would otherwise surface as a stack trace out of the copy below.
    if (err.code === "ENOENT") return [];
    throw new CliError(`Cannot create "${target}": ${err.message}`);
  });
  if (existing.length > 0) {
    throw new CliError(
      `"${target}" already exists and is not empty. Choose another name, or remove it first.`,
    );
  }

  await cp(source, target, {
    recursive: true,
    // A template is typechecked in this repo, which needs the library resolvable
    // from inside it — that link is the repo's business, not the project's.
    filter: (path) => basename(path) !== "node_modules",
  });

  await rename(join(target, PACKED_GITIGNORE), join(target, ".gitignore")).catch(() => {});

  const projectName = basename(target);
  for (const file of SUBSTITUTED) {
    const path = join(target, file);
    const text = await readFile(path, "utf8").catch(() => undefined);
    if (text === undefined) continue;
    await writeFile(
      path,
      text.replaceAll("{{name}}", projectName).replaceAll("{{version}}", orchidVersion),
    );
  }

  console.log(`Created ${projectName} from the "${template}" template.\n`);
  console.log("Next:");
  console.log(`  cd ${name}`);
  console.log("  pnpm install");
  console.log("  docker compose up -d");
  console.log("  pnpm orchid start");
}

// The template names this package ships, for the error above and for the repo's
// own test that typechecks each of them.
export async function templates(): Promise<string[]> {
  const entries = await readdir(TEMPLATES_DIR, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

async function isDirectory(path: string): Promise<boolean> {
  return await readdir(path).then(
    () => true,
    () => false,
  );
}
