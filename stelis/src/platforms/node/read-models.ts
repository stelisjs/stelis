import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { NodeSqlite } from "../../adapters/sqlite/node-sqlite.js";
import {
  isSqliteReadModel,
  SqliteReadModelDatabase,
} from "../../adapters/sqlite/read-model-database.js";
import { ConfigError } from "../../core/config/errors/config-errors.js";
import type { ReadModel } from "../../core/eventsourcing/definitions/read-model.js";
import type { ReadModelDatabase } from "../../core/eventsourcing/ports/read-model-database.js";
import { ReadModels } from "../../core/eventsourcing/services/read-models.js";
import type { Base } from "./base.js";
import type { LogLocation } from "./stores.js";

export async function startReadModels(base: Base): Promise<ReadModels> {
  const readModels = new ReadModels({
    log: base.log,
    readModels: base.config.readModels,
    runs: base.placement.runsReadModel,
    open: readModelFiles(base.cwd, base.logLocation),
    warn: base.warn,
  });
  base.defer(() => readModels.stop());
  await readModels.start();
  return readModels;
}

export function readModelFiles(
  cwd: string,
  log: LogLocation,
): (def: ReadModel, name: string) => ReadModelDatabase {
  const opened = new Map<string, string>();
  return (def, name) => {
    if (!isSqliteReadModel(def)) {
      throw new ConfigError(
        `Read model "${name}" is a ${def.database} read model, which this platform does not run.`,
      );
    }
    const file = resolve(cwd, def.file);
    if (log.kind === "sqlite" && log.file === file) {
      throw new ConfigError(
        `Read model "${name}" uses the log's file. A read model needs a file of its own.`,
      );
    }
    const other = opened.get(file);
    if (other !== undefined) {
      throw new ConfigError(
        `Read models "${other}" and "${name}" both use "${def.file}". One file holds one read model.`,
      );
    }
    opened.set(file, name);
    mkdirSync(dirname(file), { recursive: true });
    return new SqliteReadModelDatabase(new NodeSqlite(file));
  };
}
