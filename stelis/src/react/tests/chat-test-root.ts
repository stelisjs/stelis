import { click } from "../../../test/helpers/react.js";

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
    [...popup().querySelectorAll('[role="option"]')].find((node) => node.textContent === option) ??
      null,
  );
}
