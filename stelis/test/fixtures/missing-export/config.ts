// A config whose import graph asks the package for a name it does not export.
// Node reports that as a `SyntaxError` while linking, which reads like a type
// stripping failure and is not one, so the loader has to say which name is missing.
import { type StelisConfig } from "event-stelis";
import { helper } from "./helper.ts";

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  tasks: {},
  pipelines: [helper],
} satisfies StelisConfig;
