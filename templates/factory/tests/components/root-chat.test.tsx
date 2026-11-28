import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { StelisProvider } from "stelisjs/react";
import { app } from "stelisjs/testing";
import { afterEach, expect, test } from "vitest";
import { App } from "../../ui/factory/App.tsx";
import { StoreProvider } from "../../ui/factory/store.ts";
import { setupFactory } from "../app.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

setupFactory();

let root: Root | undefined;
let container: HTMLElement;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

async function openPage() {
  const { url } = await app().serve();
  container = document.createElement("div");
  document.body.append(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StelisProvider url={url}>
        <StoreProvider>
          <App />
        </StoreProvider>
      </StelisProvider>,
    );
  });
}

const chatIcon = () =>
  container.querySelector<HTMLButtonElement>(
    'nav[aria-label="Factory"] button[aria-label="Chat"]',
  )!;

const rootChatShown = () =>
  !container
    .querySelector('aside[aria-label="Stelis chat"]')!
    .classList.contains("hidden");

async function click(target: Element) {
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
  });
}

test("the root chat is closed on page load, one click on its icon opens it and a second closes it", async () => {
  await openPage();
  expect(rootChatShown()).toBe(false);
  expect(chatIcon().getAttribute("aria-expanded")).toBe("false");

  await click(chatIcon());
  expect(rootChatShown()).toBe(true);
  expect(chatIcon().getAttribute("aria-expanded")).toBe("true");

  await click(chatIcon());
  expect(rootChatShown()).toBe(false);
  expect(chatIcon().getAttribute("aria-expanded")).toBe("false");
});
