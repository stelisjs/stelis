import { afterEach, beforeEach } from "vitest";
import { setupApp } from "stelisjs/testing";
import config from "../config.ts";

setupApp(config, { beforeEach, afterEach });
