// Mounting a component and waiting for it, without a testing library: React's
// own `act` plus `createRoot` is all these tests need.

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

// React only batches and flushes effects inside `act` when this is set.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export interface Mounted {
  container: HTMLElement;
  unmount(): Promise<void>;
}

export async function mount(element: ReactNode): Promise<Mounted> {
  const container = document.createElement("div");
  document.body.append(container);
  let root!: Root;
  await act(async () => {
    root = createRoot(container);
    root.render(element);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

// A click React sees as one update rather than as a stray state change.
export async function click(target: Element | null): Promise<void> {
  if (target === null) throw new Error("Nothing to click: no such element.");
  await act(async () => {
    (target as HTMLElement).click();
  });
}

// Lets a scheduled frame (the client's batched flush) run and React commit what
// it produced.
export async function settle(times = 2): Promise<void> {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

export async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the condition.");
    await settle(1);
  }
}
