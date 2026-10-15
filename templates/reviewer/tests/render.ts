import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { Reviewer } from "../ui/reviewer/store/store.ts";
import { ReviewerProvider } from "../ui/reviewer/store/store.ts";
import type { State } from "../ui/reviewer/store/reducer.ts";

export function readHook<T>(state: State, hook: () => T, catchingUp = false): T {
  let result: { value: T } | undefined;
  function Probe() {
    result = { value: hook() };
    return null;
  }
  const reviewer: Reviewer = {
    state,
    catchingUp,
    dispatch: () => {},
    run: {} as Reviewer["run"],
    theme: { resolved: "light", treeStyles: {} },
  };
  renderToString(createElement(ReviewerProvider, { value: reviewer }, createElement(Probe)));
  return result!.value;
}
