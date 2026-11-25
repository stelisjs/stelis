import { afterEach, beforeEach } from "vitest";
import { bots, setupApp, steps, type AppOptions } from "stelisjs/testing";
import { stelisBot } from "../bots/stelis.ts";
import config from "../stelis.config.ts";
import { factory } from "../factory.config.ts";
import { testProject } from "./project.ts";

export function setupFactory(options?: AppOptions): void {
  Object.assign(factory, testProject());
  setupApp(config, { beforeEach, afterEach }, options);
  beforeEach(() => {
    steps(() => new Promise(() => {}));
    bots({ [stelisBot.id]: (session) => session.say("Done.") });
  });
}
