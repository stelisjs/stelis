import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import {
  abortRebase,
  commitIssue,
  createIssue,
  deleteIssue,
  endTurn,
  implementIssue,
  mergeIssue,
  previewIssue,
  readRepository,
  rebaseIssue,
  reopenImplementation,
  reopenWithPrompt,
  resolveConflict,
  writeIssue,
} from "./handlers/issues.ts";
import { commit, committed, recommit } from "./workflows/commit.ts";
import { implement, reopen } from "./workflows/implement.ts";
import { merge } from "./workflows/merge.ts";
import { preview } from "./workflows/preview.ts";
import { rebase, resolve, resolved } from "./workflows/rebase.ts";
import { defineWorkshop } from "./workshop.ts";

const port = Number(process.env["WORKSHOP_PORT"] ?? 4234);
const db =
  process.env["WORKSHOP_DATABASE_URL"] ?? "postgres://stelis:stelis@localhost:5433/workshop";

export const workshop = defineWorkshop({
  target: process.env["WORKSHOP_TARGET"] ?? "",
  url: `http://localhost:${port}`,
  preview: process.env["WORKSHOP_PREVIEW"],
  previewDatabase: new URL("/preview", db).href,
});

export default {
  port,
  db,
  events,
  commands,
  handlers: [
    createIssue,
    writeIssue,
    implementIssue(workshop),
    reopenImplementation,
    reopenWithPrompt,
    previewIssue,
    rebaseIssue(workshop),
    resolveConflict,
    abortRebase,
    commitIssue,
    mergeIssue(workshop),
    endTurn,
    deleteIssue(workshop),
    readRepository(workshop),
  ],
  workflows: [
    implement(workshop),
    reopen(workshop),
    preview(workshop),
    rebase(workshop),
    resolve(workshop),
    resolved,
    recommit,
    commit(workshop),
    committed,
    merge(workshop),
  ],
  ui: [{ port: Number(process.env["WORKSHOP_UI_PORT"] ?? 4236), entrypoint: "./ui/workshop" }],
} satisfies StelisConfig;
