const statusOf = (line: Element) =>
  line.getAttribute("data-status") ?? undefined;

const linesOf = (trace: Element) => [
  ...trace.querySelectorAll(
    '[data-slot="trace-collapsible-content"] [data-slot="trace-line"]',
  ),
];

export function toolTraces(root: ParentNode) {
  return [...root.querySelectorAll('[role="log"] .stelis-chat-tools')].map(
    (trace) => {
      const trigger = trace.querySelector(
        '[data-slot="trace-collapsible-trigger"]',
      )!;
      const summary = trigger.querySelector('[data-slot="trace-line"]')!;
      return {
        title: summary.textContent,
        status: statusOf(summary),
        open: trigger.getAttribute("aria-expanded") === "true",
        lines: linesOf(trace).map((line) => ({
          title: line.textContent,
          status: statusOf(line),
        })),
      };
    },
  );
}

export function toolSummary(root: ParentNode, trace = 0): Element | null {
  return (
    root
      .querySelectorAll('[role="log"] .stelis-chat-tools')
      [trace]?.querySelector('[data-slot="trace-collapsible-trigger"]') ?? null
  );
}

export function toolLine(root: ParentNode, index: number, trace = 0) {
  const found = root.querySelectorAll('[role="log"] .stelis-chat-tools')[trace];
  const line = found && linesOf(found)[index];
  const item = line?.closest('[data-slot="trace"] > *');
  return {
    trigger: line?.closest("button") ?? null,
    output: item?.querySelector('[data-slot="code-block-content"]')
      ?.textContent,
  };
}
