import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { foldRuns, newestRuns, sessionCommand, sh, type RunList } from "stelisjs";
import {
  app,
  bots,
  dispatch,
  endTurn as endSessionTurn,
  expectEvent,
  expectFailed,
  expectProjection,
  expectRejected,
  state,
  steps,
  type TestStep,
} from "stelisjs/testing";
import {
  ApproveStage,
  CommitIssue,
  CreateIssue,
  DeleteIssue,
  GetIssue,
  MergeIssue,
  PreviewIssue,
  ReadDiff,
  ReadRepository,
  RequestApproval,
  RunIssueSession,
  RunProjectCommand,
  RunStage,
  SetupWorktree,
  StopRuns,
  UpsertPlan,
  WriteIssue,
} from "../commands/commands.ts";
import { RunFailed, RunStarted, RunSucceeded, StepExited } from "stelisjs/events";
import {
  issues,
  type Issue,
  type IssueStep,
  type StepStatus,
} from "../projections/issuesProjection.ts";
import {
  awaitedApproval,
  openClaude,
  progress,
  runsOf,
  sessionsOf,
  stageNamed,
  stagesOf,
  stepOf,
  turnsOf,
} from "../projections/issuesSelectors.ts";
import {
  isAgentStage,
  isApproval,
  isCommandStage,
  isMergeStage,
  type ClaudeOptions,
} from "../events/schema.ts";
import { IssueWritten, TurnChangesRecorded } from "../events/events.ts";
import { git, isClean, revParse } from "../git/git.ts";
import { workshop } from "../project.config.ts";
import { readPrompt } from "../prompts.ts";
import { sessionTypes } from "../sessions/sessionTypes.ts";
import { LOG_DIR } from "../workshop.ts";
import { titleUpdater } from "../bots/titleUpdater.ts";
import { commandForStage, type StageConfig } from "../workflows.ts";

const shell = promisify(execFile);

const WAIT = { timeout: 10_000 };

type CommandName = "setup" | "format" | "lint" | "test";

const ORIGINAL = workshop.workflows.map((workflow) => ({
  ...workflow,
  stages: { ...workflow.stages },
}));

const sample = (stage: StageConfig) => stage.command({ issueNum: 1 } as Issue);

const reviewed = (stage: StageConfig) => {
  const { type, payload } = sample(stage);
  return type === "RequestApproval" && "type" in payload && payload.type === "review";
};

function commands(named: Partial<Record<CommandName | "preview", string>>) {
  const stage = (name: CommandName): [string, StageConfig][] => {
    const command = named[name];
    if (!command) {
      return [];
    }
    return [[name, { command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command }) }]];
  };
  const previewed = (stage: StageConfig): StageConfig =>
    reviewed(stage)
      ? {
          command: ({ issueNum }) =>
            RequestApproval.create({ issueNum, type: "review", preview: named.preview }),
        }
      : { ...stage };
  const workflows = ORIGINAL.map((workflow) => {
    const kept = Object.entries(workflow.stages).map(([name, existing]): [string, StageConfig] => [
      name,
      previewed(existing),
    ]);
    const agents = kept.findLastIndex(
      ([, existing]) => sample(existing).type === "RunIssueSession",
    );
    return {
      ...workflow,
      stages: Object.fromEntries([
        ...stage("setup"),
        ...kept.slice(0, agents + 1),
        ...stage("format"),
        ...stage("lint"),
        ...stage("test"),
        ...kept.slice(agents + 1),
      ]),
    };
  });
  workshop.workflows.splice(0, workshop.workflows.length, ...workflows);
}

beforeEach(() => commands({}));

function flow(name: CommandName, options: Pick<StageConfig, "onSuccess" | "onFail">) {
  for (const workflow of workshop.workflows) {
    Object.assign(workflow.stages[name] ?? {}, options);
  }
}

const fixIn = (session: "last" | "new"): StageConfig["onFail"] => ({
  stage: "implement",
  command: ({ issueNum }, failure) =>
    RunIssueSession.create({ issueNum, session, sessionType: "implement", failure }),
});

const STAGE_COMMANDS = {
  RunProjectCommand,
  RunIssueSession,
  CommitIssue,
  RequestApproval,
  MergeIssue,
};

async function runStage(issueNum: number, stage: string, extra: { session?: string } = {}) {
  const command = commandForStage(issue(issueNum), stage)!;
  await dispatch(STAGE_COMMANDS[command.type], { ...command.payload, ...extra } as never);
}

async function run(step: TestStep) {
  try {
    const { stdout, stderr } = await shell("/bin/sh", ["-c", step.command], { cwd: step.cwd });
    return { exitCode: 0, output: stdout + stderr };
  } catch (error) {
    const {
      code,
      stdout = "",
      stderr = "",
    } = error as {
      code?: number;
      stdout?: string;
      stderr?: string;
    };
    return { exitCode: typeof code === "number" ? code : 1, output: stdout + stderr };
  }
}

const planPrompt = () => readPrompt("planPrompt", { issueNum: "1" });

const implementPrompt = (planned = false) =>
  readPrompt(planned ? "implementPlanPrompt" : "implementPrompt", { issueNum: "1" });

const reviewPrompt = (planned = false) =>
  readPrompt(planned ? "reviewPlanPrompt" : "reviewPrompt", { issueNum: "1" });

const commitPrompt = (mainBranch: string) =>
  readPrompt("commitPrompt", { issueNum: "1", mainBranch });

const failurePrompt = (step: string, output: string, log: string) =>
  readPrompt("failurePrompt", { step, output, log });

const isClaude = (step: TestStep) => step.command.startsWith("claude ");
const isMerge = (step: TestStep) => step.command.includes("scripts/merge.ts");
const isPreview = (step: TestStep) => step.command.endsWith("pnpm start");

const claude = (runId: string, options: ClaudeOptions, ...args: string[]) =>
  sessionCommand("http://stelis.test", runId, sessionTypes.implement, options, args);

const agent = (runId: string | undefined, ...args: string[]) => claude(runId ?? "", {}, ...args);

const issue = (issueNum: number) => state(issues).issues[issueNum]!;

const sessionStart = (step: TestStep | undefined, options: ClaudeOptions, prompt: string) =>
  claude(step?.runId ?? "", options, "--session-id", step?.runId ?? "", prompt);

const session = (issueNum: number, nth = 1): IssueStep => sessionsOf(issue(issueNum))[nth - 1]!;

const resumedSession = (issueNum: number, nth = 1) => {
  const { stepId, sessionId, claude } = session(issueNum, nth);
  return { issueNum, session: { stepId, sessionId: sessionId! }, claude };
};

const resumed = (issueNum: number, nth = 1) => ({
  ...resumedSession(issueNum, nth),
  prompt: "",
});

const fixing = (issueNum: number, step: string) => ({
  ...resumedSession(issueNum),
  failure: { stage: step, output: stepOf(issue(issueNum), step)!.output! },
});

const stopped = (issueNum: number) => dispatch(StopRuns, { runIds: runsOf(issue(issueNum)) });

const latest = (issueNum: number, name: string): IssueStep => stepOf(issue(issueNum), name)!;

const attempts = (issueNum: number, name: string) =>
  issue(issueNum).steps.filter((step) => step.step === name).length;

function statuses(issueNum: number): Record<string, StepStatus> {
  const current = issue(issueNum);
  const agent = current.steps.find(({ stepId }) => stepId === current.agent);
  return Object.fromEntries(
    stagesOf(current)
      .filter((stage) => !isApproval(stage) && !isMergeStage(stage))
      .map((stage) =>
        isAgentStage(stage)
          ? ["agent", agent?.status ?? "pending"]
          : [stage.name, stepOf(current, stage.name)?.status ?? "pending"],
      ),
  );
}

const upcoming = (issueNum: number) => stageNamed(issue(issueNum), issue(issueNum).next);

const settled = (issueNum: number) =>
  vi.waitFor(async () => {
    await app().settled();
    expect(progress(issue(issueNum))).not.toBe("running");
  }, WAIT);

async function next(issueNum: number) {
  await settled(issueNum);
  const stage = upcoming(issueNum);
  if (!stage) {
    throw new Error(`#${issueNum} has no next stage.`);
  }
  await runStage(issueNum, isApproval(stage) ? stage.onSuccess! : stage.name);
}

async function through(issueNum: number) {
  for (;;) {
    await settled(issueNum);
    if (progress(issue(issueNum)) !== "waiting") {
      return;
    }
    await next(issueNum);
  }
}

const claudeRun = (issueNum: number, name: string, nth = 1) =>
  vi.waitFor(() => {
    const current = name === "agent" ? session(issueNum, nth) : latest(issueNum, name);
    const runId = openClaude(current);
    expect(runId).toBeDefined();
    if (name === "agent") {
      expect(session(issueNum, nth).sessionId).toBeDefined();
    }
    return runId!;
  }, WAIT);

const endTurn = (runId: string, message?: string) => endSessionTurn(runId, message);

const upsertPlan = (runId: string, plan: string) =>
  dispatch(UpsertPlan, { issueNum: 1, plan }, { runId });

async function merge(issueNum: number) {
  steps((step) => (isMerge(step) ? run(step) : { exitCode: 0 }));
  await runStage(issueNum, "merge");
  return vi.waitFor(() => {
    const merged = issue(issueNum);
    expect(merged.merge?.running).toBe(false);
    expect(merged.merge?.sha ?? merged.merge?.reason).toBeDefined();
    return merged;
  }, WAIT);
}

