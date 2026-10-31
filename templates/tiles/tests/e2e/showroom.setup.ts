import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { setupPage } from "stelisjs/testing";
import config from "../../config.ts";
import { seedData } from "../../seedData.ts";

setupPage(
  { ...config, seedData },
  { beforeAll, afterAll, beforeEach, afterEach },
  { ui: "./ui/showroom" },
);
