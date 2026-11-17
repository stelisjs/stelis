import { afterEach, beforeEach } from "vitest";
import { setupApp } from "stelisjs/testing";
import config from "../config.ts";
import { store } from "../ui/cookbook/store.ts";

setupApp(config, { beforeEach, afterEach }, { store });