async function commitIn(cwd: string, file: string, subject: string) {
  writeFileSync(join(cwd, file), `${subject}\n`);
  await git(cwd, ["add", "-A"]);
  await git(cwd, ["commit", "--quiet", "-m", subject]);
}

async function implemented(title: string) {
  steps(() => ({ exitCode: 0 }));
  const { issueNum } = await dispatch(CreateIssue, {});
  await dispatch(SetupWorktree, { issueNum, title });
  await through(issueNum);
  return issueNum;
}

async function landed(issueNum: number, file: string, subject: string) {
  await commitIn(issue(issueNum).worktree!, file, subject);
  return merge(issueNum);
}

async function implementing(title: string) {
  steps(() => new Promise(() => {}));
  const { issueNum } = await dispatch(CreateIssue, {});
  await dispatch(SetupWorktree, { issueNum, title });
  const sessionId = await claudeRun(issueNum, "agent");
  return { issueNum, worktree: issue(issueNum).worktree!, sessionId, base: issue(issueNum).base! };
}

describe("an issue", () => {
  it("lists its sessions by session type and its project commands by command line, latest first", async () => {
    const { issueNum } = await implementing("Add a login page");
    const listed = () =>
      newestRuns(app().log.reduce(foldRuns, new Map() as RunList)).map(({ command, detail }) => [
        command,
        detail,
      ]);
    await app().append(RunProjectCommand.create({ issueNum, command: "pnpm lint" }));
    await vi.waitFor(() => expect(listed()).toHaveLength(2), WAIT);
    await app().append(RunIssueSession.create({ issueNum }));

    await vi.waitFor(
      () =>
        expect(listed()).toEqual([
          ["stelis.RunAgentSession", "session"],
          ["stelis.ExecuteCliCommand", "pnpm lint"],
          ["stelis.RunAgentSession", "implement"],
        ]),
      WAIT,
    );
    expect(sessionsOf(issue(issueNum)).map((step) => step.sessionType)).toEqual([
      "implement",
      "session",
    ]);
  });

  it("is numbered from 1 and never takes a deleted issue's number", async () => {
    expect(await dispatch(CreateIssue, {})).toEqual({ issueNum: 1 });
    expect(await dispatch(CreateIssue, {})).toEqual({ issueNum: 2 });
    await dispatch(DeleteIssue, { issueNum: 2 });
    expect(await dispatch(CreateIssue, {})).toEqual({ issueNum: 3 });
    expectProjection(issues, { issues: { 1: { status: "new" }, 3: { status: "new" } }, last: 3 });
    expect(state(issues).issues[2]).toBeUndefined();
  });

  it("keeps what is written before it is implemented", async () => {
    await dispatch(CreateIssue, {});
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a log", prompt: "" });
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a login page", prompt: "With email." });
    expectProjection(issues, {
      issues: { 1: { status: "new", title: "Add a login page", prompt: "With email." } },
    });
  });

  it("is rewritten after it starts and keeps the branch and worktree it started with", async () => {
    await implemented("Add a log");
    const { branch, worktree } = issue(1);
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a login page", prompt: "With email." });
    expectEvent(IssueWritten, { issueNum: 1, title: "Add a login page", prompt: "With email." });
    expectProjection(issues, {
      issues: {
        1: { status: "open", title: "Add a login page", prompt: "With email.", branch, worktree },
      },
    });
  });

  it("is retitled after it starts", async () => {
    await implemented("Add a log");
    const { branch, worktree } = issue(1);
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a login page" });
    expectProjection(issues, {
      issues: { 1: { status: "open", title: "Add a login page", prompt: "", branch, worktree } },
    });
  });

  it("logs only what a write changes", async () => {
    await dispatch(CreateIssue, {});
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a log", prompt: "With email." });
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a login page", prompt: "With email." });
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a login page", prompt: "With email." });
    const written = app().log.filter((entry) => IssueWritten.is(entry));
    expect(written.map(({ payload }) => payload)).toEqual([
      { issueNum: 1, title: "Add a log", prompt: "With email." },
      { issueNum: 1, title: "Add a login page" },
    ]);
  });

  it("is titled by the title updater when its text changes", async () => {
    const asked: string[] = [];
    bots({
      [titleUpdater.id]: async ({ messages, tool }) => {
        asked.push(...messages.map(({ content }) => content));
        await tool(WriteIssue, { issueNum: 1, title: "Add a login page" });
      },
    });
    await dispatch(CreateIssue, {});
    await dispatch(WriteIssue, { issueNum: 1, prompt: "Let people sign in with email." });
    await app().flushDebounced();
    expect(asked).toEqual(["Update the title of issue 1."]);
    expectProjection(issues, {
      issues: { 1: { title: "Add a login page", prompt: "Let people sign in with email." } },
    });
  });

  it("keeps the title it is given while its text stays the same", async () => {
    const asked: string[] = [];
    bots({
      [titleUpdater.id]: ({ messages }) => {
        asked.push(...messages.map(({ content }) => content));
      },
    });
    await dispatch(CreateIssue, {});
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a login page" });
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a sign-in page", prompt: " " });
    await app().settled();
    expect(asked).toEqual([]);
    expectProjection(issues, { issues: { 1: { title: "Add a sign-in page" } } });
  });

  it("asks the title updater once for a burst of edits", async () => {
    const asked: string[] = [];
    bots({
      [titleUpdater.id]: ({ messages }) => {
        asked.push(...messages.map(({ content }) => content));
      },
    });
    await dispatch(CreateIssue, {});
    for (const prompt of ["Let people", "Let people sign in", "Let people sign in with email."]) {
      await dispatch(WriteIssue, { issueNum: 1, prompt });
    }
    expect(asked).toEqual([]);
    await app().flushDebounced();
    expect(asked).toEqual(["Update the title of issue 1."]);
  });

  it("is titled by the title updater as soon as it starts", async () => {
    const asked: string[] = [];
    bots({
      [titleUpdater.id]: ({ messages }) => {
        asked.push(...messages.map(({ content }) => content));
      },
    });
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "", prompt: "Sign in with email." });
    await vi.waitFor(() => expect(asked).toEqual(["Update the title of issue 1."]));
  });

  it("starts under the title it has when the start names none", async () => {
    await dispatch(CreateIssue, {});
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a login page" });
    await dispatch(SetupWorktree, { issueNum: 1, title: "", prompt: "With email." });
    expectProjection(issues, {
      issues: {
        1: { status: "open", title: "Add a login page", branch: "issue/1-add-a-login-page" },
      },
    });
  });

  it("is not written once it is merged", async () => {
    await implemented("Merged");
    await landed(1, "merged.md", "feat: merged");
    await expectRejected(
      WriteIssue,
      { issueNum: 1, title: "Later", prompt: "More" },
      "The issue is merged.",
    );
    expectProjection(issues, { issues: { 1: { status: "merged", title: "Merged", prompt: "" } } });
  });

  it("implements its prompt with claude in its own worktree, as session 1", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, {
      issueNum: 1,
      title: "Add a login page",
      prompt: "With email.",
    });
    await through(1);

    expectProjection(issues, {
      issues: {
        1: {
          status: "open",
          title: "Add a login page",
          branch: "issue/1-add-a-login-page",
        },
      },
    });
    expect(session(1).step).toBe("implement");
    expect(statuses(1)).toEqual({ agent: "done", commit: "skipped" });
    const [step] = ran;
    expect(step?.command).toBe(
      agent(step?.runId, "--session-id", step?.runId ?? "", implementPrompt()),
    );
    expect(step?.cwd).toBe(`${workshop.worktreeRoot}/1-add-a-login-page`);
    expect(existsSync(step!.cwd!)).toBe(true);
    expect((await git(step!.cwd!, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe(
      "issue/1-add-a-login-page",
    );
    expect(ran).toHaveLength(1);
    expect(turnsOf(issue(1), "implement")).toMatchObject([
      {
        session: session(1).stepId,
        runId: step?.runId,
        prompt: implementPrompt(),
      },
    ]);
    expect(turnsOf(issue(1), "commit")).toEqual([]);
  });

  it("starts claude with the chosen model, effort and permission mode", async () => {
    const options = { model: "opus", effort: "high", permissionMode: "acceptEdits" } as const;
    const flags = [
      "--model",
      "opus",
      "--effort",
      "high",
      "--permission-mode",
      "acceptEdits",
      "--add-dir",
      LOG_DIR,
    ];
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Choose", claude: options });
    await settled(1);
    await dispatch(RunIssueSession, resumed(1, 1));
    await settled(1);

    const [first, second] = ran;
    const sessionId = first?.runId ?? "";
    expect(first?.command).toBe(
      claude(sessionId, options, "--session-id", sessionId, implementPrompt()),
    );
    expect(second?.command).toBe(claude(second?.runId ?? "", options, "--resume", sessionId));
    expect(first?.command).toContain(sh`${flags}`);
    expect(issue(1).claude).toEqual(options);
    expect(session(1).claude).toEqual(options);
  });

  it("is started once", async () => {
    steps(() => ({}));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Once" });
    await expectRejected(
      SetupWorktree,
      { issueNum: 1, title: "Twice" },
      "The issue is already being implemented.",
    );
  });

  it("is started with a description alone", async () => {
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: " ", prompt: "Untitled" });
    expectProjection(issues, {
      issues: {
        1: { status: "open", branch: "issue-1", worktree: `${workshop.worktreeRoot}/issue-1` },
      },
    });
  });

  it("is not started without a title or a description", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(
      SetupWorktree,
      { issueNum: 1, title: " ", prompt: " " },
      /title or a description/,
    );
    expectProjection(issues, { issues: { 1: { status: "new" } } });
  });

  it("fails the session when claude exits before its turn ends, and resumes it", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 143 };
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Reopen me" });
    await settled(1);
    expect(statuses(1)).toMatchObject({ agent: "failed", commit: "pending" });
    expect(session(1)).toMatchObject({
      output: "Claude exited before its turn ended.",
      exit: { finished: false, exitCode: 143 },
    });

    await dispatch(RunIssueSession, resumed(1, 1));
    await settled(1);

    const [first, second] = ran;
    expect(second?.command).toBe(agent(second?.runId, "--resume", first?.runId ?? ""));
    expect(second?.cwd).toBe(first?.cwd);
    expect(session(1)).toMatchObject({ runId: second?.runId, sessionId: first?.runId });
  });

  it("resumes a session only on a started issue", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(
      RunIssueSession,
      { issueNum: 1, session: { stepId: "unstarted", sessionId: "unstarted" } },
      /not started/,
    );
  });

  it("resumes a stopped claude's session with a new prompt and ends on the resumed run's turn", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Start" });
    const sessionId = await claudeRun(1, "agent");

    await stopped(1);
    await dispatch(RunIssueSession, { ...resumed(1, 1), prompt: "Go on" });

    await vi.waitFor(() => expect(ran).toHaveLength(2));
    const [first, second] = ran;
    expectEvent(RunFailed, { runId: first?.runId });
    expect(second?.command).toBe(agent(second?.runId, "--resume", sessionId, "Go on"));
    expect(second?.cwd).toBe(first?.cwd);
    await vi.waitFor(() =>
      expect(session(1)).toMatchObject({
        status: "running",
        runId: second?.runId,
        sessionId,
        exit: undefined,
      }),
    );

    await endTurn(sessionId);
    expect(session(1).status).toBe("running");
    await endTurn(second!.runId);
    await settled(1);
    expect(session(1).status).toBe("done");
  });

  it("ends the session when its turn ends and keeps claude running", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Stop" });
    const sessionId = await claudeRun(1, "agent");

    await endTurn(sessionId);
    await settled(1);
    expect(app().log.filter((entry) => StepExited.is(entry))).toEqual([]);

    expect(statuses(1)).toEqual({ agent: "done", commit: "pending" });
    expect(progress(issue(1))).toBe("waiting");
    await vi.waitFor(() => expect(session(1).exit).toMatchObject({ finished: true }));
    expect(openClaude(session(1))).toBeUndefined();
    expect(turnsOf(issue(1), "implement").map(openClaude)).toEqual([undefined]);

    await endTurn(sessionId);
    await app().settled();
    expect(session(1).status).toBe("done");
  });

  it("stops the claude kept after its turn before resuming the session", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Kept" });
    const sessionId = await claudeRun(1, "agent");
    await endTurn(sessionId);
    await settled(1);

    await dispatch(RunIssueSession, { ...resumed(1, 1), prompt: "Go on" });

    await vi.waitFor(() => expect(ran).toHaveLength(2));
    const exited = app().log.findIndex((entry) => StepExited.is(entry));
    const restarted = app().log.findIndex(
      (entry) => RunStarted.is(entry) && entry.payload.runId === ran[1]?.runId,
    );
    expectEvent(StepExited, { runId: sessionId, exitCode: 143 });
    expect(exited).toBeLessThan(restarted);
    expect(ran[1]?.command).toBe(agent(ran[1]?.runId, "--resume", sessionId, "Go on"));
  });

  it("records a failed run's exit code", async () => {
    steps(() => ({ exitCode: 1 }));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Fail" });
    await settled(1);
    expect(session(1)).toMatchObject({
      status: "failed",
      exit: { finished: false, exitCode: 1 },
    });
  });
});

