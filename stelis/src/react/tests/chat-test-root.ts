import { act } from "react";
import { click, press } from "../../../test/helpers/react.js";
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

const disclosure = (label: string): Element | null =>
  [...chatRoot().querySelectorAll(".stelis-chat-disclosure-trigger")].find(
    (node) => node.querySelector("span")?.textContent === label,
  ) ?? null;

export const disclosureSummary = (label: string): string | undefined =>
  disclosure(label)?.querySelector("small")?.textContent ?? undefined;

export const hasDisclosure = (label: string): boolean =>
  disclosure(label) !== null;

export async function disclose(label: string): Promise<void> {
  await click(disclosure(label));
}

export async function promptInput(): Promise<HTMLTextAreaElement> {
  const input = () =>
    chatRoot().querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Profile prompt"]',
    );
  if (!input()) {
    await disclose("Profile prompt");
  }
  return input()!;
}

const menuItem = (role: string, text: string): Element | null =>
  [...chatRoot().querySelectorAll(`[role="${role}"]`)].find((node) =>
    node.textContent.startsWith(text),
  ) ?? null;

export async function pickFromMenu(
  trigger: Element,
  option: string,
  submenu?: string,
): Promise<void> {
  await click(trigger);
  if (submenu !== undefined) {
    const trigger = menuItem("menuitem", submenu) as HTMLElement;
    await act(async () => trigger.focus());
    await press(trigger, "ArrowRight");
  }
  await click(menuItem("menuitemradio", option));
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
