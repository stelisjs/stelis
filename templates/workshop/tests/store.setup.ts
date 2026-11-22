import { afterEach, beforeEach, vi } from "vitest";
import { setupApp } from "stelisjs/testing";
import config from "../config.ts";
import { store } from "../ui/workshop/store.ts";

vi.mock("../project.config.ts", async () =>
  (await import("./project.ts")).testProject(),
);

setupApp(config, { beforeEach, afterEach }, { store });
