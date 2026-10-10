import { CircleAlertIcon, SendHorizontalIcon, ZapIcon } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { requestJson, reason } from "../client/http.js";
import type { ChatLabels } from "./chat.js";
import { ChatCloseButton } from "./chat-header-buttons.js";
import {
  activityRunId,
  activitySource,
  activityTitle,
  createMonitoring,
  matchesFilter,
  type ActivityFilter,
  type ActivityItem,
  type MonitoringSnapshot,
} from "./chat-monitoring-data.js";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { TerminalIcon, useRuns } from "./chat-session.js";
import { ChatTerminalModal } from "./chat-terminal-modal.js";
import { useStelisClient } from "./provider.js";
import { Button } from "./ui/button.js";

export const monitoringLabels = {
  monitoring: "Activity Timeline",
  allActivity: "All activity",
  activityRuns: "Runs",
  activityEvents: "Events",
  activityFailures: "Failures",
  noActivity: "Nothing has happened yet.",
  showEarlier: "Show earlier activity",
  newActivity: "{count} new",
  jumpToLatest: "Jump to latest",
  today: "Today",
  yesterday: "Yesterday",
  succeeded: "succeeded",
  runFailed: "failed",
  recorded: "recorded",
  sent: "sent",
  showDetails: "Show details",
  hideDetails: "Hide details",
  startedAt: "Started",
  finishedAt: "Finished",
  recordedAt: "Recorded",
  activitySource: "Source",
  activityRun: "Run",
  activityStory: "Story",
  activityInput: "Input",
  activityOutcome: "Outcome",
  activityPayload: "Payload",
  eventsInRun: "Events in this run",
  sourceWorkflow: "Workflow",
  sourceBot: "Bot",
  sourceTrigger: "Trigger",
  sourceHandler: "Handler",
  sourceUi: "UI",
};

export type MonitoringLabels = { [Key in keyof typeof monitoringLabels]: string };

// Rows rendered at once; older ones arrive a page at a time on request.
const PAGE = 200;

interface Feed {
  snapshot: MonitoringSnapshot;
  catchingUp: boolean;
}

const empty: Feed = { snapshot: createMonitoring().snapshot(), catchingUp: true };

/** The whole log as a feed. */
export function useMonitoring(): Feed {
  const client = useStelisClient();
  const [feed, setFeed] = useState(empty);
  useEffect(() => {
    const fold = createMonitoring();
    let folded = 0;
    let last: Feed | undefined;
    return client.subscribe(({ events, catchingUp }) => {
      const from = folded;
      for (; folded < events.length; folded++) fold.fold(events[folded]!);
      if (last !== undefined && folded === from && last.catchingUp === catchingUp) return;
      last = {
        snapshot: last !== undefined && folded === from ? last.snapshot : fold.snapshot(),
        catchingUp,
      };
      setFeed(last);
    });
  }, [client]);
  return feed;
}

export function ChatMonitoring({ labels, onClose }: { labels: ChatLabels; onClose(): void }) {
  const {
    snapshot: { items, counts, running },
    catchingUp,
  } = useMonitoring();
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const filters: [ActivityFilter, string][] = [
    ["all", labels.allActivity],
    ["runs", labels.activityRuns],
    ["events", labels.activityEvents],
    ["failures", labels.activityFailures],
  ];
  const filtered = useMemo(
    () => (filter === "all" ? items : items.filter((item) => matchesFilter(item, filter))),
    [items, filter],
  );
  const title = filters.find(([key]) => key === filter)![1];
  return (
    <div className="stelis-chat-screen stelis-chat-monitoring">
      <aside className="stelis-chat-sidebar" aria-label={labels.monitoring}>
        <ChatResizeHandle label={labels.resizeBots} />
        <header className="stelis-chat-header stelis-chat-list-header">
          <strong>{labels.monitoring}</strong>
        </header>
        <nav className="stelis-chat-bots" aria-label={labels.monitoring}>
          {filters.map(([key, label]) => (
            <Button
              key={key}
              variant="ghost"
              type="button"
              className="stelis-chat-bot-row stelis-chat-settings-section stelis-chat-monitoring-filter"
              aria-current={filter === key ? "true" : undefined}
              onClick={() => setFilter(key)}
            >
              {label}
              <span className="stelis-chat-monitoring-count">{counts[key]}</span>
            </Button>
          ))}
        </nav>
      </aside>
      <div className="stelis-chat-workspace">
        <header className="stelis-chat-header stelis-chat-toolbar">
          <div className="stelis-chat-title">
            <strong>{title}</strong>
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
        <ActivityFeed key={filter} items={filtered} catchingUp={catchingUp} labels={labels} />
      </div>
    </div>
  );
}

