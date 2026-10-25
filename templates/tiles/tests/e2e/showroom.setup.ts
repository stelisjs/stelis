import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { setupPage } from "stelisjs/testing";
import config from "../../config.ts";

setupPage(config, { beforeAll, afterAll, beforeEach, afterEach }, { ui: "./ui/showroom" });