describe("a workflow", () => {
  it("runs its agent stages one after another, each in a session of its own with the stage's options", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, {
      issueNum: 1,
      title: "Review me",
      claude: { effort: "high" },
      workflow: "implement-review",
    });

    await endTurn(await claudeRun(1, "agent"), "Implemented.");
    await endTurn(await claudeRun(1, "agent", 2), "Fixed a typo.");
    await settled(1);

    const options = { model: "opus", effort: "high" } as const;
    expect(ran.map((step) => step.command)).toEqual([
      sessionStart(ran[0], options, implementPrompt()),
      sessionStart(ran[1], options, reviewPrompt()),
    ]);
    expect(sessionsOf(issue(1)).map(({ step, message }) => ({ step, message }))).toEqual([
      { step: "implement", message: "Implemented." },
      { step: "review", message: "Fixed a typo." },
    ]);
    expect(issue(1).next).toBe("approveWork");
  });

  it("waits for approval once the plan is saved, revises it in the plan's session, then implements and reviews it", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, {
      issueNum: 1,
      title: "Plan me",
      workflow: "plan-implement-review",
    });

    const planner = await claudeRun(1, "agent");
    await upsertPlan(planner, "Step 1.");
    await settled(1);
    expect(issue(1).plan).toBe("Step 1.");
    expect(progress(issue(1))).toBe("waiting");
    expect(awaitedApproval(issue(1))).toBe("approvePlan");

    await dispatch(RunIssueSession, { ...resumed(1), prompt: "Add step 2." });
    await vi.waitFor(() => expect(ran).toHaveLength(2));
    await upsertPlan(ran[1]!.runId, "Step 1. Step 2.");
    await endTurn(ran[1]!.runId, "Added step 2.");
    await settled(1);
    expect(sessionsOf(issue(1))).toHaveLength(1);
    expect(awaitedApproval(issue(1))).toBe("approvePlan");

    await dispatch(ApproveStage, { issueNum: 1, stage: "approvePlan" });
    await endTurn(await claudeRun(1, "agent", 2), "Implemented.");
    await endTurn(await claudeRun(1, "agent", 3), "Reviewed.");
    await settled(1);

    expect(issue(1).plan).toBe("Step 1. Step 2.");
    expect(ran.map((step) => step.command)).toEqual([
      sessionStart(ran[0], { model: "fable" }, planPrompt()),
      claude(ran[1]!.runId, { model: "fable" }, "--resume", planner, "Add step 2."),
      sessionStart(ran[2], { model: "opus" }, implementPrompt(true)),
      sessionStart(ran[3], { model: "fable" }, reviewPrompt(true)),
    ]);
    expect(sessionsOf(issue(1)).map(({ step }) => step)).toEqual(["plan", "implement", "review"]);
    expect(latest(1, "approvePlan")).toMatchObject({ kind: "approval", status: "done" });
    expect(issue(1).next).toBe("approveWork");
    expect(progress(issue(1))).toBe("waiting");
  });

  it("approves only a finished stage, and only once", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, {
      issueNum: 1,
      title: "Wait",
      workflow: "plan-implement-review",
    });
    const planner = await claudeRun(1, "agent");

    await expectRejected(
      ApproveStage,
      { issueNum: 1, stage: "plan" },
      "There is no such approval.",
    );
    await expectRejected(
      ApproveStage,
      { issueNum: 1, stage: "approvePlan" },
      "The stage to approve has not finished.",
    );

    await upsertPlan(planner, "Plan.");
    await settled(1);
    await dispatch(ApproveStage, { issueNum: 1, stage: "approvePlan" });
    await expectRejected(
      ApproveStage,
      { issueNum: 1, stage: "approvePlan" },
      "The stage is already approved.",
    );
  });

  it("keeps the plan stage running when a turn ends without a saved plan", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, {
      issueNum: 1,
      title: "Ask first",
      workflow: "plan-implement-review",
    });

    const planner = await claudeRun(1, "agent");
    await endTurn(planner, "Which database?");
    await app().settled();
    expect(progress(issue(1))).toBe("running");
    expect(awaitedApproval(issue(1))).toBeUndefined();

    await upsertPlan(planner, "Use Postgres.");
    await settled(1);
    expect(awaitedApproval(issue(1))).toBe("approvePlan");
    expect(latest(1, "plan")).toMatchObject({ status: "done", message: "Use Postgres." });
  });

  it("approves a plan only once one is saved", async () => {
    steps(() => ({ exitCode: 0 }));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, {
      issueNum: 1,
      title: "No plan",
      workflow: "plan-implement-review",
    });

    await settled(1);
    expect(awaitedApproval(issue(1))).toBe("approvePlan");
    await expectRejected(
      ApproveStage,
      { issueNum: 1, stage: "approvePlan" },
      "There is no plan to approve.",
    );
  });

  it("reads an issue with GetIssue, with its plan once one is saved", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, {
      issueNum: 1,
      title: "Add a login page",
      prompt: "With email.",
      workflow: "plan-implement-review",
    });
    const planner = await claudeRun(1, "agent");

    const before = await dispatch(GetIssue, { issueNum: 1 });
    expect(before).toMatchObject({ issue: "# Add a login page\n\nWith email." });
    expect(before).not.toHaveProperty("plan");

    await upsertPlan(planner, "Step 1.");
    expect(await dispatch(GetIssue, { issueNum: 1 })).toMatchObject({
      issue: "# Add a login page\n\nWith email.",
      plan: "Step 1.",
    });
  });

  it("lists what happened to an issue in GetIssue, one row for edits in a row", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(WriteIssue, { issueNum: 1, title: "Upd" });
    await dispatch(WriteIssue, { issueNum: 1, title: "Updates" });
    await dispatch(SetupWorktree, { issueNum: 1, workflow: "plan-implement-review" });
    const planner = await claudeRun(1, "agent");
    await upsertPlan(planner, "Step 1.");
    await upsertPlan(planner, "Step 1. Step 2.");
    await upsertPlan(planner, "Step 1. Step 2. Step 3.");

    const { updates } = await dispatch(GetIssue, { issueNum: 1 });
    expect(updates.map(({ status }) => status)).toEqual([
      "issue created",
      "issue updated",
      "issue started",
      "plan created",
      "plan updated",
    ]);
  });

  it("rejects GetIssue for an issue that does not exist", async () => {
    await expectRejected(GetIssue, { issueNum: 9 }, "There is no issue #9.");
  });

  it("starts the next stage on its own up to an approval, and the stage after it once approved", async () => {
    commands({ lint: "pnpm lint", test: "pnpm test" });
    const { sessionId } = await implementing("Step by step");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });

    await endTurn(sessionId);
    await settled(1);
    await app().settled();
    expect(ran.map((step) => step.command)).toEqual(["pnpm lint", "pnpm test"]);
    expect(awaitedApproval(issue(1))).toBe("approveWork");

    await dispatch(ApproveStage, { issueNum: 1, stage: "approveWork" });
    await vi.waitFor(
      () => expect(statuses(1)).toMatchObject({ lint: "done", test: "done", commit: "skipped" }),
      WAIT,
    );
    expect(awaitedApproval(issue(1))).toBe("approveChanges");
  });

  it("goes on to the stage onSuccess names", async () => {
    commands({ format: "make format", lint: "make lint", test: "make check" });
    flow("format", { onSuccess: "test" });
    const { sessionId } = await implementing("Jump");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });

    await endTurn(sessionId);
    await settled(1);
    expect(ran.map((step) => step.command)).toEqual(["make format", "make check"]);
  });

  it("sends a failed check to the session of the stage onFail names", async () => {
    commands({ lint: "echo 'src/a.ts: unused variable' >&2; exit 1" });
    flow("lint", { onFail: fixIn("last") });
    const { sessionId } = await implementing("Fix lint");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? new Promise(() => {}) : run(step);
    });

    await endTurn(sessionId);
    await vi.waitFor(() => expect(ran).toHaveLength(2), WAIT);

    const log = join(LOG_DIR, "1-lint.log");
    expect(ran[1]?.command).toBe(
      agent(
        ran[1]?.runId,
        "--resume",
        sessionId,
        failurePrompt("lint", "src/a.ts: unused variable", log),
      ),
    );
    expect(sessionsOf(issue(1))).toHaveLength(1);
    expect(statuses(1)).toMatchObject({ agent: "running", lint: "pending" });
  });

  it("starts a new session for a failed check when onFail asks for one", async () => {
    commands({ test: "echo failing; exit 1" });
    flow("test", { onFail: fixIn("new") });
    const { sessionId } = await implementing("Fresh fix");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? new Promise(() => {}) : run(step);
    });

    await endTurn(sessionId);

    const fixer = await claudeRun(1, "agent", 2);
    const log = join(LOG_DIR, "1-test.log");
    expect(ran.at(-1)?.command).toBe(
      agent(fixer, "--session-id", fixer, failurePrompt("test", "failing", log)),
    );
  });

  it("starts only a workflow whose onSuccess and onFail name its own stages", async () => {
    commands({ lint: "pnpm lint" });
    flow("lint", { onFail: "review" });
    await dispatch(CreateIssue, {});
    await expectRejected(
      SetupWorktree,
      { issueNum: 1, title: "Nowhere" },
      "Implement: lint names review, which is not a stage.",
    );
  });

  it("starts only a workflow the config lists, whose prompts exist", async () => {
    await dispatch(CreateIssue, {});

    await expectRejected(
      SetupWorktree,
      { issueNum: 1, title: "Unknown", workflow: "nope" },
      'There is no workflow "nope".',
    );
    workshop.workflows.push({
      id: "missing",
      name: "Missing",
      stages: {
        implement: {
          command: ({ issueNum }) => RunIssueSession.create({ issueNum, sessionType: "missing" }),
        },
      },
    });
    try {
      await expectRejected(
        SetupWorktree,
        { issueNum: 1, title: "Missing", workflow: "missing" },
        'Missing: there is no session type "missing".',
      );
    } finally {
      workshop.workflows.pop();
    }
    expectProjection(issues, { issues: { 1: { status: "new" } } });
  });

  it("goes on from a stage that runs again", async () => {
    steps(() => ({ exitCode: 0 }));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Again", workflow: "implement-review" });
    await settled(1);

    await runStage(1, "implement");
    await settled(1);

    expect(sessionsOf(issue(1)).map(({ step }) => step)).toEqual([
      "implement",
      "review",
      "implement",
      "review",
    ]);
  });

  it("does not run the stages after a session that only fixes a failed check", async () => {
    steps(() => ({ exitCode: 0 }));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Fix", workflow: "implement-review" });
    await settled(1);

    await dispatch(RunIssueSession, { ...resumed(1), prompt: "Fix the lint." });
    await settled(1);

    expect(sessionsOf(issue(1)).map(({ step }) => step)).toEqual(["implement", "review"]);
    expect(issue(1).next).toBe("approveWork");
  });
});