function ActivityFeed({
  items,
  catchingUp,
  labels,
}: {
  items: readonly ActivityItem[];
  catchingUp: boolean;
  labels: ChatLabels;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // Whether the reader is at the bottom, where new rows should keep them.
  const stuck = useRef(true);
  // Rows there were when the reader was last at the bottom; the rest are new to them.
  const [readUpTo, setReadUpTo] = useState(items.length);
  const pending = items.length - readUpTo;
  // Log position of the first rendered row while reading back; unset follows the newest page.
  const [anchor, setAnchor] = useState<number>();
  const [expanded, setExpanded] = useState<string>();
  const start =
    anchor === undefined ? Math.max(0, items.length - PAGE) : firstAtOrAfter(items, anchor);
  const shown = items.slice(start);

  const toggle = useCallback(
    (id: string) => setExpanded((current) => (current === id ? undefined : id)),
    [],
  );

  useLayoutEffect(() => {
    const node = scroller.current;
    if (node === null || !stuck.current) return;
    node.scrollTop = node.scrollHeight;
    setReadUpTo(items.length);
    setAnchor(undefined);
  }, [items.length, anchor]);

  const latest = () => {
    stuck.current = true;
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
    setReadUpTo(items.length);
    setAnchor(undefined);
  };

  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const named: Record<string, string> = {
    [today.toDateString()]: labels.today,
    [yesterday.toDateString()]: labels.yesterday,
  };
  const rows: ReactNode[] = [];
  let day: string | undefined;
  for (const item of shown) {
    const at = item.entry.timestamp;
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
      <ActivityRow
        key={item.id}
        item={item}
        open={expanded === item.id}
        onToggle={toggle}
        labels={labels}
      />,
    );
  }

  return (
    <div
      ref={scroller}
      className="stelis-chat-activity"
      onScroll={(event) => {
        const node = event.currentTarget;
        stuck.current = node.scrollHeight - node.scrollTop - node.clientHeight < 16;
        if (stuck.current) setReadUpTo(items.length);
        else if (anchor === undefined && shown.length > 0) setAnchor(shown[0]!.entry.position);
      }}
    >
      {items.length === 0 ? (
        <p className="stelis-chat-empty" role="status">
          {catchingUp ? labels.loading : labels.noActivity}
        </p>
      ) : null}
      {start > 0 ? (
        <Button
          variant="ghost"
          type="button"
          className="stelis-chat-activity-earlier"
          onClick={() => {
            stuck.current = false;
            setAnchor(items[Math.max(0, start - PAGE)]!.entry.position);
          }}
        >
          {labels.showEarlier}
        </Button>
      ) : null}
      <ol className="stelis-chat-activity-list" aria-label={labels.monitoring}>
        {rows}
      </ol>
      {pending > 0 ? (
        <Button type="button" className="stelis-chat-activity-latest" onClick={latest}>
          {labels.newActivity.replace("{count}", String(pending))} · {labels.jumpToLatest}
        </Button>
      ) : null}
    </div>
  );
}

const glyphs: Record<ActivityItem["kind"], ComponentType<{ strokeWidth?: number }>> = {
  run: TerminalIcon,
  command: SendHorizontalIcon,
  event: ZapIcon,
};

