import { PlayIcon } from "lucide-react";
import { ChatConversation } from "stelisjs/react";
import { RESEARCHER, SEARCHES_CHANNEL } from "../../events/schema.ts";
import { searchRunOf } from "../../projections/jobSearch.ts";
import { useCommands, useStore } from "./store.ts";
import {
  entryRenderer,
  Members,
  SEARCH_BOTS,
  statusRenderer,
} from "./Thread.tsx";
import { Workflow } from "./Workflow.tsx";

const EMPTY_CHANNEL = (
  <span className="grid gap-1 pt-6 text-center font-sans text-sm text-foreground">
    <span className="font-medium">Nothing here yet</span>
    <span className="text-muted-foreground">
      Tell the researcher what to look for, or press{" "}
      <PlayIcon
        role="img"
        aria-label="play"
        className="inline size-3.5 align-[-0.15em] text-foreground"
      />{" "}
      to run the active searches.
    </span>
  </span>
);

export function SearchActivity() {
  const run = useStore(searchRunOf);
  const scenarios = useStore((state) => state.searchScenarios);
  const { RunSearches, StopSearches } = useCommands();
  return (
    <aside
      aria-label="Activity"
      className="flex w-[28rem] shrink-0 flex-col border-l bg-timeline"
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b pr-3 pl-4">
        <h3 className="text-sm font-semibold">Activity</h3>
        <Members
          title="In this channel"
          bots={SEARCH_BOTS}
          hint="The researcher answers what you write here."
        />
      </header>
      <div className="min-h-0 flex-1">
        <ChatConversation
          bot={RESEARCHER}
          channelId={SEARCHES_CHANNEL}
          emptyMessage={EMPTY_CHANNEL}
          labels={{ message: "Message the researcher" }}
          renderEntry={entryRenderer(run, scenarios)}
          renderStatus={statusRenderer(RESEARCHER)}
          footer={
            <Workflow
              run={run}
              scenarios={scenarios}
              onStart={(only) => RunSearches({ scenarios: only })}
              onStop={() => StopSearches()}
            />
          }
        />
      </div>
    </aside>
  );
}