describe("setting up the worktree", () => {
  it("runs the workflow's setup command in the worktree as its own step, then implements the issue", async () => {
    commands({ setup: "echo ready > setup.txt" });
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? { exitCode: 0 } : run(step);
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Set up first" });
    await settled(1);
    await app().settled();

    const [setup, claude] = ran;
    const worktree = issue(1).worktree!;
    expect(ran).toHaveLength(2);
    expect(setup?.command).toBe("echo ready > setup.txt");
    expect(setup?.cwd).toBe(worktree);
    expect(readFileSync(join(worktree, "setup.txt"), "utf8")).toBe("ready\n");
    expect(claude?.command).toBe(
      agent(claude?.runId, "--session-id", claude?.runId ?? "", implementPrompt()),
    );
    expect(latest(1, "setup")).toMatchObject({ status: "done", runId: setup?.runId });
    expect(session(1)).toMatchObject({ status: "done", sessionId: claude?.runId });
  });

  it("fails the setup step without starting claude, and implements on that worktree when told to", async () => {
    commands({ setup: "echo 'no lockfile' >&2; exit 1" });
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? { exitCode: 0 } : run(step);
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Broken setup" });
    await settled(1);
    await app().settled();

    expect(ran).toHaveLength(1);
    expect(statuses(1)).toMatchObject({ setup: "failed", agent: "pending" });
    expect(latest(1, "setup").output).toContain("no lockfile");
    expect(sessionsOf(issue(1))).toEqual([]);
    expect(issue(1).next).toBe("implement");

    await runStage(1, "setup");
    await settled(1);
    expect(ran).toHaveLength(2);
    expect(statuses(1)).toMatchObject({ setup: "failed", agent: "pending" });
    expect(sessionsOf(issue(1))).toEqual([]);

    await next(1);
    await settled(1);
    expect(ran[2]?.command).toBe(
      agent(ran[2]?.runId, "--session-id", ran[2]?.runId ?? "", implementPrompt()),
    );
    expect(statuses(1)).toMatchObject({ setup: "failed", agent: "done", commit: "pending" });
  });

  it("goes on to the stage after it when run again", async () => {
    commands({ setup: "echo ready >> setup.txt" });
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? { exitCode: 0 } : run(step);
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Set up once" });
    await settled(1);
    await dispatch(RunIssueSession, { issueNum: 1 });
    await settled(1);
    expect(ran.filter(isClaude)).toHaveLength(2);
    expect(attempts(1, "setup")).toBe(1);

    await runStage(1, "setup");
    await settled(1);
    await app().settled();
    expect(ran).toHaveLength(5);
    expect(latest(1, "setup")).toMatchObject({ status: "done" });
    expect(attempts(1, "setup")).toBe(2);
    expect(sessionsOf(issue(1)).map(({ step }) => step)).toEqual([
      "implement",
      "empty",
      "implement",
    ]);
    expect(readFileSync(join(issue(1).worktree!, "setup.txt"), "utf8")).toBe("ready\nready\n");
  });
});

