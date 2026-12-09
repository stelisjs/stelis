import type { ChatEntry } from "../core/bots/projections/chat-projection.js";

export const lowered = (text: string) =>
  text.charAt(0).toLowerCase() + text.slice(1);

export function toolsBefore(
  entries: readonly ChatEntry[],
  index: number,
): ChatEntry[] {
  const { runId } = entries[index]!;
  if (runId === undefined) {
    return [];
  }
  const tools: ChatEntry[] = [];
  for (const each of entries.slice(0, index).reverse()) {
    if (each.runId !== runId) {
      continue;
    }
    if (each.from === "bot") {
      break;
    }
    if (each.tool !== undefined) {
      tools.unshift(each);
    }
  }
  return tools;
}

export const noteBefore = (entries: readonly ChatEntry[], index: number) =>
  entries.slice(0, index).findLast(({ from }) => from !== "tool");

export const noteAfter = (entries: readonly ChatEntry[], index: number) =>
  entries.slice(index + 1).find(({ from }) => from !== "tool");
