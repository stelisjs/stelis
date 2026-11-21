import type { StelisConfig } from "stelisjs";
import { local } from "stelisjs";

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
} as StelisConfig;
