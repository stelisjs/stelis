import { afterEach, beforeEach } from "vitest";
import { setupApp } from "stelisjs/testing";
import config from "../config.ts";
import { seedData } from "../seedData.ts";
import { store } from "../ui/showroom/store.ts";

setupApp({ ...config, seedData }, { beforeEach, afterEach }, { store });
