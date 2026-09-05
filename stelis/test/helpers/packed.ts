// The package as a user gets it: packed, installed into a throwaway directory,
// and scaffolding from its own bundled templates. A test that goes through here
// never reaches back into the source tree, so a file missing from `files` fails
// the test rather than the publish.

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runProcess } from "./cli.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

export async function packStelis(destination: string): Promise<string> {
  const { code, output } = await runProcess(
    "pnpm",
    ["pack", "--pack-destination", destination],
    { cwd: repoRoot },
  );
  if (code !== 0) throw new Error(`pnpm pack failed:\n${output}`);
  const tarball = (await readdir(destination)).find((entry) => entry.endsWith(".tgz"));
  if (tarball === undefined) throw new Error(`no tarball in ${destination}:\n${output}`);
  return join(destination, tarball);
}

/**
 * A directory with the package installed and nothing else, the way a global-style
 * install looks to the CLI it provides. Returns that `stelis` binary.
 */
// node-pty (an optional dependency, for `config.crons` and `config.workflows`) and
// esbuild (vitest's transform) have postinstall scripts, and an unapproved build script
// fails the whole install. Approved via pnpm-workspace.yaml, which every pnpm
// this may run under understands; the equivalent CLI flag does not exist on all
// of them. The file also makes the directory its own workspace root, which is
// what a throwaway dir should be, and any directory nested under one of these
// needs a file of its own, or pnpm installs it into the outer root instead.
export const ALLOW_BUILDS = "allowBuilds:\n  esbuild: true\n  node-pty: true\n";

export async function installStelis(host: string, tarball: string): Promise<string> {
  await mkdir(host, { recursive: true });
  await writeFile(
    join(host, "package.json"),
    JSON.stringify({ name: "stelis-host", private: true }),
  );
  await writeFile(join(host, "pnpm-workspace.yaml"), ALLOW_BUILDS);
  const { code, output } = await runProcess("pnpm", ["add", "--prefer-offline", tarball], {
    cwd: host,
  });
  if (code !== 0) throw new Error(`installing ${tarball} failed:\n${output}`);
  return join(host, "node_modules", ".bin", "stelisjs");
}

export interface ScaffoldOptions {
  // The installed binary doing the scaffolding, from `installStelis`.
  stelis: string;
  host: string;
  name: string;
  template: string;
  // The same tarball, which the created project is repointed at: the version it
  // pins is not on any registry.
  tarball: string;
}

/**
 * `stelis create` from an installed package, plus the two things a test needs
 * that a user does not: the dependency aimed at the tarball, and the declared
 * ports replaced by ephemeral ones so a developer's own `stelis start` is no
 * obstacle. Returns the project directory, dependencies installed.
 */
export async function scaffoldProject(options: ScaffoldOptions): Promise<string> {
  const created = await runProcess(
    options.stelis,
    ["create", options.name, "--template", options.template],
    { cwd: options.host },
  );
  if (created.code !== 0) throw new Error(`stelis create failed:\n${created.output}`);

  const project = join(options.host, options.name);
  const manifestPath = join(project, "package.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
    dependencies: Record<string, string>;
  };
  manifest.dependencies["stelisjs"] = `file:${options.tarball}`;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  const configPath = join(project, "config.ts");
  const config = await readFile(configPath, "utf8");
  await writeFile(configPath, config.replace(/port: 123\d/g, "port: 0"));

  // The template ships one; written again for a template that does not, so the
  // install stays here rather than landing in the host's workspace root above.
  await writeFile(join(project, "pnpm-workspace.yaml"), ALLOW_BUILDS);

  const installed = await runProcess("pnpm", ["install", "--prefer-offline"], { cwd: project });
  if (installed.code !== 0) throw new Error(`installing ${project} failed:\n${installed.output}`);
  return project;
}
