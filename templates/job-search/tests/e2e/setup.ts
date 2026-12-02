import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { setupPage } from "stelisjs/testing";
import { jobSearch } from "../../job-search.config.ts";
import config from "../../stelis.config.ts";
import { testProject } from "../project.ts";

Object.assign(jobSearch, testProject());

setupPage(config, { beforeAll, afterAll, beforeEach, afterEach });
beforeEach(() => {
  Object.assign(jobSearch, testProject());
});