const ActivityRow = memo(function ActivityRow({
  item,
  open,
  onToggle,
  labels,
}: {
  item: ActivityItem;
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
    if (open) row.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  return (
    <li
      ref={row}
      className={`stelis-chat-activity-item ${item.status}${item.failure ? " flagged" : ""}`}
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
            <span className="stelis-chat-activity-status">{status}</span>
            <time dateTime={at.toISOString()}>{timeFormat.format(at)}</time>
          </span>
          {item.session?.command !== undefined ? <code>{item.session.command}</code> : null}
        </button>
        {open ? <ActivityDetails id={detailsId} item={item} labels={labels} /> : null}
      </div>
    </li>
  );
});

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
  const trigger = useRef<HTMLButtonElement>(null);
  const runId = activityRunId(item);
  const at = item.entry.timestamp;
  const live = runId !== undefined && runs.get(runId)?.status === "running";
  const reopenable =
    !live &&
    item.status !== "running" &&
    (item.session?.reopenable === true || runs.get(runId ?? "")?.reopenable === true);
  const source = activitySource(item.entry.origin);
  const reopen = async () => {
    try {
      await requestJson(client.url, `/api/runs/${encodeURIComponent(runId!)}/reopen`, {
        method: "POST",
      });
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
            ref={trigger}
            variant="ghost"
            type="button"
            aria-haspopup="dialog"
            onClick={() => (live ? setWatching(true) : void reopen())}
          >
            <TerminalIcon />
            {live ? labels.watchSession : labels.reopenSession}
          </Button>
          {error !== undefined ? (
            <p className="stelis-chat-config-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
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
      {item.run !== undefined ? (
        <>
          {item.session?.command !== undefined ? (
            <pre className="stelis-chat-activity-json">
              {item.session.cwd !== undefined ? `${item.session.cwd}\n` : ""}${" "}
              {item.session.command}
            </pre>
          ) : null}
          <Section title={labels.activityInput}>
            <Json value={item.run.input} />
          </Section>
          {item.run.data !== undefined ? (
            <Section title={labels.activityOutcome}>
              <Json value={item.run.data} />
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
          returnFocus={trigger.current}
          onClose={() => setWatching(false)}
        />
      ) : null}
    </div>
  );
}

// Rows are in log order, so the first row at or after a position is a binary search away.
function firstAtOrAfter(items: readonly ActivityItem[], position: number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle]!.entry.position < position) low = middle + 1;
    else high = middle;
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
  return <pre className="stelis-chat-activity-json">{JSON.stringify(value, null, 2)}</pre>;
}

function statusLabel(item: ActivityItem, labels: ChatLabels): string {
  switch (item.status) {
    case "running":
      return labels.running;
    case "succeeded":
      return labels.succeeded;
    case "failed":
      return labels.runFailed;
    case "recorded":
      return labels.recorded;
    case "sent":
      return labels.sent;
  }
}

function subtitle(item: ActivityItem, labels: ChatLabels): string | undefined {
  if (item.kind === "run") {
    const session = item.session;
    if (session?.bot !== undefined) return labels.botSession;
    if (session?.workflow !== undefined)
      return session.step === undefined ? labels.sourceWorkflow : `${labels.step} ${session.step}`;
  }
  const source = activitySource(item.entry.origin);
  return source === undefined ? undefined : sourceLabel(source, labels);
}

function sourceLabel(source: { kind: string; name?: string }, labels: ChatLabels): string {
  const kinds: Record<string, string> = {
    workflow: labels.sourceWorkflow,
    bot: labels.sourceBot,
    trigger: labels.sourceTrigger,
    handler: labels.sourceHandler,
    ui: labels.sourceUi,
  };
  const kind = kinds[source.kind] ?? source.kind;
  return source.name === undefined ? kind : `${kind} ${source.name}`;
}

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
