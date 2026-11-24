import { afterEach, beforeEach } from "vitest";
import { setupApp, steps } from "stelisjs/testing";
import config from "../stelis.config.ts";
import { factory } from "../factory.config.ts";
import { store } from "../ui/factory/store.ts";
import { testProject } from "./project.ts";

Object.assign(factory, testProject());

setupApp(config, { beforeEach, afterEach }, { store });

beforeEach(() => {
  steps(() => new Promise(() => {}));
});
