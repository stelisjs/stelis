import { JobNum, SearchNum, type JobTab } from "../../events/schema.ts";

export interface Route {
  page: "jobs" | "job" | "searches" | "session";
  jobNum?: number;
  searchNum?: number;
  tab?: JobTab;
  file?: string;
  runId?: string;
}

const segments = (path: string) =>
  path.split("/").filter(Boolean).map(decodeURIComponent);

const encoded = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");

export function routeOf(path: string): Route {
  const [page, num, tab, ...file] = segments(path);
  if (page === "jobs") {
    const jobNum = JobNum.safeParse(Number(num));
    if (!jobNum.success) {
      return { page: "jobs" };
    }
    if (tab !== "files") {
      return { page: "job", jobNum: jobNum.data, tab: "overview" };
    }
    return file.length === 0
      ? { page: "job", jobNum: jobNum.data, tab: "files" }
      : {
          page: "job",
          jobNum: jobNum.data,
          tab: "files",
          file: file.join("/"),
        };
  }
  if (page === "searches") {
    const searchNum = SearchNum.safeParse(Number(num));
    return searchNum.success
      ? { page: "searches", searchNum: searchNum.data }
      : { page: "searches" };
  }
  if (page === "sessions" && num !== undefined) {
    return { page: "session", runId: num };
  }
  return { page: "jobs" };
}

export function pathOf({ page, jobNum, searchNum, tab, file, runId }: Route) {
  if (page === "job" && jobNum !== undefined) {
    if (tab !== "files") {
      return `/jobs/${jobNum}`;
    }
    return file === undefined
      ? `/jobs/${jobNum}/files`
      : `/jobs/${jobNum}/files/${encoded(file)}`;
  }
  if (page === "searches") {
    return searchNum === undefined ? "/searches" : `/searches/${searchNum}`;
  }
  if (page === "session" && runId !== undefined) {
    return `/sessions/${encodeURIComponent(runId)}`;
  }
  return "/";
}
