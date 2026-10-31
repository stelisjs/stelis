import { afterEach, beforeEach } from "vitest";
import { setupApp } from "stelisjs/testing";
import config from "../config.ts";
import { seedData } from "../seedData.ts";

setupApp({ ...config, seedData }, { beforeEach, afterEach });
