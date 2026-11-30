import { reason } from "../../../shared/reason.js";
import type { Envelope } from "../definitions/event.js";
import {
  readModelHash,
  type ReadModel,
  type ReadModelReader,
  type ReadModelRecord,
} from "../definitions/read-model.js";
import {
  ReadModelNotHere,
  UnknownReadModel,
} from "../errors/read-model-errors.js";
import type {
  ReadModelDatabase,
  ReadModelPosition,
} from "../ports/read-model-database.js";
import type { EventLog } from "./event-log.js";

export interface ReadModelsOptions {
  log: EventLog;
  readModels: ReadModelRecord;
  runs?: (name: string) => boolean;
  open(def: ReadModel, name: string): ReadModelDatabase;
  warn?(message: string): void;
  batchSize?: number;
}

interface Running {
  name: string;
  def: ReadModel;
  database: ReadModelDatabase;
  types: string[];
  position: number;
  failure?: { error: unknown };
  pumping: Promise<void>;
  queued: boolean;
}

const DEFAULT_BATCH_SIZE = 1_000;

export function readModelsElsewhere(
  readModels: ReadModelRecord,
): ReadModelReader {
  const names = new Map(
    Object.entries(readModels).map(([name, def]) => [def, name]),
  );
  return (def) => Promise.reject(notHere(names, def));
}

function notHere(names: ReadonlyMap<ReadModel, string>, def: ReadModel): Error {
  const name = names.get(def);
  return name === undefined
    ? new UnknownReadModel()
    : new ReadModelNotHere(name);
}

export class ReadModels {
  readonly #log: EventLog;
  readonly #names = new Map<ReadModel, string>();
  readonly #defs: [string, ReadModel][];
  readonly #runs: (name: string) => boolean;
  readonly #open: (def: ReadModel, name: string) => ReadModelDatabase;
  readonly #warn: (message: string) => void;
  readonly #batchSize: number;
  readonly #running = new Map<ReadModel, Running>();
  #unsubscribe: (() => void) | undefined;
  #stopped = false;

  constructor(options: ReadModelsOptions) {
    this.#log = options.log;
    this.#defs = Object.entries(options.readModels);
    for (const [name, def] of this.#defs) {
      this.#names.set(def, name);
    }
    this.#runs = options.runs ?? (() => true);
    this.#open = options.open;
    this.#warn = options.warn ?? (() => {});
    this.#batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  }

  async start(): Promise<void> {
    for (const [name, def] of this.#defs) {
      if (!this.#runs(name)) {
        continue;
      }
      const model: Running = {
        name,
        def,
        database: this.#open(def, name),
        types: def.events.map((event) => event.name),
        position: 0,
        pumping: Promise.resolve(),
        queued: false,
      };
      model.pumping = this.#prepare(model);
      this.#running.set(def, model);
    }
    const following = [...this.#running.values()];
    this.#unsubscribe = this.#log.subscribe((entry) => {
      if (entry.kind !== "event") {
        return;
      }
      for (const model of following) {
        if (model.types.includes(entry.type)) {
          void this.#pump(model);
        }
      }
    });
    await this.settled();
  }

  async settled(): Promise<void> {
    await Promise.all([...this.#running.values()].map((m) => this.#pump(m)));
  }

  async read<Db>(def: ReadModel<Db>): Promise<Db> {
    const model = this.#running.get(def);
    if (model === undefined) {
      throw notHere(this.#names, def);
    }
    if (model.failure !== undefined) {
      throw model.failure.error;
    }
    return model.database.reader() as Db;
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    const running = [...this.#running.values()];
    this.#running.clear();
    await Promise.all(running.map((model) => model.pumping));
    await Promise.all(running.map((model) => model.database.close()));
  }

  async #prepare(model: Running): Promise<void> {
    const hash = readModelHash(model.def);
    try {
      const stored = await model.database.load();
      if (
        stored !== undefined &&
        stored.hash === hash &&
        (await this.#matchesLog(model, stored))
      ) {
        model.position = stored.position;
        return;
      }
      await model.database.rebuild(model.def.schema, hash);
      model.position = 0;
    } catch (error) {
      this.#fail(model, error, "could not be built");
    }
  }

  async #matchesLog(
    model: Running,
    stored: ReadModelPosition,
  ): Promise<boolean> {
    if (stored.position === 0) {
      return true;
    }
    for await (const entry of this.#log.read({
      fromPosition: stored.position - 1,
      types: model.types,
    })) {
      return entry.position === stored.position && entry.id === stored.eventId;
    }
    return false;
  }

  #pump(model: Running): Promise<void> {
    if (!model.queued) {
      model.queued = true;
      model.pumping = model.pumping.then(() => {
        model.queued = false;
        return this.#drain(model);
      });
    }
    return model.pumping;
  }

  async #drain(model: Running): Promise<void> {
    while (!this.#stopped && model.failure === undefined) {
      const batch: Envelope[] = [];
      try {
        for await (const event of this.#log.read({
          fromPosition: model.position,
          types: model.types,
        })) {
          batch.push(event);
          if (batch.length >= this.#batchSize) {
            break;
          }
        }
      } catch (err) {
        this.#warn(
          `Read model "${model.name}" could not read the log: ${reason(err)}`,
        );
        return;
      }
      if (batch.length === 0) {
        return;
      }
      let current = batch[0]!;
      try {
        await model.database.apply(batch, (event, db) => {
          current = event;
          return model.def.apply(event, db);
        });
      } catch (error) {
        this.#fail(
          model,
          error,
          `stopped at the "${current.type}" event at position ${current.position}`,
        );
        return;
      }
      model.position = batch.at(-1)!.position;
      if (batch.length < this.#batchSize) {
        return;
      }
    }
  }

  #fail(model: Running, error: unknown, what: string): void {
    model.failure = { error };
    this.#warn(`Read model "${model.name}" ${what}: ${reason(error)}`);
  }
}
