import { reason, type CommandOutcome, type PendingCommand } from "stelisjs/react";
import {
  CreateChunk,
  LoadDiff,
  MoveChunk,
  OpenReview,
  ReadReviewPatch,
  RequestExplanation,
} from "../../../commands/commands.ts";
import type { Snapshot } from "../../../events/projection.ts";
import type { Category, Mode, Range, Refs } from "../../../events/schema.ts";
import { parsePatch, type PatchFile } from "../shared/patch-model.ts";
import type { Dispatch } from "./actions.ts";

export type Outcome = Pick<CommandOutcome, "status" | "reason" | "result">;
export type Send = (command: PendingCommand) => Promise<Outcome>;

export async function readPatches(
  send: Send,
  reviewId: string,
  { snapshotId, parts }: Snapshot,
): Promise<PatchFile[]> {
  const files = await Promise.all(
    parts.map(async ({ part }) => {
      const outcome = await send(ReadReviewPatch.create({ reviewId, snapshotId, part }));
      if (outcome.status !== "done")
        throw new Error(outcome.reason ?? `Could not read the ${part} patch.`);
      return parsePatch(part, String(outcome.result?.["patch"] ?? ""));
    }),
  );
  return files.flat();
}

export function commandsFor(send: Send, dispatch: Dispatch) {
  const notify = async (command: PendingCommand) => {
    const outcome = await send(command);
    dispatch(
      outcome.status === "done"
        ? { type: "noticeDismissed" }
        : { type: "noticeShown", text: outcome.reason ?? "The command was rejected." },
    );
  };

  const reload = async (reviewId: string) => {
    dispatch({ type: "loadRequested", reviewId });
    const outcome = await send(LoadDiff.create({ reviewId }));
    if (outcome.status === "rejected" || outcome.status === "failed")
      dispatch({
        type: "loadRejected",
        reviewId,
        reason: outcome.reason ?? "The diff did not load.",
      });
  };

  return {
    reload,

    async loadPatches(reviewId: string, snapshot: Snapshot) {
      const { snapshotId } = snapshot;
      dispatch({ type: "patchesRequested", snapshotId });
      try {
        const files = await readPatches(send, reviewId, snapshot);
        dispatch({ type: "patchesRead", snapshotId, files });
      } catch (error) {
        dispatch({ type: "patchesFailed", snapshotId, reason: reason(error) });
      }
    },

    async openReview(repo: string, mode: Mode, refs: Refs): Promise<string | undefined> {
      const outcome = await send(OpenReview.create({ repo, mode, refs }));
      const reviewId = outcome.result?.["reviewId"];
      if (outcome.status !== "done" || typeof reviewId !== "string")
        return outcome.reason ?? "The review did not open.";
      dispatch({ type: "reviewSelected", reviewId });
      void reload(reviewId);
      return undefined;
    },

    async createChunk(
      reviewId: string,
      snapshotId: string,
      category: Category,
      ranges: Range[],
    ): Promise<string | undefined> {
      const outcome = await send(CreateChunk.create({ reviewId, snapshotId, category, ranges }));
      if (outcome.status !== "done") return outcome.reason ?? "The chunk was not created.";
      dispatch({ type: "basketCleared" });
      return undefined;
    },

    moveChunk: (reviewId: string, chunkId: string, category: Category) =>
      notify(MoveChunk.create({ reviewId, chunkId, category })),

    requestExplanation: (reviewId: string, chunkId: string) =>
      notify(RequestExplanation.create({ reviewId, chunkId })),
  };
}

export type Commands = ReturnType<typeof commandsFor>;
