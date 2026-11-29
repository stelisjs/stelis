import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { setupPage } from "stelisjs/testing";
import { factory } from "../../factory.config.ts";
import config from "../../stelis.config.ts";
import { testProject } from "../project.ts";

Object.assign(factory, testProject());

setupPage(config, { beforeAll, afterAll, beforeEach, afterEach });
beforeEach(() => {
  Object.assign(factory, testProject());
});
