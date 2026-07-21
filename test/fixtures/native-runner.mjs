// Runs outside vitest/vite-node, invoked as a plain `node` subprocess by
// test/unit/config.native.test.ts. Imports the package the same way a real
// project would — by name, resolved via package.json's self-reference to
// dist/index.js — and loads a fixture project's config.ts through it,
// proving the whole `orchid start` load path works under native Node type
// stripping rather than vitest's transpilation.
import { loadConfig } from "event-orchid";

const [dir] = process.argv.slice(2);
const loaded = await loadConfig(dir);

process.stdout.write(
  JSON.stringify({
    port: loaded.config.port,
    db: loaded.config.db,
    events: [...loaded.events.keys()].sort(),
  }),
);
