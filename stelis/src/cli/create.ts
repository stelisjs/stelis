import { cp, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CliError, stelisVersion } from "./shared.js";

export interface CreateOptions {
  template?: string;
}

export const DEFAULT_TEMPLATE = "cookbook";

const TEMPLATES_DIR = fileURLToPath(new URL("../../../templates", import.meta.url));

const PACKED: Record<string, string> = {
  _gitignore: ".gitignore",
  "_pnpm-workspace.yaml": "pnpm-workspace.yaml",
};

export async function create(
  name: string,
  options: CreateOptions = {},
  cwd = process.cwd(),
): Promise<void> {
  const template = options.template ?? DEFAULT_TEMPLATE;
  const available = await templates();
  if (!available.includes(template)) {
    throw new CliError(`There is no "${template}" template. Available: ${available.join(", ")}.`);
  }
  const source = join(TEMPLATES_DIR, template);

  const target = resolve(cwd, name);
  const existing = await readdir(target).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") {
      return [];
    }
    throw new CliError(`Cannot create "${target}": ${err.message}`);
  });
  if (existing.length > 0) {
    throw new CliError(
      `"${target}" already exists and is not empty. Choose another name, or remove it first.`,
    );
  }

  await cp(source, target, {
    recursive: true,
    filter: (path) => !["node_modules", ".stelis"].includes(basename(path)),
  });

  for (const [packed, file] of Object.entries(PACKED)) {
    await rename(join(target, packed), join(target, file)).catch(() => {});
  }

  const projectName = basename(target);
  const manifest = join(target, "package.json");
  const pkg = JSON.parse(await readFile(manifest, "utf8")) as {
    name: string;
    dependencies: Record<string, string>;
  };
  pkg.name = projectName;
  pkg.dependencies["stelisjs"] = stelisVersion;
  await writeFile(manifest, `${JSON.stringify(pkg, null, 2)}\n`);

  const readme = join(target, "README.md");
  const text = await readFile(readme, "utf8").catch(() => undefined);
  if (text !== undefined) {
    await writeFile(readme, text.replaceAll("{{name}}", projectName));
  }

  console.log(`Created ${projectName} from the "${template}" template.\n`);
  console.log("Next:");
  console.log(`  cd ${name}`);
  console.log("  pnpm install");
  console.log("  docker compose up -d");
  console.log("  pnpm stelis start");
}

export async function templates(): Promise<string[]> {
  const entries = await readdir(TEMPLATES_DIR, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}