describe("a session", () => {
  it("starts empty, with claude in the worktree and no prompt", async () => {
    await implemented("Empty");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });

    await dispatch(RunIssueSession, { issueNum: 1 });
    await through(1);

    const [step] = ran;
    expect(step?.command).toBe(agent(step?.runId, "--session-id", step?.runId ?? ""));
    expect(step?.cwd).toBe(issue(1).worktree);
    expect(session(1, 2)).toMatchObject({ step: "empty", claude: {}, status: "done" });
    expect(issue(1).agent).toBe(session(1, 2).stepId);
    expect(statuses(1)).toEqual({ agent: "done", commit: "skipped" });
  });

  it("starts with a prompt and claude options of its own", async () => {
    await implemented("Prompted");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(RunIssueSession, {
      issueNum: 1,
      prompt: "Tidy up",
      claude: { model: "haiku" },
    });
    await settled(1);
    expect(ran[0]?.command).toBe(
      claude(
        ran[0]?.runId ?? "",
        { model: "haiku" },
        "--session-id",
        ran[0]?.runId ?? "",
        "Tidy up",
      ),
    );
  });

  it("starts a session while another one is running", async () => {
    await implementing("Busy");
    await dispatch(RunIssueSession, { issueNum: 1 });
    expect(issue(1).agent).toBe(session(1, 2).stepId);
    expect(session(1, 1).status).toBe("running");
    expect(session(1, 2).status).toBe("running");
  });

  it("waits for the approval before commit once the agent's turn ends, and does not block a new session", async () => {
    const { sessionId } = await implementing("Idle");
    await endTurn(sessionId);
    await settled(1);
    expect(progress(issue(1))).toBe("waiting");
    expect(awaitedApproval(issue(1))).toBe("approveWork");

    await dispatch(RunIssueSession, { issueNum: 1 });
    expect(issue(1).agent).toBe(session(1, 2).stepId);
    expect(session(1).status).toBe("done");
    expect(statuses(1)).toMatchObject({ agent: "running", commit: "pending" });
  });

  it("puts format, lint, test and commit back to not started", async () => {
    commands({ format: "pnpm format", lint: "pnpm lint", test: "pnpm test" });
    await implemented("Again");
    expect(statuses(1)).toMatchObject({
      format: "done",
      lint: "done",
      test: "done",
      commit: "skipped",
    });
    steps(() => ({ exitCode: 0 }));

    await dispatch(RunIssueSession, { issueNum: 1 });
    await settled(1);

    expect(statuses(1)).toEqual({
      agent: "done",
      format: "pending",
      lint: "pending",
      test: "pending",
      commit: "pending",
    });
    expect(issue(1).next).toBe("format");
  });

  it("runs a step while a session is running", async () => {
    commands({ lint: "pnpm lint" });
    await implementing("Meanwhile");
    steps(() => ({ exitCode: 0 }));
    await runStage(1, "lint");
    await vi.waitFor(() => expect(latest(1, "lint").status).toBe("done"), WAIT);
    expect(session(1, 1).status).toBe("running");
  });

  it("runs any step out of order, leaving the steps it jumps over pending", async () => {
    commands({ format: "pnpm format", lint: "pnpm lint", test: "pnpm test" });
    await implemented("Out of order");
    await dispatch(RunIssueSession, { issueNum: 1 });
    await settled(1);

    await runStage(1, "commit");
    await settled(1);
    expect(statuses(1)).toEqual({
      agent: "done",
      format: "pending",
      lint: "pending",
      test: "pending",
      commit: "skipped",
    });
    expect(progress(issue(1))).toBe("done");

    await runStage(1, "test");
    await settled(1);
    expect(statuses(1)).toEqual({
      agent: "done",
      format: "pending",
      lint: "pending",
      test: "done",
      commit: "pending",
    });
    expect(issue(1).next).toBe("approveWork");
  });

  it("moves the issue's base to the commit a session rebased the branch onto", async () => {
    const { worktree, sessionId, base } = await implementing("Rebased");
    await commitIn(workshop.target, "elsewhere.md", "feat: elsewhere");
    await git(worktree, ["rebase", "main"]);

    await endTurn(sessionId);
    await settled(1);

    expect(issue(1).base).toBe(await revParse(workshop.target, "main"));
    expect(issue(1).base).not.toBe(base);
  });

  it("starts only on an open issue", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(RunIssueSession, { issueNum: 1 }, /not started/);
    await implemented("Merged");
    await landed(2, "merged.md", "feat: merged");
    await expectRejected(RunIssueSession, { issueNum: 2 }, "The issue is merged.");
  });

  it("implements only while the issue's worktree exists", async () => {
    await implemented("Removed");
    const { worktree } = issue(1);
    await git(workshop.target, ["worktree", "remove", "--force", worktree!]);
    await expectFailed(
      RunStage,
      { issueNum: 1, stage: "implement" },
      `The worktree ${worktree} is gone.`,
    );
    expect(sessionsOf(issue(1))).toHaveLength(1);
  });
});

describe("previewing an issue", () => {
  beforeEach(() => commands({ preview: "pnpm install && pnpm start" }));

  it("runs the command of the workflow's preview stage in the worktree", async () => {
    await implemented("Preview me");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(PreviewIssue, { issueNum: 1 });

    const [step] = ran;
    expect(step?.command).toBe("pnpm install && pnpm start");
    expect(step?.cwd).toBe(issue(1).worktree);
    expectProjection(issues, {
      issues: {
        1: { status: "open", preview: { runId: step?.runId, running: false, finished: true } },
      },
    });
  });

  it("records how the preview stopped", async () => {
    await implemented("Stop me");
    steps(() => ({ exitCode: 130 }));
    await dispatch(PreviewIssue, { issueNum: 1 });
    expectProjection(issues, {
      issues: {
        1: { preview: { running: false, finished: false, exitCode: 130 } },
      },
    });
  });

  it("starts and stops the preview without moving the workflow on", async () => {
    commands({ test: "pnpm test", preview: "pnpm start" });
    const { sessionId } = await implementing("Preview on the side");
    let stop = () => {};
    steps((step) =>
      isPreview(step)
        ? new Promise((resolve) => (stop = () => resolve({ exitCode: 0 })))
        : { exitCode: 0 },
    );
    await endTurn(sessionId);
    await settled(1);
    const before = issue(1).steps.length;
    expect(awaitedApproval(issue(1))).toBe("approveWork");

    await dispatch(PreviewIssue, { issueNum: 1 });
    await vi.waitFor(() => expect(issue(1).preview?.running).toBe(true), WAIT);
    stop();
    await vi.waitFor(() => expect(issue(1).preview?.running).toBe(false), WAIT);
    await app().settled();

    expect(issue(1).steps).toHaveLength(before);
    expect(awaitedApproval(issue(1))).toBe("approveWork");
  });

  it("previews only an issue with a worktree", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(PreviewIssue, { issueNum: 1 }, /no worktree/);
  });

  it("previews only a workflow whose review sets a preview", async () => {
    commands({});
    await implemented("No preview");
    await expectRejected(PreviewIssue, { issueNum: 1 }, "The issue's workflow has no preview.");
    expect(issue(1).preview).toBeUndefined();
  });

  it("previews while claude is still implementing", async () => {
    steps((step) => (isClaude(step) ? new Promise(() => {}) : { exitCode: 0 }));
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Preview early" });
    await dispatch(PreviewIssue, { issueNum: 1 });
    expectProjection(issues, {
      issues: { 1: { status: "open", preview: { running: false, finished: true } } },
    });
    expect(statuses(1).agent).toBe("running");
  });

  it("merges while the preview runs", async () => {
    await implemented("Busy preview");
    let stop = () => {};
    steps((step) =>
      isPreview(step)
        ? new Promise((resolve) => (stop = () => resolve({ exitCode: 0 })))
        : new Promise(() => {}),
    );
    await dispatch(PreviewIssue, { issueNum: 1 });
    await vi.waitFor(() => expect(issue(1).preview?.runId).toBeDefined());
    await landed(1, "busy.md", "feat: busy");
    expectProjection(issues, {
      issues: { 1: { status: "merged", preview: { running: true } } },
    });
    stop();
  });

  it("restarts the preview in place of the one still running", async () => {
    await implemented("Restart me");
    let stopFirst = () => {};
    steps(() => new Promise((resolve) => (stopFirst = () => resolve({ exitCode: 143 }))));
    await dispatch(PreviewIssue, { issueNum: 1 });
    const first = await vi.waitFor(() => issue(1).preview!.runId!);
    steps(() => ({ exitCode: 0 }));
    await dispatch(PreviewIssue, { issueNum: 1 });
    const second = issue(1).preview!.runId;
    expect(second).not.toBe(first);
    stopFirst();
    await vi.waitFor(() => expectEvent(RunFailed, { runId: first }));
    expectProjection(issues, {
      issues: { 1: { preview: { runId: second, running: false, finished: true } } },
    });
  });
});

