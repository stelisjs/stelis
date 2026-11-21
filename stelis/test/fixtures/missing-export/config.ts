import { local, type StelisConfig } from "stelisjs";
import { helper } from "./helper.ts";

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: {},
  processManagers: { helper },
} satisfies StelisConfig;
