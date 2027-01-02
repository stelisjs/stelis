import {
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
  CircleStopIcon,
  CircleXIcon,
  ContrastIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import { Icon } from "@iconify/react";
import type { ReactNode } from "react";
import type { ChatChannel } from "../core/bots/projections/chat-projection.js";
import { StopWorkflow } from "../core/system/commands/stelis-commands.js";
import type { PlannedPart } from "../core/system/events/stelis-events.js";
import type {
  WorkflowRun,
  WorkflowRuns,
  WorkflowStep,
} from "../core/workflows/projections/workflows.js";
import { profileOf, useBotProfiles, type ChatBotProfile } from "./chat-bots.js";
import { ChatBackButton } from "./chat-header-buttons.js";
import { BotFace } from "./chat-notes.js";
import type { ThreadLabels } from "./chat-thread-labels.js";
import { ago, firstLine, MINUTE, useNow } from "./chat-thread-text.js";
import { useWorkflows } from "./chat-workflows.js";
import { useChats } from "./chats.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import { Button } from "./ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";

type State =
  | "pending"
  | "running"
  | "waiting"
  | "done"
  | "skipped"
  | "stopped"
  | "failed";

interface Work {
  id: string;
  name: string;
  state: State;
  bot?: string;
  uses?: string;
  harness?: string;
  step?: WorkflowStep;
}

interface RunStep {
  name: string;
  state: State;
  works: Work[];
  listed: boolean;
  requires: readonly string[];
  done: number;
}

const ICONS: Record<State, LucideIcon> = {
  pending: CircleDashedIcon,
  running: LoaderCircleIcon,
  waiting: ContrastIcon,
  done: CircleCheckIcon,
  skipped: CircleSlashIcon,
  stopped: CircleStopIcon,
  failed: CircleXIcon,
};

const stateLabel = (labels: ThreadLabels, state: State) =>
  ({
    pending: labels.stepPending,
    running: labels.threadWorking,
    waiting: labels.runWaiting,
    done: labels.runDone,
    skipped: labels.stepSkipped,
    stopped: labels.runStopped,
    failed: labels.runFailed,
  })[state];

const textOf = (part: PlannedPart, field: string): string | undefined => {
  const value = part.info?.[field];
  return typeof value === "string" ? value : undefined;
};

function workState(run: WorkflowRun, step: WorkflowStep | undefined): State {
  if (step === undefined) {
    return "pending";
  }
  if (step.stopped) {
    return "stopped";
  }
  if (step.skipped) {
    return "skipped";
  }
  if (step.status === "succeeded") {
    return run.done.includes(step.part) ? "done" : "running";
  }
  if (step.status === "failed") {
    return "failed";
  }
  return step.waiting ? "waiting" : "running";
}

const isOver = ({ state }: Work) => state === "done" || state === "skipped";

function stepState(works: readonly Work[]): State {
  const has = (state: State) => works.some((work) => work.state === state);
  if (works.every(isOver)) {
    return works.every(({ state }) => state === "skipped") ? "skipped" : "done";
  }
  return (
    (["failed", "stopped", "running", "waiting"] as const).find(has) ??
    (works.some(isOver) ? "running" : "pending")
  );
}

export function stepsOf(run: WorkflowRun): RunStep[] {
  const steps = new Map<string, PlannedPart[]>();
  for (const part of run.parts) {
    const key = textOf(part, "step") ?? part.id;
    steps.set(key, [...(steps.get(key) ?? []), part]);
  }
  return [...steps].map(([key, parts]) => {
    const works = parts.map((part): Work => {
      const step = run.steps.findLast((each) => each.part === part.id);
      const bot = textOf(part, "bot") ?? step?.bot;
      const uses = textOf(part, "uses");
      const harness = textOf(part, "harness");
      return {
        id: part.id,
        name: textOf(part, "name") ?? part.id,
        state: workState(run, step),
        ...(bot === undefined ? {} : { bot }),
        ...(uses === undefined ? {} : { uses }),
        ...(harness === undefined ? {} : { harness }),
        ...(step === undefined ? {} : { step }),
      };
    });
    const [only] = works;
    const listed = works.length > 1 || only?.name !== key;
    return {
      name: textOf(parts[0]!, "step") ?? only!.name,
      state: stepState(works),
      works,
      listed: listed && textOf(parts[0]!, "step") !== undefined,
      requires: parts[0]!.requires,
      done: works.filter(isOver).length,
    };
  });
}

export function runState(run: WorkflowRun): State {
  if (run.stopped) {
    return "stopped";
  }
  if (run.status !== "running") {
    return run.status === "succeeded" ? "done" : "failed";
  }
  const working = run.steps.filter(({ status }) => status === "running");
  return working.length > 0 && working.every(({ waiting }) => waiting)
    ? "waiting"
    : "running";
}

const counted = (labels: ThreadLabels, done: number, total: number) =>
  labels.partsDone
    .replace("{done}", String(done))
    .replace("{total}", String(total));

const currentStep = (steps: readonly RunStep[]): number => {
  const at = steps.findIndex(
    ({ state }) => state !== "done" && state !== "skipped",
  );
  return at === -1 ? steps.length - 1 : at;
};

const stepCount = (labels: ThreadLabels, steps: readonly RunStep[]) =>
  steps.length === 1
    ? labels.oneStep
    : labels.stepCount.replace("{count}", String(steps.length));

const stepAt = (labels: ThreadLabels, steps: readonly RunStep[]) =>
  labels.stepAt
    .replace("{at}", String(currentStep(steps) + 1))
    .replace("{total}", String(steps.length));

export function duration(from: string, to: string): string {
  const minutes = Math.max(
    1,
    Math.round((Date.parse(to) - Date.parse(from)) / MINUTE),
  );
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function whereItStands(
  run: WorkflowRun,
  steps: readonly RunStep[],
  labels: ThreadLabels,
): string {
  if (run.status === "succeeded" && run.endedAt !== undefined) {
    return `${stepCount(labels, steps)} · ${duration(run.startedAt, run.endedAt)}`;
  }
  const { name, listed, done, works } = steps[currentStep(steps)]!;
  return listed ? `${name}: ${counted(labels, done, works.length)}` : name;
}

const PROGRESS: Partial<Record<State, string>> = {
  done: "done",
  skipped: "done",
  running: "running",
  waiting: "waiting",
  failed: "failed",
};

function RunProgress({ steps }: { steps: readonly RunStep[] }) {
  return (
    <span className="stelis-chat-run-progress" aria-hidden="true">
      {steps.map(({ name, state }, at) => (
        <span key={`${at} ${name}`} data-state={PROGRESS[state]} />
      ))}
    </span>
  );
}

function StateMark({ state, label }: { state: State; label: string }) {
  const Mark = ICONS[state];
  return (
    <span
      className="stelis-chat-run-mark"
      data-state={state}
      role="img"
      aria-label={label}
      title={label}
    >
      <Mark
        aria-hidden="true"
        className={
          state === "running"
            ? "st:animate-spin st:motion-reduce:animate-none"
            : undefined
        }
      />
    </span>
  );
}

export function RunNote({
  workflowRunId,
  name,
  labels,
  onOpen,
}: {
  workflowRunId: string;
  name: string;
  labels: ThreadLabels;
  onOpen?(workflowRunId: string): void;
}) {
  const { runs } = useWorkflows(true);
  const run = runs[workflowRunId];
  const steps = run === undefined ? [] : stepsOf(run);
  const state = run === undefined ? undefined : runState(run);
  const title = run?.title ?? name;
  return (
    <div className="stelis-chat-note st:flex">
      <button
        type="button"
        className="stelis-chat-thread-note stelis-chat-run-note"
        aria-label={`${labels.openRun}: ${title}`}
        disabled={onOpen === undefined}
        onClick={() => onOpen?.(workflowRunId)}
      >
        <span className="stelis-chat-run-line">
          <WorkflowIcon
            aria-hidden="true"
            className="st:size-4 st:flex-none st:text-foreground"
          />
          <span className="st:min-w-0 st:flex-1 st:truncate st:text-left st:text-foreground">
            {title}
          </span>
          {state === undefined ? null : (
            <span className="stelis-chat-thread-state">
              {state === "running"
                ? stepAt(labels, steps)
                : stateLabel(labels, state)}
            </span>
          )}
          {onOpen === undefined ? null : (
            <ChevronRightIcon
              aria-hidden="true"
              className="st:size-4 st:flex-none"
            />
          )}
        </span>
        {run === undefined ? null : (
          <>
            <RunProgress steps={steps} />
            <span className="stelis-chat-run-stands">
              {whereItStands(run, steps, labels)}
            </span>
          </>
        )}
      </button>
    </div>
  );
}

export function runsFrom(
  runs: WorkflowRuns,
  channels: readonly ChatChannel[],
  from: string | undefined,
): WorkflowRun[] {
  const ids = new Set(
    channels.flatMap(({ thread }) =>
      thread?.step !== undefined && thread.from === from
        ? [thread.step.workflowRunId]
        : [],
    ),
  );
  return Object.values(runs)
    .filter(({ workflowRunId }) => ids.has(workflowRunId))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

const botsOf = (steps: readonly RunStep[]): string[] => [
  ...new Set(
    steps.flatMap(({ works }) =>
      works.flatMap(({ bot }) => (bot === undefined ? [] : [bot])),
    ),
  ),
];

export function RunRow({
  run,
  profiles,
  labels,
  now,
  onOpen,
}: {
  run: WorkflowRun;
  profiles: ReadonlyMap<string, ChatBotProfile>;
  labels: ThreadLabels;
  now: number;
  onOpen(): void;
}) {
  const steps = stepsOf(run);
  const state = runState(run);
  const at = run.endedAt ?? run.startedAt;
  const stands = whereItStands(run, steps, labels);
  return (
    <Button
      variant="ghost"
      className="stelis-chat-bot-row stelis-chat-thread-row"
      title={run.title}
      onClick={onOpen}
    >
      <StateMark state={state} label={stateLabel(labels, state)} />
      <span className="stelis-chat-bot-summary">
        <strong>{run.title}</strong>
        <span className="stelis-chat-preview">
          {state === "running"
            ? `${stepAt(labels, steps)} · ${stands}`
            : stands}
        </span>
        <RunProgress steps={steps} />
      </span>
      <span className="stelis-chat-thread-aside">
        <span className="stelis-chat-thread-faces" aria-hidden="true">
          {botsOf(steps)
            .slice(0, 3)
            .map((bot) => (
              <BotFace
                key={bot}
                bot={bot}
                avatar={profileOf(profiles, bot).avatar}
                className="st:size-5"
              />
            ))}
        </span>
        <time dateTime={at}>{ago(at, now)}</time>
      </span>
    </Button>
  );
}

const CLAUDE_CODE = {
  body: '<path d="M7 1.200v11.600M1.200 7h11.600M2.900 2.900l8.200 8.200M11.100 2.900l-8.200 8.200" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  width: 14,
  height: 14,
};

function Uses({ harness, uses }: Pick<Work, "harness" | "uses">) {
  if (uses === undefined) {
    return null;
  }
  return (
    <span
      className="stelis-chat-run-uses"
      title={harness === undefined ? undefined : `${harness}, ${uses}`}
    >
      {harness === "Claude Code" ? (
        <Icon icon={CLAUDE_CODE} aria-label={harness} role="img" />
      ) : null}
      {uses}
    </span>
  );
}

function BotName({
  bot,
  profiles,
}: {
  bot: string | undefined;
  profiles: ReadonlyMap<string, ChatBotProfile>;
}) {
  if (bot === undefined) {
    return null;
  }
  const { title, avatar } = profileOf(profiles, bot);
  return (
    <span className="stelis-chat-run-bot">
      <BotFace bot={bot} avatar={avatar} className="st:size-5" />
      {title}
    </span>
  );
}

function saidOf(
  { state, step }: Work,
  summary: string | undefined,
  labels: ThreadLabels,
): string {
  if (state === "waiting") {
    return firstLine(step?.trouble ?? step?.question ?? labels.runWaiting);
  }
  if (state === "done") {
    return summary ?? firstLine(step?.message ?? labels.runDone);
  }
  if (state === "failed") {
    return firstLine(step?.output ?? labels.runFailed);
  }
  return state === "running"
    ? (summary ?? labels.threadWorking)
    : stateLabel(labels, state);
}

function WorkCard({
  className,
  onOpen,
  children,
}: {
  className: string;
  onOpen?(): void;
  children: ReactNode;
}) {
  return onOpen === undefined ? (
    <div className={className}>{children}</div>
  ) : (
    <button type="button" className={className} onClick={onOpen}>
      {children}
      <ChevronRightIcon
        aria-hidden="true"
        className="st:size-4 st:flex-none st:text-muted-foreground"
      />
    </button>
  );
}

function waitsFor(
  step: RunStep,
  steps: readonly RunStep[],
  labels: ThreadLabels,
): string {
  const names = steps.flatMap(({ name, works }) =>
    works.some(({ id }) => step.requires.includes(id)) ? [name] : [],
  );
  return labels.stepStartsAfter.replace("{steps}", () => names.join(", "));
}

function RunStepCard({
  step,
  at,
  steps,
  profiles,
  labels,
  onOpen,
}: {
  step: RunStep;
  at: number;
  steps: readonly RunStep[];
  profiles: ReadonlyMap<string, ChatBotProfile>;
  labels: ThreadLabels;
  onOpen(channelId: string): void;
}) {
  const summaries = useChats((chats) => chats.channels);
  const summaryOf = ({ step: work }: Work) =>
    summaries.find(({ channelId }) => channelId === work?.stepId)?.thread
      ?.summary;
  const opens = ({ step: work }: Work) =>
    work === undefined ? undefined : () => onOpen(work.stepId);
  const { state, listed, works, done } = step;
  const [first] = works;
  const title = `${at + 1}. ${step.name}`;
  const mark = <StateMark state={state} label={stateLabel(labels, state)} />;
  const pending =
    state === "pending" ? waitsFor(step, steps, labels) : undefined;
  if (!listed) {
    return (
      <li className="stelis-chat-run-step" data-state={state}>
        <WorkCard className="stelis-chat-run-head" onOpen={opens(first!)}>
          {mark}
          <span className="stelis-chat-run-names">
            <strong>{title}</strong>
            <span className="stelis-chat-run-said">
              {pending ?? saidOf(first!, summaryOf(first!), labels)}
            </span>
            <Uses {...first!} />
          </span>
          <BotName bot={first!.bot} profiles={profiles} />
        </WorkCard>
      </li>
    );
  }
  return (
    <li className="stelis-chat-run-step" data-state={state}>
      <div className="stelis-chat-run-head">
        {mark}
        <span className="stelis-chat-run-names">
          <strong>{title}</strong>
          <span className="stelis-chat-run-said">
            {pending ?? counted(labels, done, works.length)}
          </span>
        </span>
        <BotName bot={first!.bot} profiles={profiles} />
      </div>
      <ul className="stelis-chat-run-works">
        {works.map((work) => (
          <li key={work.id}>
            <WorkCard className="stelis-chat-run-work" onOpen={opens(work)}>
              <StateMark
                state={work.state}
                label={stateLabel(labels, work.state)}
              />
              <span className="stelis-chat-run-names">
                <span className="stelis-chat-run-name">{work.name}</span>
                <Uses {...work} />
              </span>
              {work.state === "pending" ? null : (
                <span className="stelis-chat-run-said">
                  {saidOf(work, summaryOf(work), labels)}
                </span>
              )}
            </WorkCard>
          </li>
        ))}
      </ul>
    </li>
  );
}

function RunOptions({
  workflowRunId,
  labels,
}: {
  workflowRunId: string;
  labels: ThreadLabels;
}) {
  const client = useStelisClient();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label={labels.runOptions}
            title={labels.runOptions}
          />
        }
      >
        <EllipsisIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={labels.runOptions}>
        <DropdownMenuItem
          onClick={() =>
            void sendForResult(
              client,
              StopWorkflow.create({ workflowRunId }),
            ).catch(() => {})
          }
        >
          <CircleStopIcon aria-hidden="true" />
          {labels.stopRun}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RunView({
  run,
  labels,
  onOpen,
  onBack,
}: {
  run: WorkflowRun;
  labels: ThreadLabels;
  onOpen(channelId: string): void;
  onBack(): void;
}) {
  const profiles = useBotProfiles();
  const now = useNow();
  const steps = stepsOf(run);
  const state = runState(run);
  const started = ago(run.startedAt, now);
  const about =
    run.endedAt === undefined
      ? `${started === "now" ? labels.runStartedNow : labels.runStarted.replace("{ago}", started)} · ${stepAt(labels, steps)}`
      : `${stateLabel(labels, state)} · ${stepCount(labels, steps)} · ${duration(run.startedAt, run.endedAt)}`;
  return (
    <section className="stelis-chat-run" aria-label={run.title}>
      <header className="stelis-chat-thread-header">
        <ChatBackButton label={labels.allThreads} onClick={onBack} />
        <div className="stelis-chat-thread-heading">
          <strong>{run.title}</strong>
          <span className="stelis-chat-thread-state">{about}</span>
        </div>
        {run.status === "running" ? (
          <RunOptions workflowRunId={run.workflowRunId} labels={labels} />
        ) : null}
      </header>
      <ol className="stelis-chat-run-steps">
        {steps.map((step, at) => (
          <RunStepCard
            key={`${at} ${step.name}`}
            step={step}
            at={at}
            steps={steps}
            profiles={profiles}
            labels={labels}
            onOpen={onOpen}
          />
        ))}
      </ol>
    </section>
  );
}
