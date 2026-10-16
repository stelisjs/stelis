import { useRef } from "react";
import type { RequestStatus } from "../../../events/projection.ts";
import type { Tab } from "../../../events/schema.ts";
import { StatusDot } from "../shared/ChunkControls.tsx";
import { SIDEBAR_WIDTH, type State } from "../store/state.ts";
import { useCommands, useStore } from "../store/store.ts";
import { ExplainTab, explainTab } from "./explain/ExplainTab.tsx";
import { RefactorTab, refactorTab } from "./refactor/RefactorTab.tsx";
import { ReviewTab, reviewTab } from "./review/ReviewTab.tsx";

export function tabs(
  state: State,
): { id: Tab; label: string; count: number; dot?: RequestStatus }[] {
  const review = reviewTab(state);
  const explain = explainTab(state);
  const refactor = refactorTab(state);
  return [
    { id: "review", label: "Review", count: review.count },
    { id: "explain", label: "Explain", count: explain.count, dot: explain.dot },
    { id: "refactor", label: "Refactor", count: refactor.count, dot: refactor.dot },
  ];
}

function Resizer({ width, onResize }: { width: number; onResize: (width: number) => void }) {
  const drag = useRef<{ x: number; width: number } | undefined>(undefined);
  return (
    <div
      className="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={SIDEBAR_WIDTH.min}
      aria-valuemax={SIDEBAR_WIDTH.max}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width };
      }}
      onPointerMove={(event) => {
        if (drag.current) onResize(drag.current.width + event.clientX - drag.current.x);
      }}
      onPointerUp={() => (drag.current = undefined)}
      onPointerCancel={() => (drag.current = undefined)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") onResize(width - 16);
        if (event.key === "ArrowRight") onResize(width + 16);
      }}
    />
  );
}

export function Sidebar() {
  const { tab, width } = useStore((state) => state.sidebar);
  const shown = useStore(tabs);
  const { ChooseTab, ResizeSidebar } = useCommands();
  return (
    <aside className="sidebar" style={{ width }}>
      <Resizer width={width} onResize={(next) => ResizeSidebar({ width: next })} />
      <nav className="tabs" role="tablist">
        {shown.map(({ id, label, count, dot }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "tab active" : "tab"}
            onClick={() => ChooseTab({ tab: id })}
          >
            <span className="tab-label">{label}</span>
            <span className="count">{count}</span>
            <StatusDot status={dot} />
          </button>
        ))}
      </nav>
      {tab === "review" && <ReviewTab />}
      {tab === "explain" && <ExplainTab />}
      {tab === "refactor" && <RefactorTab />}
    </aside>
  );
}
