import { ChatConversation, type ChatEntry } from "stelisjs/react";
import { SuggestIssue, SuggestIssueUpdate } from "../../commands/commands.ts";
import { Header } from "./IssueView.tsx";
import { IssueUpdateSuggestion, NewIssueSuggestion } from "./Suggestion.tsx";
import { BOT } from "./view.ts";

function suggestionOf({ id, tool }: ChatEntry) {
  if (tool === undefined || tool.status === "failed") {
    return undefined;
  }
  if (tool.name === SuggestIssue.name) {
    const input = SuggestIssue.schema.safeParse(tool.input).data;
    return input && <NewIssueSuggestion suggestion={id} input={input} />;
  }
  if (tool.name === SuggestIssueUpdate.name) {
    const input = SuggestIssueUpdate.schema.safeParse(tool.input).data;
    return input && <IssueUpdateSuggestion suggestion={id} input={input} />;
  }
  return undefined;
}

export function ProjectManagerChat() {
  return (
    <div className="flex h-full flex-col">
      <Header title="Project manager" />
      <section
        aria-label="Project manager"
        className="@container min-h-0 flex-1 bg-timeline"
      >
        <ChatConversation
          bot={BOT}
          renderEntry={suggestionOf}
          offerNewSession
          emptyMessage="Describe a change and the project manager suggests the issues."
        />
      </section>
    </div>
  );
}
