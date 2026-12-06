import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { setupPage } from "stelisjs/testing";
import { jobSearch } from "../../job-search.config.ts";
import config from "../../stelis.config.ts";
import { testProject } from "../project.ts";

const startTestProject = () => {
  Object.assign(jobSearch, testProject());
  config.agents.claude.cwd = jobSearch.target;
};

startTestProject();
setupPage(config, { beforeAll, afterAll, beforeEach, afterEach });
beforeEach(startTestProject);
