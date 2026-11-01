import { afterEach, beforeEach } from "vitest";
import { setupApp } from "stelisjs/testing";
import config from "../config.ts";
import { seedData } from "../seedData.ts";
import { memorySecrets } from "./secrets.ts";

setupApp({ ...config, seedData, secretManager: memorySecrets() }, { beforeEach, afterEach });
