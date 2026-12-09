import { act } from "react";
import { click } from "../../../test/helpers/react.js";
import type { ChatView } from "../../core/system/commands/stelis-commands.js";
import { pageBridge } from "../../shared/page-bridge.js";

export function chatRoot(): ShadowRoot {
  const root = document.querySelector("stelis-chat")?.shadowRoot;
  if (!root) {
    throw new Error("Chat has not mounted its shadow root.");
  }
  return root;
}

const popup = (): Element =>
  chatRoot().querySelector(
    '[data-slot="select-content"][data-open], [data-slot="combobox-content"][data-open]',
  )!;

export async function pick(trigger: Element, option: string): Promise<void> {
  await click(trigger);
  await click(
    [...popup().querySelectorAll('[role="option"]')].find(
      (node) => node.textContent === option,
    ) ?? null,
  );
}

export const createMenuItem = (item: string): Element | null =>
  [...chatRoot().querySelectorAll('[role="menuitem"]')].find(
    (node) => node.textContent === item,
  ) ?? null;

export async function create(item: "New bot" | "New channel"): Promise<void> {
  await click(chatRoot().querySelector('button[aria-label="Create"]'));
  await click(createMenuItem(item));
}

export async function dispatchChat(
  type: "stelis.ShowChat" | "stelis.CloseChat",
  payload: ChatView | Record<string, never> = {},
): Promise<void> {
  const store = pageBridge().stores.find((candidate) =>
    candidate.commands.includes(type),
  );
  if (!store) {
    throw new Error("No chat store is on the page.");
  }
  await act(async () => {
    await store.dispatch(type, payload);
  });
}
