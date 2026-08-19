// A config whose import graph asks the package for a name it does not export.
// Node reports that as a `SyntaxError` while linking, which reads like a type
// stripping failure and is not one, so the loader has to say which name is missing.
import { type OrchidConfig } from "event-orchid";
import { helper } from "./helper.ts";

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: {},
  tasks: {},
  pipelines: [helper],
} satisfies OrchidConfig;
