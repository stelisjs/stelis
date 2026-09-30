import { click, settle } from "../../../test/helpers/react.js";

export function chatRoot(): ShadowRoot {
  const root = document.querySelector("stelis-chat")?.shadowRoot;
  if (!root) throw new Error("Chat has not mounted its shadow root.");
  return root;
}

export const openMenu = (): Element =>
  [
    ...chatRoot().querySelectorAll(
      '[data-slot="dropdown-menu-content"][data-open], [data-slot="dropdown-menu-sub-content"][data-open]',
    ),
  ].at(-1)!;

export const menuItem = (text: string): Element | null =>
  [...openMenu().querySelectorAll('[role="menuitem"]')].find((node) => node.textContent === text) ??
  null;

export async function clickMenuItem(text: string): Promise<void> {
  await settle(1);
  await click(menuItem(text));
}

export async function menuAction(row: Element, item: string): Promise<void> {
  await click(row.querySelector('[aria-haspopup="menu"]'));
  await clickMenuItem(item);
}
