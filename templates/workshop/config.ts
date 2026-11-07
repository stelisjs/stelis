import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import {
  abortRebase,
  createIssue,
  deleteIssue,
  endTurn,
  implementIssue,
  mergeIssue,
  previewIssue,
  readRepository,
  resumeSession,
  startSessionHandler,
  writeIssue,
} from "./handlers/issues.ts";
import { merge } from "./workflows/merge.ts";
import { preview } from "./workflows/preview.ts";
import { advance, stage, turnEnded } from "./workflows/session.ts";
import { checkMerges, watchTrunk } from "./workflows/trunk.ts";
import { defineWorkshop } from "./workshop.ts";

const port = Number(process.env["WORKSHOP_PORT"] ?? 4234);
const db =
  process.env["WORKSHOP_DATABASE_URL"] ?? "postgres://stelis:stelis@localhost:5433/workshop";

export const workshop = defineWorkshop({
  target: process.env["WORKSHOP_TARGET"] ?? "",
  url: `http://localhost:${port}`,
  preview: process.env["WORKSHOP_PREVIEW"],
  lint: process.env["WORKSHOP_LINT"],
  test: process.env["WORKSHOP_TEST"],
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
    startSessionHandler,
    resumeSession,
    abortRebase,
    previewIssue,
    mergeIssue(workshop),
    endTurn,
    deleteIssue(workshop),
    readRepository(workshop),
  ],
  workflows: [
    stage(workshop),
    advance,
    turnEnded(workshop),
    preview(workshop),
    merge(workshop),
    watchTrunk(workshop),
    checkMerges(workshop),
  ],
  ui: [{ port: Number(process.env["WORKSHOP_UI_PORT"] ?? 4236), entrypoint: "./ui/workshop" }],
} satisfies StelisConfig;
