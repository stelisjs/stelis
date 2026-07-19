#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { Command } from "commander";

// Placeholder CLI. Real commands (create/start/claim/…) are TBD.
const pkg = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

const program = new Command();
program
  .name("orchid")
  .description("Orchid — event-sourcing orchestration framework")
  .version(pkg.version);

program.parse();
