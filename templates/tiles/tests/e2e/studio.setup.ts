import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { setupPage } from "stelisjs/testing";
import config from "../../config.ts";
import { seedData } from "../../seedData.ts";
import { memorySecrets } from "../secrets.ts";

setupPage(
  { ...config, seedData, secretManager: memorySecrets() },
  { beforeAll, afterAll, beforeEach, afterEach },
  { ui: "./ui/studio" },
);
