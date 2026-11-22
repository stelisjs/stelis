import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import { setupPage } from "stelisjs/testing";
import config from "../../config.ts";

vi.mock("../../project.config.ts", async () =>
  (await import("../project.ts")).testProject(),
);

setupPage(config, { beforeAll, afterAll, beforeEach, afterEach });
