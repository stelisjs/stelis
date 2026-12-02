import { resolve } from "node:path";
import type { BotDef } from "stelisjs";
import { defineBots } from "./bots/bots.ts";
import * as commands from "./commands/commands.ts";
import { hasCommit, repositoryRoot } from "./git/git.ts";

export interface BotStage {
  name: string;
  bot: BotDef;
  message: string;
  doing: string;
}

export type CliStage = typeof commands.Compile | typeof commands.Commit;

export type Stage = BotStage | CliStage;

export interface Scenario {
  id: string;
  name: string;
  description: string;
  file: string;
  stages: Stage[];
}

export interface JobSearch {
  target: string;
  mainBranch: string;
  worktreeRoot: string;
  cv: string;
  about: string;
  jobDirectory: string;
  schedule: string;
  allowedTools: string[];
  scenarios: Scenario[];
}

const mainBranch = "main";

function targetOf(path: string | undefined): string {
  if (!path) {
    throw new Error(
      "Set JOB_SEARCH_TARGET to the git repository of your job search.",
    );
  }
  const root = repositoryRoot(resolve(path));
  if (!hasCommit(root, mainBranch)) {
    throw new Error(
      `${root} has no commit on ${mainBranch}. Make a first commit there, for example with your cv.typ and about.md.`,
    );
  }
  return root;
}

const target = targetOf(process.env.JOB_SEARCH_TARGET);

const allowedTools = [
  "Skill",
  "WebSearch",
  "WebFetch",
  "Agent(web-fetch)",
  "Read",
  "Write",
  "Edit",
  "Glob",
  "Grep",
  "Bash(typst:*)",
  "Bash(git:*)",
];

export const bots = defineBots({ target, allowedTools });

const { jobResearcher, cvTailor, applicationWriter } = bots;

export const jobSearch: JobSearch = {
  target,
  mainBranch,
  worktreeRoot: `${target}.job-search-worktrees`,
  cv: "cv.typ",
  about: "about.md",
  jobDirectory: "jobs",
  schedule: "0 8 * * *",
  allowedTools,
  scenarios: [
    {
      id: "research-job",
      name: "Deep research",
      description:
        "The job researcher writes what it finds about the company and what its employees say.",
      file: "research/company.md",
      stages: [
        {
          name: "Research",
          bot: jobResearcher,
          message: "research this job",
          doing: "is getting more details on the job",
        },
      ],
    },
    {
      id: "tailor-cv",
      name: "Tailor CV",
      description:
        "The CV tailor writes a CV for the job, then it is compiled and committed.",
      file: "cv/cv.pdf",
      stages: [
        {
          name: "WriteCv",
          bot: cvTailor,
          message: "write a cv",
          doing: "is writing a CV for this job",
        },
        commands.Compile,
        commands.Commit,
      ],
    },
    {
      id: "answer-form",
      name: "Answer form questions",
      description:
        "The application writer answers the questions of the application form.",
      file: "application/answers.md",
      stages: [
        {
          name: "AnswerForm",
          bot: applicationWriter,
          message: "answer the application form",
          doing: "is answering the application form",
        },
      ],
    },
  ],
};

export const isBotStage = (stage: Stage): stage is BotStage => "bot" in stage;

export const stageName = (stage: Stage): string => stage.name;

export function scenarioOf(id: string): Scenario {
  const scenario = jobSearch.scenarios.find((each) => each.id === id);
  if (scenario === undefined) {
    throw new Error(`There is no scenario "${id}".`);
  }
  return scenario;
}

export function stageOf(scenario: string, name: string): Stage {
  const stage = scenarioOf(scenario).stages.find(
    (each) => stageName(each) === name,
  );
  if (stage === undefined) {
    throw new Error(`Scenario "${scenario}" has no stage ${name}.`);
  }
  return stage;
}
