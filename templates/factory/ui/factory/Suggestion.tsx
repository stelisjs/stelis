import { CheckIcon, LoaderIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { z } from "zod";
import { SuggestIssue, SuggestIssueUpdate } from "../../commands/commands.ts";
import { Button } from "./components/ui/button.tsx";
import { Markdown } from "./Markdown.tsx";
import { useCommands, useStore } from "./store.ts";

function Card({
  label,
  action,
  children,
}: {
  label: ReactNode;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Suggestion"
      className="my-2 grid gap-3 rounded-xl border bg-card px-4 py-3 font-sans text-sm text-foreground shadow-xs"
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
      <div className="flex justify-end">{action}</div>
    </section>
  );
}

function ApproveButton({
  busy,
  onApprove,
}: {
  busy: boolean;
  onApprove: () => void;
}) {
  return (
    <Button size="sm" disabled={busy} onClick={onApprove}>
      {busy ? <LoaderIcon className="animate-spin" /> : <CheckIcon />}
      Approve
    </Button>
  );
}

function Approved({ issueNum, verb }: { issueNum: number; verb: string }) {
  const { OpenIssue } = useCommands();
  return (
    <Button variant="outline" size="sm" onClick={() => OpenIssue({ issueNum })}>
      <CheckIcon />
      {verb} #{issueNum}
    </Button>
  );
}

type NewIssueInput = z.infer<typeof SuggestIssue.schema>;
type IssueUpdateInput = z.infer<typeof SuggestIssueUpdate.schema>;

export function NewIssueSuggestion({
  suggestion,
  input,
}: {
  suggestion: string;
  input: NewIssueInput;
}) {
  const issueNum = useStore((state) => state.approvedSuggestions[suggestion]);
  const { ApproveSuggestedIssue } = useCommands();
  return (
    <Card
      label="New issue"
      action={
        issueNum === undefined ? (
          <ApproveButton
            busy={ApproveSuggestedIssue.isInFlight}
            onApprove={() => ApproveSuggestedIssue({ suggestion, ...input })}
          />
        ) : (
          <Approved issueNum={issueNum} verb="Created" />
        )
      }
    >
      <h3 className="text-base font-semibold">{input.title}</h3>
      <Markdown text={input.prompt} />
    </Card>
  );
}

export function IssueUpdateSuggestion({
  suggestion,
  input,
}: {
  suggestion: string;
  input: IssueUpdateInput;
}) {
  const { issueNum, title, prompt } = input;
  const current = useStore((state) => state.issues[issueNum]?.title);
  const approved = useStore((state) => state.approvedSuggestions[suggestion]);
  const { ApproveSuggestedUpdate } = useCommands();
  return (
    <Card
      label={
        <>
          Update to #{issueNum}
          {current && ` · ${current}`}
        </>
      }
      action={
        approved === undefined ? (
          <ApproveButton
            busy={ApproveSuggestedUpdate.isInFlight}
            onApprove={() => ApproveSuggestedUpdate({ suggestion, ...input })}
          />
        ) : (
          <Approved issueNum={approved} verb="Updated" />
        )
      }
    >
      {title !== undefined && (
        <h3 className="text-base font-semibold">{title}</h3>
      )}
      {prompt !== undefined && <Markdown text={prompt} />}
    </Card>
  );
}
