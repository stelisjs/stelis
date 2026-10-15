import type { Envelope } from "stelisjs/react";
import type { Range } from "../../../events/schema.ts";
import type { PatchFile } from "../shared/patch-model.ts";
import type { TreeFile } from "./chunks.ts";
import type { Prefs, Tab } from "./reducer.ts";

export type UiAction =
  | { type: "reviewSelected"; reviewId?: string }
  | { type: "tabChosen"; tab: Tab }
  | { type: "fileSelected"; file: TreeFile; inDone: boolean }
  | { type: "chunkOpened"; chunkId: string }
  | { type: "chunkClosed" }
  | { type: "rangesAdded"; snapshotId: string; ranges: Range[] }
  | { type: "basketCleared" }
  | { type: "noticeShown"; text: string }
  | { type: "noticeDismissed" }
  | { type: "prefsChanged"; prefs: Partial<Prefs> }
  | { type: "loadRequested"; reviewId: string }
  | { type: "loadRejected"; reviewId: string; reason: string }
  | { type: "patchesRequested"; snapshotId: string }
  | { type: "patchesRead"; snapshotId: string; files: PatchFile[] }
  | { type: "patchesFailed"; snapshotId: string; reason: string };

export type Action = Envelope | UiAction;
export type Dispatch = (action: UiAction) => void;

export const isEvent = (action: Action): action is Envelope => "kind" in action;
