import { loadConfig } from "stelisjs";

const [dir] = process.argv.slice(2);
const loaded = await loadConfig(dir);

process.stdout.write(
  JSON.stringify({
    db: loaded.config.api.db,
    events: [...loaded.events.keys()].sort(),
  }),
);
