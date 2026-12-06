import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { RunAgentSession, type WorkflowDescription } from "stelisjs/events";
import type { Search } from "../../projections/jobSearch.ts";
import { SearchesPage } from "../../ui/job-search/SearchesPage.tsx";
import { initial, type State } from "../../ui/job-search/state.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({ current: {} as State }));
const sent = vi.hoisted(() => [] as [string, unknown][]);

const postForm = vi.hoisted(() => vi.fn());

vi.mock("stelisjs/react", async (original) => ({
  ...(await original<typeof import("stelisjs/react")>()),
  useStelisClient: () => ({ postForm }),
}));

vi.mock("../../ui/job-search/store.ts", () => ({
  useStore: <Selected,>(select: (current: State) => Selected) =>
    select(state.current),
  useCommands: () =>
    new Proxy(
      {},
      {
        get: (_, name: string) =>
          Object.assign(
            (payload: unknown) => {
              sent.push([name, payload]);
            },
            { isInFlight: false },
          ),
      },
    ),
}));

const search = (searchNum: number, fields: Partial<Search> = {}): Search => ({
  searchNum,
  name: `Search ${searchNum}`,
  criteria: "Senior TypeScript, remote in the EU",
  active: true,
  ...fields,
});

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  sent.length = 0;
  postForm.mockReset();
  document.body.innerHTML = "";
});

function render(fields: Partial<State>, page: ReactNode) {
  state.current = { ...initial, ...fields };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(page));
  return container;
}

const named = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name || each.textContent === name,
  ) as HTMLElement;

const part = (
  id: string,
  name: string,
  stage: string,
  requires: string[],
): WorkflowDescription["parts"][number] => ({
  id,
  info: { name },
  requires,
  stages: [{ stage, command: RunAgentSession.name }],
});

const parts = [
  part("find-ads", "Find job ads", "FindAds", []),
  part("deduplicate", "Deduplicate", "Deduplicate", ["find-ads"]),
];

const described: Record<string, WorkflowDescription> = {
  search: {
    id: "search",
    info: { name: "Search" },
    parts,
  },
  cv: {
    id: "cv",
    info: { name: "Read CV" },
    parts: [part("plan-searches", "Plan searches", "PlanSearches", [])],
  },
};

test("the Searches page lists each search with its criteria", () => {
  const searches = { 1: search(1), 2: search(2, { criteria: "Rust, Berlin" }) };
  render({ page: "searches", searches }, <SearchesPage />);

  expect(
    [...document.querySelectorAll('[aria-label="Searches"] > li')].map(
      (each) => each.textContent,
    ),
  ).toEqual([
    "Search 1 #1Senior TypeScript, remote in the EU",
    "Search 2 #2Rust, Berlin",
  ]);
});

test("the Searches page has the row of the searches, whose Start sends RunSearches", async () => {
  render({ page: "searches", described }, <SearchesPage />);

  const row = document.querySelector('[aria-label="Search"]')!;
  expect(row.querySelector('[role="status"]')?.textContent).toBe("Not started");
  await act(async () => named("Start").click());
  expect(sent).toEqual([["RunSearches", undefined]]);
});

test("the Searches page uploads the chosen CV and sends UploadCv with the attachment", async () => {
  postForm.mockResolvedValue({
    attachments: [
      {
        attachmentId: "0193a5d2-7c1e-7000-8000-000000000001",
        filename: "Ana Horvat.pdf",
        mediaType: "application/pdf",
        size: 8,
      },
    ],
  });
  render({ page: "searches", described }, <SearchesPage />);

  expect(document.querySelector('[aria-label="CV"]')?.textContent).toContain(
    "Upload your CV and the assistant saves the searches that fit it.",
  );
  expect(document.querySelector('[aria-label="Read CV"]')).toBe(null);
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="CV file"]',
  )!;
  const file = new File(["%PDF-1.7"], "Ana Horvat.pdf", {
    type: "application/pdf",
  });
  Object.defineProperty(input, "files", { value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

  expect(postForm).toHaveBeenCalledWith(
    "/api/attachments",
    expect.any(FormData),
  );
  expect((postForm.mock.calls[0]![1] as FormData).get("files")).toBeInstanceOf(
    File,
  );
  expect(sent).toEqual([
    [
      "UploadCv",
      {
        attachmentId: "0193a5d2-7c1e-7000-8000-000000000001",
        filename: "Ana Horvat.pdf",
      },
    ],
  ]);
});

test("the Searches page shows the uploaded CV with the row of the CV, whose Start sends ReadCv", async () => {
  render(
    {
      page: "searches",
      described,
      cv: { path: "cv.pdf", filename: "Ana Horvat.pdf" },
    },
    <SearchesPage />,
  );

  const cv = document.querySelector('[aria-label="CV"]')!;
  expect(cv.textContent).toContain("Ana Horvat.pdf");
  expect(cv.textContent).toContain("Upload another CV");
  const row = document.querySelector('[aria-label="Read CV"]')!;
  expect(row.querySelector('[role="status"]')?.textContent).toBe("Not started");
  const start = [...row.querySelectorAll("button")].find(
    (each) => each.textContent === "Start",
  )!;
  await act(async () => start.click());
  expect(sent).toEqual([["ReadCv", undefined]]);
});
