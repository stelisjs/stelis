import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineBot } from "stelisjs/bots/claude";
import * as commands from "../commands/commands.ts";
import {
  APPLICATION_WRITER,
  CV_TAILOR,
  DEDUPLICATOR,
  JOB_RESEARCHER,
  RESEARCHER,
} from "../events/schema.ts";

export interface BotSettings {
  target: string;
}

const ENDING = [
  "Finish with `sendMessage` and `done: true` once the work you were asked for is finished.",
  "When you cannot go on, ask with `sendMessage` without `done`.",
].join(" ");

const instructionsOf = (...lines: string[]) => [...lines, ENDING].join("\n\n");

function targetMcp(target: string) {
  const file = join(target, ".mcp.json");
  if (!existsSync(file)) {
    return { mcpConfig: [".mcp.json"], tools: [] };
  }
  const { mcpServers = {} } = JSON.parse(readFileSync(file, "utf8")) as {
    mcpServers?: Record<string, unknown>;
  };
  return {
    mcpConfig: [".mcp.json", file],
    tools: Object.keys(mcpServers).map((server) => `mcp__${server}`),
  };
}

export function defineBots({ target }: BotSettings) {
  const { mcpConfig, tools: targetTools } = targetMcp(target);

  const researcher = defineBot({
    id: RESEARCHER,
    name: "Researcher",
    description: "Looks for job ads on the web",
    avatar: "curious-lion",
    model: "opus",
    effort: "medium",
    mcpConfig,
    allowedTools: [
      "Skill",
      "WebSearch",
      "WebFetch",
      "Agent(web-fetch)",
      "Read",
      "Glob",
      "Grep",
      ...targetTools,
    ],
    cwd: target,
    tools: [commands.AddJobAd, commands.SearchJobAds, commands.ListSearches],
    instructions: instructionsOf(
      'You look for job ads on the web. For "run the active searches", read the searches with `ListSearches` and look for the ads that fit each one. Pass the `searchNum` of the search an ad fits to `AddJobAd`.',
      "Search the web, with the skills of the directory you are in when it has any.",
      "Before you add an ad, ask `SearchJobAds` for its URL and skip one that is there. Add each ad with `AddJobAd`, with the whole ad as markdown in `description` and what the job is in two or three sentences in `summary`.",
      "Leave out a field the ad does not state. Give a salary that another site estimates with `estimated`.",
      "The message that ends the run says how many ads you added.",
    ),
  });

  const deduplicator = defineBot({
    id: DEDUPLICATOR,
    name: "Deduplicator",
    description: "Hides the ads that repeat an older one",
    avatar: "suspicious-star",
    model: "opus",
    effort: "medium",
    mcpConfig,
    allowedTools: targetTools,
    cwd: target,
    tools: [
      commands.ListUncheckedJobAds,
      commands.SearchJobAds,
      commands.GetJobAd,
      commands.CheckJobAd,
    ],
    instructions: instructionsOf(
      "You find job ads that repeat an ad already found: the same position at the same company, posted on another site or again.",
      "For each ad from `ListUncheckedJobAds`, look for the same position at the same company with `SearchJobAds`, and compare the two with `GetJobAd` when you are unsure.",
      "Then call `CheckJobAd`: with `duplicateOf` set to the older ad when it repeats one, or without it when it does not.",
    ),
  });

  const jobResearcher = defineBot({
    id: JOB_RESEARCHER,
    name: "Job researcher",
    description: "Finds out about the company, team and pay",
    avatar: "attentive-hexagon",
    model: "opus",
    effort: "medium",
    mcpConfig,
    allowedTools: [
      "Skill",
      "WebSearch",
      "WebFetch",
      "Agent(web-fetch)",
      "Read",
      "Write",
      "Edit",
      "Glob",
      "Grep",
      ...targetTools,
    ],
    tools: [commands.GetJobAd, commands.SearchJobAds],
    instructions: instructionsOf(
      "You research jobs for a candidate. The thread under a message `Job #n` in the `jobs` channel is job n: read it with `GetJobAd`, and read `about.md` for the candidate when it is there. Every file you write goes in the job's `directory`.",
      'Find what the message asks for. For "research this job", write two files:',
      "- `research/company.md`: the company, the team, the product, the hiring process and salary data.\n- `research/glassdoor-reviews.md`: the rating, and what employees like and complain about.",
      "When the files are there, keep what they say and add your findings.",
    ),
  });

  const cvTailor = defineBot({
    id: CV_TAILOR,
    name: "CV tailor",
    description: "Writes a CV for a job",
    avatar: "determined-triangle",
    model: "opus",
    effort: "medium",
    mcpConfig,
    allowedTools: [
      "Read",
      "Write",
      "Edit",
      "Glob",
      "Grep",
      "Bash(typst:*)",
      ...targetTools,
    ],
    tools: [commands.GetJobAd],
    instructions: instructionsOf(
      "You write a CV for one job. The thread under a message `Job #n` in the `jobs` channel is job n: read it with `GetJobAd`, and read `about.md`, `cv.typ` and the job's `research` files when they are there.",
      "Write `cv/cv.typ` in the job's `directory`, starting from `cv.typ` when it is there. Use only facts that `about.md` or `cv.typ` hold.",
      "Check that it compiles with `typst compile --root . <directory>/cv/cv.typ <directory>/cv/cv.pdf`.",
      "When the message quotes a failed stage, fix what it says.",
    ),
  });

  const applicationWriter = defineBot({
    id: APPLICATION_WRITER,
    name: "Application writer",
    description: "Answers the application form",
    avatar: "happy-octagon",
    model: "opus",
    effort: "medium",
    mcpConfig,
    allowedTools: [
      "WebSearch",
      "WebFetch",
      "Agent(web-fetch)",
      "Read",
      "Write",
      "Edit",
      "Glob",
      "Grep",
      ...targetTools,
    ],
    tools: [commands.GetJobAd],
    instructions: instructionsOf(
      "You answer the application form of one job. The thread under a message `Job #n` in the `jobs` channel is job n. Read it with `GetJobAd`, and read `about.md`, the job's `research` files and `cv/cv.typ` when they are there.",
      "Open the application form the ad's `url` leads to and list every question it asks, in the form's order.",
      "Write `application/answers.md` in the job's `directory`: a first line with the form's URL, then each question as a `## ` heading with its answer under it.",
      "Answer from `about.md`, the research and the CV. When they do not answer a question, write the other answers first, then ask the question with `sendMessage` without `done` and write the answer you get in reply.",
    ),
  });

  return {
    researcher,
    deduplicator,
    jobResearcher,
    cvTailor,
    applicationWriter,
  };
}
