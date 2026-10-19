import type { RequestStatus } from "../../../events/projection.ts";
import type { Tab } from "../../../events/schema.ts";
import { StatusDot } from "../shared/ChunkControls.tsx";
import { SIDEBAR_WIDTH, type State } from "../store/state.ts";
import { useCommands, useStore } from "../store/store.ts";
import { AgentTab, agentTab } from "./agent/AgentTab.tsx";
import { Resizer } from "./Resizer.tsx";
import { ReviewTab, reviewTab } from "./review/ReviewTab.tsx";

export function tabs(
  state: State,
): { id: Tab; label: string; count: number; dot?: RequestStatus }[] {
  const review = reviewTab(state);
  const agent = agentTab(state);
  return [
    { id: "review", label: "Review", count: review.count },
    { id: "agent", label: "Agent", count: agent.count, dot: agent.dot },
  ];
}

export function Sidebar() {
  const { tab, width } = useStore((state) => state.sidebar);
  const shown = useStore(tabs);
  const { ChooseTab, ResizeSidebar } = useCommands();
  return (
    <aside className="sidebar" style={{ width }}>
      <Resizer
        className="sidebar-resizer"
        label="Resize sidebar"
        axis="x"
        size={width}
        bounds={SIDEBAR_WIDTH}
        onResize={(next) => ResizeSidebar({ width: next })}
      />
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
      {tab === "agent" && <AgentTab />}
    </aside>
  );
}
