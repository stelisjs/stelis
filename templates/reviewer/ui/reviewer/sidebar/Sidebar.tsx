import { useRef, useState } from "react";
import type { RequestStatus } from "../../../events/projection.ts";
import { StatusDot } from "../shared/ChunkControls.tsx";
import type { Tab } from "../store/reducer.ts";
import { useReviewer } from "../store/store.ts";
import { ExplainTab, useExplainTab } from "./explain/ExplainTab.tsx";
import { RefactorTab, useRefactorTab } from "./refactor/RefactorTab.tsx";
import { ReviewTab, useReviewTab } from "./review/ReviewTab.tsx";

export function useTabs(): { id: Tab; label: string; count: number; dot?: RequestStatus }[] {
  const review = useReviewTab();
  const explain = useExplainTab();
  const refactor = useRefactorTab();
  return [
    { id: "review", label: "Review", count: review.count },
    { id: "explain", label: "Explain", count: explain.count, dot: explain.dot },
    { id: "refactor", label: "Refactor", count: refactor.count, dot: refactor.dot },
  ];
}

const MIN_WIDTH = 224;
const MAX_WIDTH = 640;
const WIDTH_KEY = "reviewer.sidebarWidth";

function useSidebarWidth(): [number, (width: number) => void] {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 288);
  return [
    width,
    (next) => {
      const clamped = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, next)));
      localStorage.setItem(WIDTH_KEY, String(clamped));
      setWidth(clamped);
    },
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
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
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
  const { state, dispatch } = useReviewer();
  const { tab } = state.sidebar;
  const tabs = useTabs();
  const [width, setWidth] = useSidebarWidth();
  return (
    <aside className="sidebar" style={{ width }}>
      <Resizer width={width} onResize={setWidth} />
      <nav className="tabs" role="tablist">
        {tabs.map(({ id, label, count, dot }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "tab active" : "tab"}
            onClick={() => dispatch({ type: "tabChosen", tab: id })}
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
