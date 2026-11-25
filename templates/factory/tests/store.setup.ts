import { afterEach, beforeEach } from "vitest";
import { bots, setupApp, steps } from "stelisjs/testing";
import { stelisBot } from "../bots/stelis.ts";
import config from "../stelis.config.ts";
import { factory } from "../factory.config.ts";
import { store } from "../ui/factory/store.ts";
import { testProject } from "./project.ts";

Object.assign(factory, testProject());

setupApp(config, { beforeEach, afterEach }, { store });

beforeEach(() => {
  steps(() => new Promise(() => {}));
  bots({ [stelisBot.id]: (session) => session.say("Done.") });
});
