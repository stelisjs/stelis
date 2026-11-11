import { type StelisConfig } from "stelisjs";
import { helper } from "./helper.ts";

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  processManagers: { helper },
} satisfies StelisConfig;
