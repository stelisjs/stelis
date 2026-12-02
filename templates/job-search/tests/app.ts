import { afterEach, beforeEach } from "vitest";
import { bots, setupApp, steps, type AppOptions } from "stelisjs/testing";
import { bots as jobSearchBots, jobSearch } from "../job-search.config.ts";
import config from "../stelis.config.ts";
import { testProject } from "./project.ts";

export function setupJobSearch(options?: AppOptions): void {
  Object.assign(jobSearch, testProject());
  setupApp(config, { beforeEach, afterEach }, options);
  beforeEach(() => {
    Object.assign(jobSearch, testProject());
    steps(() => new Promise(() => {}));
    bots(
      Object.fromEntries(
        Object.values(jobSearchBots).map(({ id }) => [id, () => {}]),
      ),
    );
  });
}