describe("formatting, linting and testing", () => {
  it("goes from the agent to commit when the workflow has no format, lint or test stage", async () => {
    await implemented("Nothing to check");
    expect(statuses(1)).toEqual({ agent: "done", commit: "skipped" });
    expect(issue(1).steps.map(({ step }) => step)).toEqual(["implement", "commit"]);
  });

  it("runs lint and then test once the agent's turn ends, and nothing before", async () => {
    commands({ lint: "pnpm lint", test: "pnpm test" });
    const { worktree, sessionId } = await implementing("Scripted");
    writeFileSync(join(worktree, "changed.md"), "Scripted\n");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? new Promise(() => {}) : { exitCode: 0 };
    });

    await app().settled();
    expect(ran).toEqual([]);

    await endTurn(sessionId);
    await settled(1);
    await app().settled();
    expect(statuses(1)).toEqual({
      agent: "done",
      lint: "done",
      test: "done",
      commit: "pending",
    });
    const [lint, test] = ran;
    expect(lint?.command).toBe("pnpm lint");
    expect(lint?.cwd).toBe(worktree);
    expect(latest(1, "lint")).toMatchObject({ runId: lint?.runId, exit: { finished: true } });
    expect(test?.command).toBe("pnpm test");
    expect(ran).toHaveLength(2);

    await next(1);
    await claudeRun(1, "agent", 2);
    expect(statuses(1)).toEqual({
      agent: "done",
      lint: "done",
      test: "done",
      commit: "running",
    });
  });

  it("runs the lint and test commands of the workflow's stages", async () => {
    commands({ lint: "make lint", test: "make check" });
    const { sessionId } = await implementing("Configured");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await endTurn(sessionId);
    await through(1);
    expect(ran.map((step) => step.command)).toEqual(["make lint", "make check"]);
  });

  it("runs the format command before lint", async () => {
    commands({ format: "make format", lint: "make lint" });
    const { sessionId } = await implementing("Formatted");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await endTurn(sessionId);
    await through(1);
    expect(ran.map((step) => step.command)).toEqual(["make format", "make lint"]);
  });

  it("waits with a failed lint until it is sent to a session, and runs the checks again once its turn ends", async () => {
    const fixed = join(mkdtempSync(join(tmpdir(), "lint-")), "fixed");
    commands({ lint: `test -f ${fixed} || { echo 'src/a.ts: unused variable' >&2; exit 1; }` });
    const { worktree, sessionId } = await implementing("Lint me");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? new Promise(() => {}) : run(step);
    });
    await endTurn(sessionId);
    await settled(1);
    await app().settled();

    const output = "src/a.ts: unused variable";
    expect(ran).toHaveLength(1);
    expect(ran[0]?.cwd).toBe(worktree);
    expect(statuses(1)).toMatchObject({ agent: "done", lint: "failed" });
    expect(progress(issue(1))).toBe("failed");

    await dispatch(RunIssueSession, fixing(1, "lint"));
    const log = join(LOG_DIR, "1-lint.log");
    await vi.waitFor(() => expect(ran).toHaveLength(2), WAIT);
    expect(ran[1]?.command).toBe(
      agent(ran[1]?.runId, "--resume", sessionId, failurePrompt("lint", output, log)),
    );
    expect(failurePrompt("lint", output, log)).toContain(log);
    expect(readFileSync(log, "utf8")).toBe(output);
    expect(statuses(1)).toMatchObject({ agent: "running", lint: "pending" });
    await vi.waitFor(() =>
      expect(turnsOf(issue(1), "implement")).toMatchObject([
        { session: session(1).stepId, runId: sessionId, prompt: implementPrompt() },
        {
          session: session(1).stepId,
          runId: ran[1]?.runId,
          prompt: failurePrompt("lint", output, log),
        },
      ]),
    );
    expect(turnsOf(issue(1), "implement").map(openClaude)).toEqual([undefined, ran[1]?.runId]);
    expect(latest(1, "lint")).toMatchObject({
      output,
      exit: { finished: false, exitCode: 1 },
    });
    expect(attempts(1, "lint")).toBe(1);

    writeFileSync(fixed, "");
    await endTurn(ran[1]!.runId);
    await settled(1);
    expect(ran).toHaveLength(2);
    await next(1);
    await settled(1);
    expect(ran).toHaveLength(3);
    expect(latest(1, "lint")).toMatchObject({ status: "done", output: undefined });
    expect(attempts(1, "lint")).toBe(2);
    await through(1);
    expect(statuses(1)).toEqual({
      agent: "done",
      lint: "done",
      commit: "skipped",
    });
  });

  it("fails a stopped lint", async () => {
    commands({ lint: "pnpm lint" });
    const { sessionId } = await implementing("Stop lint");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await endTurn(sessionId);
    const runId = await claudeRun(1, "lint");

    await dispatch(StopRuns, { runIds: [runId] });

    await vi.waitFor(
      () => expect(latest(1, "lint")).toMatchObject({ status: "failed", exit: { stopped: true } }),
      WAIT,
    );
    await app().settled();
    expect(ran.map((step) => step.command)).toEqual(["pnpm lint"]);
    expect(statuses(1)).toMatchObject({ agent: "done", lint: "failed" });
  });

  it("runs a failed check again, and goes on past it when told to", async () => {
    commands({ test: "echo failing; exit 1" });
    const { sessionId } = await implementing("Skip past");
    steps((step) => run(step));
    await endTurn(sessionId);
    await settled(1);
    expect(progress(issue(1))).toBe("failed");

    await runStage(1, "test");
    await settled(1);
    expect(latest(1, "test")).toMatchObject({ status: "failed", output: "failing" });
    expect(attempts(1, "test")).toBe(2);
    expect(issue(1).next).toBe("approveWork");

    await next(1);
    await through(1);
    expect(statuses(1)).toEqual({
      agent: "done",
      test: "failed",
      commit: "skipped",
    });
    expect(progress(issue(1))).toBe("done");
  });

  it("sends a failed check to a new session when told to", async () => {
    commands({ test: "echo failing; exit 1" });
    const { sessionId } = await implementing("Fresh eyes");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? new Promise(() => {}) : run(step);
    });
    await endTurn(sessionId);
    await settled(1);

    await dispatch(RunIssueSession, { issueNum: 1, failure: { stage: "test", output: "failing" } });

    const fixer = await claudeRun(1, "agent", 2);
    const log = join(LOG_DIR, "1-test.log");
    expect(ran.at(-1)?.command).toBe(
      agent(fixer, "--session-id", fixer, failurePrompt("test", "failing", log)),
    );
    expect(issue(1).agent).toBe(session(1, 2).stepId);
    expect(statuses(1)).toMatchObject({ agent: "running", test: "pending" });
  });

  it("names the full output when it is longer than the prompt holds", async () => {
    commands({
      lint: 'for i in $(seq 1 3000); do echo "warning $i"; done; echo \'error: the one that matters\'; for i in $(seq 1 3000); do echo "warning after $i"; done; exit 1',
    });
    const { sessionId } = await implementing("Noisy");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? new Promise(() => {}) : run(step);
    });

    await endTurn(sessionId);
    await settled(1);
    await dispatch(RunIssueSession, fixing(1, "lint"));
    await vi.waitFor(() => expect(ran).toHaveLength(2), WAIT);

    const log = join(LOG_DIR, "1-lint.log");
    const prompt = ran[1]?.command ?? "";
    expect(prompt).toContain(log);
    expect(prompt).not.toContain("the one that matters");
    expect(prompt).toContain("warning after 3000");
    expect(readFileSync(log, "utf8")).toContain("error: the one that matters");
  });
});

const changed = async (title: string) => {
  const started = await implementing(title);
  writeFileSync(join(started.worktree, "changed.md"), `${title}\n`);
  return started;
};

const staged = async (worktree: string) =>
  (await git(worktree, ["diff", "--cached", "--name-only"])).trim().split("\n");

async function checked(issueNum: number) {
  await settled(issueNum);
  for (let stage = upcoming(issueNum); stage && isCommandStage(stage); stage = upcoming(issueNum)) {
    await next(issueNum);
    await settled(issueNum);
  }
}

async function committing(session?: string, nth = 2) {
  await endTurn(await claudeRun(1, "agent"));
  await checked(1);
  await runStage(1, "commit", { session });
  return claudeRun(1, "agent", session === undefined ? nth : 1);
}

