import {
  CircleAlertIcon,
  CircleCheckBigIcon,
  ScrollTextIcon,
  SquareChevronRightIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { ReopenRun } from "../core/system/commands/stelis-commands.js";
import { reason } from "../shared/reason.js";
import { StelisClient } from "./client.js";
import type { ChatLabels } from "./chat.js";
import { ChatCloseButton } from "./chat-header-buttons.js";
import {
  activityRunId,
  activitySource,
  activityTitle,
  createMonitoring,
  feedTime,
  mergeFeed,
  type ActivityFilter,
  type ActivityItem,
  type ActivityKind,
  type FeedItem,
  type FeedKind,
  type LogItem,
  type MonitoringSnapshot,
} from "./chat-monitoring-data.js";
import { useRunLogs } from "./chat-monitoring-logs.js";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { TerminalIcon, useRuns } from "./chat-session.js";
import { ChatTerminalModal } from "./chat-terminal-modal.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import { Button } from "./ui/button.js";
import { Checkbox } from "./ui/checkbox.js";
import { Label } from "./ui/label.js";

export const monitoringLabels = {
  monitoring: "History",
  filterActivity: "Filter",
  activityEvents: "Events",
  activityCommands: "Commands",
  activityRuns: "Runs",
  activityLogs: "Logs",
  logsFailed: "Could not load logs: {reason}",
  noActivity: "Nothing has happened yet.",
  noMatchingActivity: "Nothing matches these filters.",
  showEarlier: "Show earlier activity",
  newActivity: "{count} new",
  jumpToLatest: "Jump to latest",
  today: "Today",
  yesterday: "Yesterday",
  justNow: "a few seconds ago",
  runFailed: "failed",
  showDetails: "Show details",
  hideDetails: "Hide details",
  startedAt: "Started",
  finishedAt: "Finished",
  lastOutputAt: "Last output",
  recordedAt: "Recorded",
  activitySource: "Source",
  activityRun: "Run",
  activityStory: "Story",
  activityTags: "Tags",
  activityOutcome: "Outcome",
  activityOutput: "Output",
  activityPayload: "Payload",
  eventsInRun: "Events in this run",
  sourceProcessManager: "Process manager",
  sourceBot: "Bot",
  sourceHandler: "Handler",
  sourceUi: "UI",
};

export type MonitoringLabels = {
  [Key in keyof typeof monitoringLabels]: string;
};

const ROWS_PER_PAGE = 200;

interface Feed {
  snapshot: MonitoringSnapshot;
  catchingUp: boolean;
}

const empty: Feed = {
  snapshot: createMonitoring().snapshot(),
  catchingUp: true,
};

export function useMonitoring(): Feed {
  const { url } = useStelisClient();
  const [feed, setFeed] = useState(empty);
  useEffect(() => {
    const client = new StelisClient({ url, kinds: ["event", "command"] });
    const fold = createMonitoring();
    let folded = 0;
    let last: Feed | undefined;
    const unsubscribe = client.subscribe(({ events, catchingUp }) => {
      const from = folded;
      for (; folded < events.length; folded++) {
        fold.fold(events[folded]!);
      }
      if (
        last !== undefined &&
        folded === from &&
        last.catchingUp === catchingUp
      ) {
        return;
      }
      last = {
        snapshot:
          last !== undefined && folded === from
            ? last.snapshot
            : fold.snapshot(),
        catchingUp,
      };
      setFeed(last);
    });
    return () => {
      unsubscribe();
      client.close();
    };
  }, [url]);
  return feed;
}

export function ChatMonitoring({
  labels,
  onClose,
}: {
  labels: ChatLabels;
  onClose(): void;
}) {
  const {
    snapshot: { items, counts, running },
    catchingUp,
  } = useMonitoring();
  const [filter, setFilter] = useState<ActivityFilter>({
    event: true,
    command: true,
    run: true,
    log: false,
  });
  const logs = useRunLogs(filter.log);
  const filters: [FeedKind, string, number | undefined][] = [
    ["event", labels.activityEvents, counts.event],
    ["command", labels.activityCommands, counts.command],
    ["run", labels.activityRuns, counts.run],
    ["log", labels.activityLogs, filter.log ? logs.items.length : undefined],
  ];
  const filtered = mergeFeed(
    items.filter((item) => filter[item.kind]),
    logs.items,
  );
  const runs = new Map(
    items.flatMap((item) =>
      item.run ? [[item.run.runId, item] as const] : [],
    ),
  );
  return (
    <div className="stelis-chat-screen stelis-chat-monitoring">
      <aside className="stelis-chat-sidebar" aria-label={labels.filterActivity}>
        <ChatResizeHandle label={labels.resizeBots} />
        <header className="stelis-chat-header stelis-chat-list-header">
          <strong>{labels.filterActivity}</strong>
        </header>
        <div
          className="stelis-chat-bots"
          role="group"
          aria-label={labels.filterActivity}
        >
          {filters.map(([key, label, count]) => (
            <Label
              key={key}
              className={`stelis-chat-bot-row stelis-chat-settings-section stelis-chat-monitoring-filter ${key}`}
            >
              <Checkbox
                checked={filter[key]}
                onCheckedChange={(checked) =>
                  setFilter((current) => ({
                    ...current,
                    [key]: checked === true,
                  }))
                }
              />
              <span className="stelis-chat-monitoring-filter-label">
                {label}
              </span>
              {count !== undefined ? (
                <span className="stelis-chat-monitoring-count">{count}</span>
              ) : null}
            </Label>
          ))}
        </div>
      </aside>
      <div className="stelis-chat-workspace">
        <header className="stelis-chat-header stelis-chat-toolbar">
          <div className="stelis-chat-title">
            <strong>{labels.monitoring}</strong>
            <small role="status">
              <span
                className={`stelis-chat-dot${running > 0 ? " thinking" : ""}`}
                aria-hidden="true"
              />
              {catchingUp
                ? labels.loading
                : running > 0
                  ? `${running} ${labels.running}`
                  : labels.idle}
            </small>
          </div>
          <ChatCloseButton label={labels.close} onClick={onClose} />
        </header>
        <ActivityFeed
          items={filtered}
          unfiltered={items.length + logs.items.length}
          catchingUp={catchingUp}
          runs={runs}
          logs={logs}
          labels={labels}
        />
      </div>
    </div>
  );
}

function ActivityFeed({
  items,
  unfiltered,
  catchingUp,
  runs,
  logs,
  labels,
}: {
  items: readonly FeedItem[];
  unfiltered: number;
  catchingUp: boolean;
  runs: ReadonlyMap<string, ActivityItem>;
  logs: ReturnType<typeof useRunLogs>;
  labels: ChatLabels;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [newest, setNewest] = useState<number>();
  const [limit, setLimit] = useState(ROWS_PER_PAGE);
  const [expanded, setExpanded] = useState<string>();
  const now = useNow();
  const end = newest === undefined ? items.length : countUntil(items, newest);
  const start = Math.max(0, end - limit);
  const shown = items.slice(start, end).reverse();
  const pending = items.length - end;

  const toggle = (id: string) =>
    setExpanded((current) => (current === id ? undefined : id));

  const latest = () => {
    const node = scroller.current;
    if (node) {
      node.scrollTop = 0;
    }
    setNewest(undefined);
    setLimit(ROWS_PER_PAGE);
  };

  const today = new Date(now);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const named: Record<string, string> = {
    [today.toDateString()]: labels.today,
    [yesterday.toDateString()]: labels.yesterday,
  };
  const rows: ReactNode[] = [];
  let day: string | undefined;
  for (const item of shown) {
    const at = feedTime(item);
    const itemDay = at.toDateString();
    if (itemDay !== day) {
      day = itemDay;
      rows.push(
        <li key={`day-${itemDay}`} className="stelis-chat-activity-day">
          {named[itemDay] ?? dateFormat.format(at)}
        </li>,
      );
    }
    rows.push(
      item.kind === "log" ? (
        <LogRow
          key={item.id}
          item={item}
          run={runs.get(item.runId)}
          now={now}
          open={expanded === item.id}
          onToggle={toggle}
          labels={labels}
        />
      ) : (
        <ActivityRow
          key={item.id}
          item={item}
          now={now}
          open={expanded === item.id}
          onToggle={toggle}
          labels={labels}
        />
      ),
    );
  }

  return (
    <div
      ref={scroller}
      className="stelis-chat-activity"
      onScroll={(event) => {
        if (event.currentTarget.scrollTop < 16) {
          setNewest(undefined);
        } else if (newest === undefined && shown.length > 0) {
          setNewest(feedTime(shown[0]!).getTime());
        }
      }}
    >
      {pending > 0 ? (
        <div className="stelis-chat-activity-latest-bar">
          <Button
            type="button"
            className="stelis-chat-activity-latest"
            onClick={latest}
          >
            {labels.newActivity.replace("{count}", String(pending))} ·{" "}
            {labels.jumpToLatest}
          </Button>
        </div>
      ) : null}
      {logs.error !== undefined ? (
        <p className="stelis-chat-config-error" role="alert">
          {labels.logsFailed.replace("{reason}", logs.error)}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="stelis-chat-empty" role="status">
          {catchingUp
            ? labels.loading
            : unfiltered === 0
              ? labels.noActivity
              : labels.noMatchingActivity}
        </p>
      ) : null}
      <ol className="stelis-chat-activity-list" aria-label={labels.monitoring}>
        {rows}
      </ol>
      {start > 0 || logs.hasMore ? (
        <Button
          variant="ghost"
          type="button"
          className="stelis-chat-activity-earlier"
          onClick={() => {
            setLimit((current) => current + ROWS_PER_PAGE);
            logs.loadOlder();
          }}
        >
          {labels.showEarlier}
        </Button>
      ) : null}
    </div>
  );
}

function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const glyphs: Record<ActivityKind, ComponentType<{ strokeWidth?: number }>> = {
  run: TerminalIcon,
  command: SquareChevronRightIcon,
  event: CircleCheckBigIcon,
};

function ActivityRow({
  item,
  now,
  open,
  onToggle,
  labels,
}: {
  item: ActivityItem;
  now: number;
  open: boolean;
  onToggle(id: string): void;
  labels: ChatLabels;
}) {
  const Glyph = item.failure ? CircleAlertIcon : glyphs[item.kind];
  const at = item.entry.timestamp;
  const title = activityTitle(item);
  const detail = subtitle(item, labels);
  const status = statusLabel(item, labels);
  const detailsId = `stelis-activity-${item.id}`;
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (open) {
      row.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [open]);
  return (
    <li
      ref={row}
      className={`stelis-chat-activity-item ${item.kind} ${item.status}${item.failure ? " flagged" : ""}`}
    >
      <span className="stelis-chat-activity-glyph" aria-hidden="true">
        <Glyph strokeWidth={1.7} />
      </span>
      <div className="stelis-chat-activity-card">
        <button
          type="button"
          className="stelis-chat-activity-summary"
          aria-expanded={open}
          aria-controls={open ? detailsId : undefined}
          title={open ? labels.hideDetails : labels.showDetails}
          onClick={() => onToggle(item.id)}
        >
          <span className="stelis-chat-activity-title">
            <strong>{title}</strong>
            {detail !== undefined ? <small>{detail}</small> : null}
          </span>
          <span className="stelis-chat-activity-meta">
            {status !== undefined ? (
              <span className="stelis-chat-activity-status">{status}</span>
            ) : null}
            <time dateTime={at.toISOString()} title={dateTimeFormat.format(at)}>
              {timeAgo(at, now, labels)}
            </time>
          </span>
          {item.session?.command !== undefined ? (
            <code>{item.session.command}</code>
          ) : null}
        </button>
        {open ? (
          <ActivityDetails id={detailsId} item={item} labels={labels} />
        ) : null}
      </div>
    </li>
  );
}

function LogRow({
  item,
  run,
  now,
  open,
  onToggle,
  labels,
}: {
  item: LogItem;
  run: ActivityItem | undefined;
  now: number;
  open: boolean;
  onToggle(id: string): void;
  labels: ChatLabels;
}) {
  const detailsId = `stelis-activity-${item.id}`;
  const runName =
    run === undefined ? item.text.split("\n", 1)[0] : activityTitle(run);
  const output = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (output.current) {
      output.current.scrollTop = output.current.scrollHeight;
    }
  }, [open, item.text]);
  return (
    <li className="stelis-chat-activity-item log">
      <span className="stelis-chat-activity-glyph" aria-hidden="true">
        <ScrollTextIcon strokeWidth={1.7} />
      </span>
      <div className="stelis-chat-activity-card">
        <button
          type="button"
          className="stelis-chat-activity-summary"
          aria-expanded={open}
          aria-controls={open ? detailsId : undefined}
          title={open ? labels.hideDetails : labels.showDetails}
          onClick={() => onToggle(item.id)}
        >
          <span className="stelis-chat-activity-title">
            <strong>{item.text.slice(item.text.lastIndexOf("\n") + 1)}</strong>
            <small>{runName}</small>
          </span>
          <span className="stelis-chat-activity-meta">
            <time
              dateTime={item.at.toISOString()}
              title={dateTimeFormat.format(item.at)}
            >
              {timeAgo(item.at, now, labels)}
            </time>
          </span>
        </button>
        {open ? (
          <div id={detailsId} className="stelis-chat-activity-details">
            <dl className="stelis-chat-activity-facts">
              <dt>{labels.startedAt}</dt>
              <dd>
                <time dateTime={item.at.toISOString()}>
                  {dateTimeFormat.format(item.at)}
                </time>
              </dd>
              <dt>{labels.lastOutputAt}</dt>
              <dd>
                <time dateTime={item.lastAt.toISOString()}>
                  {dateTimeFormat.format(item.lastAt)}
                </time>
              </dd>
              <dt>{labels.activityRun}</dt>
              <dd>
                <code>{item.runId}</code>
              </dd>
            </dl>
            <Section title={labels.activityOutput}>
              <pre ref={output} className="stelis-chat-activity-json">
                {item.text}
              </pre>
            </Section>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function ActivityDetails({
  id,
  item,
  labels,
}: {
  id: string;
  item: ActivityItem;
  labels: ChatLabels;
}) {
  const client = useStelisClient();
  const runs = useRuns(item.kind === "run");
  const [watching, setWatching] = useState(false);
  const [error, setError] = useState<string>();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const runId = activityRunId(item);
  const live = runId !== undefined && runs.get(runId)?.status === "running";
  const reopenable =
    !live &&
    item.status !== "running" &&
    (item.session?.reopenable === true ||
      runs.get(runId ?? "")?.reopenable === true);
  const reopen = async () => {
    try {
      await sendForResult(client, ReopenRun.create({ runId: runId! }));
      setError(undefined);
      setWatching(true);
    } catch (failure) {
      setError(reason(failure));
    }
  };
  return (
    <div id={id} className="stelis-chat-activity-details">
      {item.kind === "run" && (live || reopenable) ? (
        <div className="stelis-chat-activity-actions">
          <Button
            ref={setTrigger}
            variant="ghost"
            type="button"
            aria-haspopup="dialog"
            onClick={() => (live ? setWatching(true) : void reopen())}
          >
            <TerminalIcon />
            {live ? labels.watchSession : labels.reopenTerminal}
          </Button>
          {error !== undefined ? (
            <p className="stelis-chat-config-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      <ActivityFacts item={item} runId={runId} labels={labels} />
      {item.run !== undefined ? (
        <RunDetails item={item} run={item.run} labels={labels} />
      ) : (
        <Section title={labels.activityPayload}>
          <Json value={item.entry.payload} />
        </Section>
      )}
      {watching && item.session !== undefined ? (
        <ChatTerminalModal
          session={item.session}
          running={live}
          waiting={false}
          labels={labels}
          returnFocus={trigger}
          onClose={() => setWatching(false)}
        />
      ) : null}
    </div>
  );
}

function ActivityFacts({
  item,
  runId,
  labels,
}: {
  item: ActivityItem;
  runId: string | undefined;
  labels: ChatLabels;
}) {
  const at = item.entry.timestamp;
  const source = activitySource(item.entry.origin);
  return (
    <dl className="stelis-chat-activity-facts">
      <dt>{item.kind === "run" ? labels.startedAt : labels.recordedAt}</dt>
      <dd>
        <time dateTime={at.toISOString()}>{dateTimeFormat.format(at)}</time>
      </dd>
      {item.finishedAt !== undefined ? (
        <>
          <dt>{labels.finishedAt}</dt>
          <dd>
            <time dateTime={item.finishedAt.toISOString()}>
              {dateTimeFormat.format(item.finishedAt)}
            </time>
          </dd>
        </>
      ) : null}
      {source !== undefined ? (
        <>
          <dt>{labels.activitySource}</dt>
          <dd>{sourceLabel(source, labels)}</dd>
        </>
      ) : null}
      {runId !== undefined ? (
        <>
          <dt>{labels.activityRun}</dt>
          <dd>
            <code>{runId}</code>
          </dd>
        </>
      ) : null}
      <dt>{labels.activityStory}</dt>
      <dd>
        <code>{item.entry.correlationId}</code>
      </dd>
    </dl>
  );
}

function RunDetails({
  item,
  run,
  labels,
}: {
  item: ActivityItem;
  run: NonNullable<ActivityItem["run"]>;
  labels: ChatLabels;
}) {
  return (
    <>
      {item.session?.command !== undefined ? (
        <pre className="stelis-chat-activity-json">
          {item.session.cwd !== undefined ? `${item.session.cwd}\n` : ""}${" "}
          {item.session.command}
        </pre>
      ) : null}
      <Section title={labels.activityTags}>
        <Json value={run.tags} />
      </Section>
      {run.data !== undefined ? (
        <Section title={labels.activityOutcome}>
          <Json value={run.data} />
        </Section>
      ) : null}
      <Section title={labels.eventsInRun}>
        <ul className="stelis-chat-activity-events">
          {item.events?.slice(0, item.eventCount).map((event) => (
            <li key={event.id}>
              <span>{event.type}</span>
              <time dateTime={event.timestamp.toISOString()}>
                {timeFormat.format(event.timestamp)}
              </time>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function countUntil(items: readonly FeedItem[], time: number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (feedTime(items[middle]!).getTime() <= time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="stelis-chat-activity-section">
      <h4>{title}</h4>
      {children}
    </section>
  );
}

function Json({ value }: { value: unknown }) {
  return (
    <pre className="stelis-chat-activity-json">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function statusLabel(
  item: ActivityItem,
  labels: ChatLabels,
): string | undefined {
  switch (item.status) {
    case "running":
      return labels.running;
    case "failed":
      return labels.runFailed;
    case "succeeded":
    case "recorded":
    case "sent":
      return undefined;
  }
}

function subtitle(item: ActivityItem, labels: ChatLabels): string | undefined {
  if (item.kind === "run") {
    const session = item.session;
    if (session?.bot !== undefined) {
      return labels.botSession;
    }
    if (session?.handler !== undefined) {
      return session.step === undefined
        ? labels.sourceHandler
        : `${labels.step} ${session.step}`;
    }
  }
  const source = activitySource(item.entry.origin);
  return source === undefined ? undefined : sourceLabel(source, labels);
}

const relativeUnits: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["minute", 60, 45],
  ["hour", 60 * 60, 22],
  ["day", 24 * 60 * 60, 26],
  ["month", 30 * 24 * 60 * 60, 11],
  ["year", 365 * 24 * 60 * 60, Infinity],
];

function timeAgo(at: Date, now: number, labels: ChatLabels): string {
  const seconds = (now - at.getTime()) / 1000;
  if (seconds < 45) {
    return labels.justNow;
  }
  const [unit, size] = relativeUnits.find(
    ([, size, below]) => Math.round(seconds / size) < below,
  )!;
  return relativeFormat.format(-Math.max(1, Math.round(seconds / size)), unit);
}

function sourceLabel(
  source: { kind: string; name?: string },
  labels: ChatLabels,
): string {
  const kinds: Record<string, string> = {
    "process-manager": labels.sourceProcessManager,
    bot: labels.sourceBot,
    handler: labels.sourceHandler,
    ui: labels.sourceUi,
  };
  const kind = kinds[source.kind] ?? source.kind;
  return source.name === undefined ? kind : `${kind} ${source.name}`;
}

const relativeFormat = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
});
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});
