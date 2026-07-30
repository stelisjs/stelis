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

// Types into a controlled input the way a user does: React tracks the DOM node's
// value itself, so setting the property directly is a change it would not see.
export async function type(target: Element | null, value: string): Promise<void> {
  if (target === null) throw new Error("Nothing to type into: no such element.");
  const setter = Object.getOwnPropertyDescriptor(
    (target.ownerDocument.defaultView as unknown as { HTMLInputElement: { prototype: object } })
      .HTMLInputElement.prototype,
    "value",
  )!.set!;
  await act(async () => {
    setter.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

// Submits a form as pressing enter in it would, without the navigation a real
// submit button click would attempt.
export async function submit(form: Element | null): Promise<void> {
  if (form === null) throw new Error("Nothing to submit: no such form.");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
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