describe("committing", () => {
  it("stages the worktree's changes and has claude commit them in a new session", async () => {
    const { worktree, base } = await changed("Add a footer bar");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });

    const committer = await committing();

    const [step] = ran;
    expect(step?.command).toBe(agent(committer, "--session-id", committer, commitPrompt("main")));
    expect(step?.cwd).toBe(worktree);
    expect(await revParse(worktree, "HEAD")).toBe(base);
    expect(await staged(worktree)).toEqual(["changed.md"]);
    expect(session(1, 2)).toMatchObject({ step: "empty", status: "running", runId: committer });
    expect(latest(1, "commit")).toMatchObject({ status: "running", session: session(1, 2).stepId });
    expect(turnsOf(issue(1), "commit")).toMatchObject([
      {
        session: session(1, 2).stepId,
        runId: committer,
        prompt: commitPrompt("main"),
      },
    ]);
    expect(turnsOf(issue(1), "implement")).toMatchObject([{ session: session(1).stepId }]);
    expect(statuses(1)).toEqual({ agent: "done", commit: "running" });

    await git(worktree, ["commit", "--quiet", "-m", "feat: add a footer bar"]);
    await endTurn(committer);
    await settled(1);

    expect(progress(issue(1))).toBe("done");
    expect(latest(1, "commit")).toMatchObject({
      status: "done",
      sha: await revParse(worktree, "HEAD"),
    });
    expect(session(1, 2)).toMatchObject({ status: "done", exit: { finished: true } });
    expect(await revParse(worktree, "HEAD~1")).toBe(base);
    expect(issue(1).agent).toBe(session(1).stepId);
  });

  it("commits in the session it is sent to, without running the checks again", async () => {
    commands({ lint: "pnpm lint" });
    const { worktree, sessionId } = await changed("Same session");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return isClaude(step) ? new Promise(() => {}) : { exitCode: 0 };
    });

    const committer = await committing(session(1).stepId);

    expect(ran[1]?.command).toBe(agent(committer, "--resume", sessionId, commitPrompt("main")));
    expect(sessionsOf(issue(1))).toHaveLength(1);
    expect(latest(1, "commit")).toMatchObject({ status: "running", session: session(1).stepId });
    expect(turnsOf(issue(1), "implement")).toMatchObject([{ runId: sessionId }]);
    expect(turnsOf(issue(1), "commit")).toMatchObject([
      { session: session(1).stepId, runId: committer },
    ]);

    await git(worktree, ["commit", "--quiet", "-m", "feat: same session"]);
    await endTurn(committer);
    await settled(1);

    expect(latest(1, "commit").status).toBe("done");
    expect(session(1).status).toBe("done");
    expect(attempts(1, "lint")).toBe(1);
    expect(statuses(1)).toMatchObject({ lint: "done", commit: "done" });
  });

  it("commits only in a session whose claude is idle", async () => {
    await changed("Busy committer");
    await expectFailed(
      RunStage,
      { issueNum: 1, stage: "commit", session: session(1).stepId },
      "Claude is still working in Implement.",
    );
  });

  it("ends on a failed commit, then commits again or sends the failure to a session when told to", async () => {
    const { worktree, sessionId, base } = await changed("Hooked");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    const reported = "pre-commit: lint failed";
    const first = await committing();

    await endTurn(first, reported);
    await settled(1);
    await app().settled();

    expect(ran).toHaveLength(1);
    expectEvent(RunSucceeded, { runId: ran[0]?.runId });
    expect(progress(issue(1))).toBe("failed");
    expect(latest(1, "commit")).toMatchObject({ status: "failed", output: reported });
    expect(attempts(1, "commit")).toBe(1);

    await runStage(1, "commit", { session: session(1, 2).stepId });
    await vi.waitFor(() => expect(ran).toHaveLength(2), WAIT);
    const second = await claudeRun(1, "agent", 2);
    expect(ran[1]?.command).toBe(agent(second, "--resume", first, commitPrompt("main")));
    await endTurn(second, reported);
    await settled(1);
    expect(latest(1, "commit")).toMatchObject({ status: "failed" });
    expect(attempts(1, "commit")).toBe(2);

    await dispatch(RunIssueSession, fixing(1, "commit"));
    await vi.waitFor(() => expect(ran).toHaveLength(3), WAIT);
    const log = join(LOG_DIR, "1-commit.log");
    expect(ran[2]?.command).toBe(
      agent(ran[2]?.runId, "--resume", sessionId, failurePrompt("commit", reported, log)),
    );
    expect(statuses(1)).toMatchObject({ agent: "running", commit: "pending" });

    writeFileSync(join(worktree, "changed.md"), "Linted\n");
    const third = await committing();

    expect(ran[3]?.command).toBe(agent(third, "--resume", first, commitPrompt("main")));
    expect(sessionsOf(issue(1))).toHaveLength(2);
    expect(await revParse(worktree, "HEAD")).toBe(base);
    expect(await staged(worktree)).toEqual(["changed.md"]);
    await git(worktree, ["commit", "--quiet", "-m", "feat: hooked"]);
    await endTurn(third);
    await settled(1);

    expect(latest(1, "commit")).toMatchObject({
      status: "done",
      sha: await revParse(worktree, "HEAD"),
    });
    expect(attempts(1, "commit")).toBe(3);
  });

  it("commits in a new session when told to, in place of the last commit's", async () => {
    const { worktree } = await changed("Fresh committer");
    steps(() => new Promise(() => {}));
    const first = await committing();
    await git(worktree, ["commit", "--quiet", "-m", "feat: first"]);
    await endTurn(first);
    await settled(1);

    writeFileSync(join(worktree, "changed.md"), "Again\n");
    await runStage(1, "commit", { session: "new" });
    const second = await claudeRun(1, "agent", 3);

    expect(second).not.toBe(first);
    expect(latest(1, "commit")).toMatchObject({ status: "running", session: session(1, 3).stepId });
  });

  it("fails when the turn ends before the branch is rebased onto main", async () => {
    const { worktree } = await changed("Behind main");
    await commitIn(workshop.target, "trunk.md", "feat: trunk moved on");
    steps(() => new Promise(() => {}));
    const committer = await committing();

    await git(worktree, ["commit", "--quiet", "-m", "feat: behind main"]);
    await endTurn(committer);
    await settled(1);

    expect(latest(1, "commit")).toMatchObject({
      status: "failed",
      output: "Claude ended its turn without rebasing the branch onto main.",
    });

    await git(worktree, ["rebase", "main"]);
    await runStage(1, "commit");
    await settled(1);
    expect(latest(1, "commit").status).toBe("skipped");
  });

  it("fails when its claude is stopped", async () => {
    await changed("Stop the commit");
    const runId = await committing();

    await dispatch(StopRuns, { runIds: [runId] });

    await vi.waitFor(
      () =>
        expect(latest(1, "commit")).toMatchObject({
          status: "failed",
          output: "Claude was stopped before committing.",
        }),
      WAIT,
    );
  });

  it("is skipped when the worktree is clean", async () => {
    await implemented("Nothing to commit");
    expect(statuses(1).commit).toBe("skipped");
  });

  it("leaves the changes in the worktree when the workflow has no commit stage", async () => {
    workshop.workflows.push({
      id: "by-hand",
      name: "By hand",
      stages: {
        implement: {
          command: ({ issueNum }) => RunIssueSession.create({ issueNum, sessionType: "implement" }),
        },
      },
    });
    try {
      const ran: TestStep[] = [];
      steps((step) => {
        ran.push(step);
        return { exitCode: 0 };
      });
      await dispatch(CreateIssue, {});
      await dispatch(SetupWorktree, { issueNum: 1, title: "By hand", workflow: "by-hand" });
      await settled(1);
      const worktree = issue(1).worktree!;
      writeFileSync(join(worktree, "changed.md"), "By hand\n");

      await expectRejected(
        RunStage,
        { issueNum: 1, stage: "commit" },
        "The workflow by-hand in project.config.ts has no stage commit.",
      );

      expect(stepOf(issue(1), "commit")).toBeUndefined();
      expect(await isClean(worktree)).toBe(false);
      expect(ran.filter(isClaude)).toHaveLength(1);
    } finally {
      workshop.workflows.pop();
    }
  });
});

describe("merging an issue", () => {
  it("merges the committed branch into main in a terminal", async () => {
    await implemented("Add a page");
    const { worktree = "", branch = "" } = issue(1);
    await commitIn(worktree, "page.md", "feat: add a page");
    const head = await revParse(worktree, "HEAD");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return run(step);
    });

    await runStage(1, "merge");

    await vi.waitFor(() => expect(issue(1).status).toBe("merged"), WAIT);
    expect(ran.map(({ command, cwd }) => ({ command, cwd }))).toEqual([
      {
        command: `node ${join(workshop.root, "scripts/merge.ts")} ${sh`${branch} ${worktree}`}`,
        cwd: workshop.target,
      },
    ]);
    expect(await revParse(workshop.target, "main")).toBe(head);
    expectProjection(issues, {
      issues: {
        1: {
          status: "merged",
          merge: { into: "main", running: false, runId: ran[0]!.runId, head, sha: head },
        },
      },
    });
  });

  it("stops the issue's claude once merged", async () => {
    const { sessionId } = await implementing("Close on merge");
    await endTurn(sessionId);
    await settled(1);
    steps(() => ({ exitCode: 0 }));
    await through(1);

    await landed(1, "closed.md", "feat: close on merge");

    expect(issue(1).status).toBe("merged");
    expectEvent(StepExited, { runId: sessionId });
  });

  it("rebases the branch onto main before merging when main moved on", async () => {
    await implemented("Add a footer");
    await commitIn(workshop.target, "header.md", "feat: add a header");
    const base = await revParse(workshop.target, "main");
    await landed(1, "footer.md", "feat: add a footer");

    const merged = await revParse(workshop.target, "main");
    expect(await revParse(workshop.target, "issue/1-add-a-footer")).toBe(merged);
    expectProjection(issues, {
      issues: { 1: { status: "merged", base, merge: { head: merged, sha: merged } } },
    });
    const log = (await git(workshop.target, ["log", "-2", "--format=%s"])).trim().split("\n");
    expect(log).toEqual(["feat: add a footer", "feat: add a header"]);
  });

  it("merges once the approval before it is given", async () => {
    await implemented("Approved");
    await commitIn(issue(1).worktree!, "approved.md", "feat: approved");
    steps((step) => (isMerge(step) ? run(step) : { exitCode: 0 }));
    expect(awaitedApproval(issue(1))).toBe("approveChanges");

    await dispatch(ApproveStage, { issueNum: 1, stage: "approveChanges" });
    await vi.waitFor(() => expect(issue(1).status).toBe("merged"), WAIT);
  });

  it("stays open when the merge fails, has the commit session rebase the branch, and merges once approved again", async () => {
    await implemented("Conflict");
    const worktree = issue(1).worktree!;
    await commitIn(workshop.target, "conflict.md", "feat: trunk version");
    await commitIn(worktree, "conflict.md", "feat: issue version");
    const ran: TestStep[] = [];
    steps(async (step) => {
      ran.push(step);
      if (!isClaude(step)) {
        return run(step);
      }
      await git(worktree, ["rebase", "-X", "theirs", "main"]);
      return { exitCode: 0 };
    });
    await runStage(1, "merge");
    await vi.waitFor(() => expect(stepOf(issue(1), "commit")?.status).toBe("done"), WAIT);
    await settled(1);

    const [merging, rebasing] = ran;
    const committer = session(1, 2);
    expect(merging?.cwd).toBe(workshop.target);
    expect(rebasing?.command).toBe(
      agent(rebasing?.runId, "--session-id", rebasing?.runId ?? "", commitPrompt("main")),
    );
    expect(rebasing?.cwd).toBe(worktree);
    expect(committer).toMatchObject({ name: "commit" });
    expect(latest(1, "commit")).toMatchObject({
      session: committer.stepId,
      sha: await revParse(worktree, "HEAD"),
    });
    expect(issue(1).agent).toBe(session(1).stepId);
    expect(awaitedApproval(issue(1))).toBe("approveChanges");
    expectProjection(issues, {
      issues: {
        1: {
          status: "open",
          merge: {
            running: false,
            sha: undefined,
            reason: "The rebase and merge into main failed.",
            exit: { finished: false, exitCode: 1 },
          },
        },
      },
    });
    expect(await isClean(workshop.target)).toBe(true);

    await dispatch(ApproveStage, { issueNum: 1, stage: "approveChanges" });
    await vi.waitFor(() => expect(issue(1).status).toBe("merged"), WAIT);
    const log = (await git(workshop.target, ["log", "-2", "--format=%s"])).trim().split("\n");
    expect(log).toEqual(["feat: issue version", "feat: trunk version"]);
  });

  it("merges only a clean worktree with commits on the branch", async () => {
    await implemented("Nothing yet");
    await expectFailed(RunStage, { issueNum: 1, stage: "merge" }, /Nothing was committed/);

    writeFileSync(join(issue(1).worktree!, "dirty.md"), "dirty\n");
    await expectFailed(RunStage, { issueNum: 1, stage: "merge" }, /uncommitted/);
    expectProjection(issues, { issues: { 1: { status: "open", merge: undefined } } });
  });

  it("merges only a workflow with a merge stage", async () => {
    workshop.workflows.push({
      id: "by-hand",
      name: "By hand",
      stages: {
        implement: {
          command: ({ issueNum }) => RunIssueSession.create({ issueNum, sessionType: "implement" }),
        },
      },
    });
    try {
      steps(() => ({ exitCode: 0 }));
      await dispatch(CreateIssue, {});
      await dispatch(SetupWorktree, { issueNum: 1, title: "By hand", workflow: "by-hand" });
      await settled(1);
      await commitIn(issue(1).worktree!, "by-hand.md", "feat: by hand");
      await expectRejected(
        RunStage,
        { issueNum: 1, stage: "merge" },
        "The workflow by-hand in project.config.ts has no stage merge.",
      );
      expect(issue(1).merge).toBeUndefined();
    } finally {
      workshop.workflows.pop();
    }
  });

  it("merges only an implemented issue with no session running", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(RunStage, { issueNum: 1, stage: "merge" }, /not started/);
    const { worktree } = await implementing("Busy");
    await commitIn(worktree, "busy-session.md", "feat: busy session");
    await expectRejected(RunStage, { issueNum: 2, stage: "merge" }, /Implement is still running/);
  });
});

