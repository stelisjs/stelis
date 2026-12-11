import { afterEach, beforeEach } from "vitest";
import { bots, setupApp, steps, type AppOptions } from "stelisjs/testing";
import { ASSISTANT } from "../events/schema.ts";
import { jobSearch } from "../job-search.config.ts";
import config from "../stelis.config.ts";
import { testProject } from "./project.ts";

const startTestProject = () => {
  Object.assign(jobSearch, testProject());
  config.agents.claude.cwd = jobSearch.target;
};

export function setupJobSearch(options?: AppOptions): void {
  startTestProject();
  beforeEach(startTestProject);
  setupApp(config, { beforeEach, afterEach }, options);
  beforeEach(() => {
    steps(() => new Promise(() => {}));
    bots({ [ASSISTANT]: () => {} });
  });
}
