import { type StelisConfig } from "stelisjs";
import { helper } from "./helper.ts";

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  workflows: { helper },
} satisfies StelisConfig;