const branches = async () =>
  (await git(workshop.target, ["branch", "--format=%(refname:short)"])).trim().split("\n");

describe("deleting an issue", () => {
  it("removes its worktree and its unmerged branch", async () => {
    await implemented("Throw away");
    const { worktree, branch } = issue(1);
    await commitIn(worktree!, "draft.md", "feat: draft");
    writeFileSync(join(worktree!, "scratch.md"), "scratch\n");

    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(state(issues).issues[1]).toBeUndefined();
    expect(existsSync(worktree!)).toBe(false);
    expect(await branches()).not.toContain(branch);
    expect(await git(workshop.target, ["worktree", "list"])).not.toContain(worktree);
  });

  it("keeps a merged issue's commits on the trunk", async () => {
    await implemented("Keep me");
    await landed(1, "kept.md", "feat: keep me");
    const { branch, merge } = issue(1);

    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(await branches()).not.toContain(branch);
    expect(await revParse(workshop.target, "main")).toBe(merge?.sha);
  });

  it("stops the claude its sessions kept", async () => {
    const { sessionId } = await implementing("Idle then delete");
    await endTurn(sessionId);
    await settled(1);

    await dispatch(DeleteIssue, { issueNum: 1 });

    expectEvent(StepExited, { runId: sessionId });
    expect(state(issues).issues[1]).toBeUndefined();
  });

  it("deletes an issue that was never started", async () => {
    await dispatch(CreateIssue, {});
    await dispatch(DeleteIssue, { issueNum: 1 });
    expect(state(issues).issues[1]).toBeUndefined();
  });

  it("deletes an issue whose worktree is already gone", async () => {
    await implemented("Gone");
    const { worktree, branch } = issue(1);
    await git(workshop.target, ["worktree", "remove", "--force", worktree!]);
    await dispatch(DeleteIssue, { issueNum: 1 });
    expect(await branches()).not.toContain(branch);
  });

  it("deletes an issue once its working claude is stopped", async () => {
    const { worktree, sessionId } = await implementing("Busy");

    await stopped(1);
    await dispatch(DeleteIssue, { issueNum: 1 });

    expectEvent(RunFailed, { runId: sessionId });

    expect(state(issues).issues[1]).toBeUndefined();
    expect(existsSync(worktree)).toBe(false);
  });

  it("deletes an issue once its claude and preview are stopped", async () => {
    commands({ preview: "pnpm start" });
    await implementing("Preview then delete");
    await dispatch(PreviewIssue, { issueNum: 1 });
    await vi.waitFor(() => expect(issue(1).preview?.runId).toBeDefined());
    expect(runsOf(issue(1))).toHaveLength(2);

    await stopped(1);
    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(state(issues).issues[1]).toBeUndefined();
  });

  it("deletes an issue once its running commit is stopped", async () => {
    await changed("Delete while committing");
    await committing();

    await stopped(1);
    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(state(issues).issues[1]).toBeUndefined();
  });

  it("stops only runs that are still running", async () => {
    await implemented("Ended");
    const { runId } = session(1);

    await dispatch(StopRuns, { runIds: [runId!] });

    expect(session(1).exit).toMatchObject({ finished: true });
  });
});

describe("the repository", () => {
  it("names its path, main branch and workflows", async () => {
    const repository = await dispatch(ReadRepository, {});
    expect(basename(repository.path)).toBe("app");
    expect(repository.mainBranch).toBe("main");
    expect(repository.workflows.map(({ name }) => name)).toContain("Implement");
  });

  it("lists the worktrees that are still on disk", async () => {
    await implemented("Here");
    await implemented("Gone");
    const here = issue(1).worktree!;
    const gone = issue(2).worktree!;
    rmSync(gone, { recursive: true, force: true });

    const repository = await dispatch(ReadRepository, {});

    expect(repository.worktrees).toContain(here);
    expect(repository.worktrees).not.toContain(gone);
    await expectRejected(PreviewIssue, { issueNum: 2 }, /is gone/);
  });

  it("counts the lines an issue changed since its base, uncommitted work included", async () => {
    await implemented("Count me");
    const { worktree = "" } = issue(1);
    await commitIn(worktree, "committed.md", "feat: committed");
    writeFileSync(join(worktree, "README.md"), "# App\n\nMore.\n");
    writeFileSync(join(worktree, "new.md"), "one\ntwo\n");

    expect(await dispatch(ReadDiff, { issueNum: 1 })).toEqual({ added: 6, removed: 1 });
  });
});

const turnOf = (issueNum: number, runId: string) =>
  issue(issueNum).turns.find((turn) => turn.runId === runId);

describe("a run's changes", () => {
  it("lists the files the run changed and created, not what was changed before it started", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CreateIssue, {});
    await dispatch(SetupWorktree, { issueNum: 1, title: "Changes" });
    const first = await claudeRun(1, "agent");
    const worktree = issue(1).worktree!;
    await endTurn(first);
    await settled(1);
    writeFileSync(join(worktree, "README.md"), "# app\n\nDirty.\n");
    writeFileSync(join(worktree, "dirty.md"), "dirty\n");

    await dispatch(RunIssueSession, { ...resumed(1), prompt: "Go on" });
    await vi.waitFor(() => expect(ran).toHaveLength(2));
    const second = ran[1]!.runId!;
    await vi.waitFor(() => expect(session(1).runId).toBe(second));
    writeFileSync(join(worktree, "README.md"), "# app\n\nChanged.\n");
    writeFileSync(join(worktree, "created.md"), "one\ntwo\n");
    await endTurn(second);
    await settled(1);

    const changes = turnOf(1, second)?.changes ?? "";
    expect(changes).toContain("README.md");
    expect(changes).toContain("created.md");
    expect(changes).not.toContain("dirty.md");
    expect(changes).toMatch(/2 files changed, 3 insertions\(\+\), 1 deletion\(-\)$/);
    expect(await git(worktree, ["diff", "--cached", "--name-only"])).toBe("");
    expect(await git(worktree, ["ls-files", "--others", "--exclude-standard"])).toContain(
      "created.md",
    );
  });

  it("adds what Claude changes after a later prompt to the run's changes", async () => {
    const { issueNum, worktree, sessionId } = await implementing("Later");
    writeFileSync(join(worktree, "first.md"), "first\n");
    await endTurn(sessionId);
    await settled(issueNum);
    expect(turnOf(issueNum, sessionId)?.changes).toMatch(/1 file changed/);

    writeFileSync(join(worktree, "second.md"), "second\n");
    await endTurn(sessionId);
    await app().settled();

    const changes = turnOf(issueNum, sessionId)?.changes ?? "";
    expect(changes).toContain("first.md");
    expect(changes).toContain("second.md");
    expect(changes).toMatch(/2 files changed/);
  });

  it("ends a run that changed nothing with no changes, and finishes its stage", async () => {
    const { issueNum, sessionId } = await implementing("Nothing");
    await endTurn(sessionId);
    await settled(issueNum);

    expectEvent(TurnChangesRecorded, { runId: sessionId, changes: "" });
    expect(turnOf(issueNum, sessionId)?.changes).toBe("");
    expect(session(issueNum).status).toBe("done");
  });
});
