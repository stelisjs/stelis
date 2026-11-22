import { local, projection, type StelisConfig } from "stelisjs";

const count = projection(["ItemAdded"], {
  initial: () => 0,
  reduce: (seen) => seen + 1,
});

export default {
  api: local(),
  events: {},
  ui: [
    { port: 0, entrypoint: "./ui/studio", statusBar: { background: "none" } },
    { port: 0, entrypoint: "../ui-project/ui/items", snapshots: { count } },
  ],
} satisfies StelisConfig;
