import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { EventStore } from "../../event-store/event-store.js";
import { orchidEvents, CodeCheckpointed } from "../../orchidEvents.js";
import { PipelineRouter } from "../../pipelines/pipeline-router.js";
import {
  bindTasks,
  buildTaskRegistry,
  installRuntime,
  uninstallRuntime,
} from "../../pipelines/runtime.js";
import { createOrchidServer, type OrchidServer } from "../../server/server.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { TaskService } from "../../tasks/task-service.js";
import { task } from "../../tasks/task.js";
import { CHANGES_DIR } from "../checkpoint-store.js";
import { CheckpointService, SKIP_BINARY, SKIP_TOO_LARGE } from "../checkpoint-service.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid";

const pool = new Pool({ connectionString });

const Rebased = event("Rebased", z.object({ owner: z.string() }));
const RebaseFailed = event("RebaseFailed", z.object({ owner: z.string() }));
const rebase = task({
  input: z.object({ owner: z.string() }),
  onSuccess: Rebased,
  onFail: RebaseFailed,
  prompt: ({ input }) => `Rebase ${input.owner}.`,
});

const registry = buildEventRegistry({ ...orchidEvents, Rebased, RebaseFailed });
const taskRegistry = buildTaskRegistry({ rebase });
const tasks = bindTasks({ rebase }, { origin: "test" });

// Small enough that a test can exceed it without shipping a megabyte.
const MAX_FILE_BYTES = 64;
const MAX_REQUEST_BYTES = 4096;

let schema: string;
let projectRoot: string;
let log: EventLog;
let taskBoard: TaskBoard;
let pipelineRouter: PipelineRouter;
let server: OrchidServer;
let base: string;
let counter = 0;

beforeEach(async () => {
  schema = `test_chk_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry });
  taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  pipelineRouter = new PipelineRouter({ log, pipelines: [] });
  await pipelineRouter.start();
  installRuntime({ log, registry: taskRegistry });
  projectRoot = mkdtempSync(join(tmpdir(), "orchid-project-"));
  server = createOrchidServer({
    log,
    events: registry,
    pipelineRouter,
    taskService: new TaskService({ log, taskBoard, taskRegistry }),
    checkpoints: new CheckpointService({
      log,
      taskBoard,
      projectRoot,
      maxFileBytes: MAX_FILE_BYTES,
      maxRequestBytes: MAX_REQUEST_BYTES,
    }),
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  uninstallRuntime();
  pipelineRouter.stop();
  taskBoard.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

interface Upload {
  fields?: Record<string, string>;
  files?: Record<string, string | Buffer>;
}

// A hand-built multipart body: the request has to go over the wire exactly as
// the CLI will send it, so nothing here uses the parser under test.
function multipart(upload: Upload): { body: Buffer; contentType: string } {
  const boundary = "----orchidcheckpoint";
  const chunks: Buffer[] = [];
  const part = (name: string, value: string | Buffer, filename?: string) => {
    const disposition = filename === undefined ? "" : `; filename="${filename}"`;
    chunks.push(
      Buffer.from(
        `--${boundary}\r\ncontent-disposition: form-data; name="${name}"${disposition}\r\n\r\n`,
      ),
      Buffer.from(value),
      Buffer.from("\r\n"),
    );
  };
  for (const [name, value] of Object.entries(upload.fields ?? {})) part(name, value);
  for (const [name, value] of Object.entries(upload.files ?? {})) {
    part(name, value, name.slice(name.indexOf(":") + 1));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function checkpoint(taskId: string, upload: Upload): Promise<Response> {
  const { body, contentType } = multipart(upload);
  return fetch(`${base}/api/tasks/${taskId}/checkpoint`, {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
}

async function dispatched(): Promise<string> {
  const { taskId } = await tasks.rebase({ owner: "acme" });
  return taskId;
}

const PIPELINE_ID = "pipeline-1";

// A dispatch the way a live pipeline instance makes one, so the task carries the
// routing address a checkpoint of it must not inherit.
const pipelineTasks = bindTasks({ rebase }, { origin: "test", pipelineId: PIPELINE_ID });

async function checkpointEvents(): Promise<Envelope<z.infer<typeof CodeCheckpointed.schema>>[]> {
  const events = [];
  for await (const e of log.read({ types: [CodeCheckpointed.name] })) {
    if (CodeCheckpointed.is(e)) events.push(e);
  }
  return events;
}

function ref(files: { path: string }[], path: string) {
  return files.find((f) => f.path === path) as {
    path: string;
    status: string;
    before?: string;
    after?: string;
    skipped?: { reason: string };
  };
}

describe("POST /api/tasks/:id/checkpoint", () => {
  test("stores claim-phase contents and records refs to them", async () => {
    const taskId = await dispatched();
    const readme = "# orchid\n";
    const source = "export const x = 1;\n";

    const res = await checkpoint(taskId, {
      fields: {
        phase: "claim",
        baseSha: "abc123",
        files: JSON.stringify([
          { path: "README.md", status: "modified" },
          { path: "src/x.ts", status: "untracked" },
        ]),
      },
      files: { "before:README.md": readme, "before:src/x.ts": source },
    });
    expect(res.status).toBe(200);

    const [checkpointed] = await checkpointEvents();
    expect(checkpointed!.payload.phase).toBe("claim");
    expect(checkpointed!.payload.baseSha).toBe("abc123");
    expect(checkpointed!.taskId).toBe(taskId);

    const files = checkpointed!.payload.files;
    expect(ref(files, "README.md")).toEqual({
      path: "README.md",
      status: "modified",
      before: `/changes/${taskId}/claim/before/README.md`,
    });
    expect(ref(files, "src/x.ts").status).toBe("untracked");
    // Refs, never contents: no file's text appears anywhere in the event.
    expect(JSON.stringify(checkpointed!.payload)).not.toContain("export const x");

    for (const [path, contents] of [
      ["README.md", readme],
      ["src/x.ts", source],
    ]) {
      const served = await fetch(`${base}${ref(files, path!).before}`);
      expect(served.status).toBe(200);
      expect(await served.text()).toBe(contents);
    }
  });

  test("chains causation to the lifecycle event the CLI names", async () => {
    const taskId = await pipelineTasks.rebase({ owner: "acme" }).then((d) => d.taskId);
    const claim = await fetch(`${base}/api/tasks/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId }),
    });
    expect(claim.status).toBe(200);
    const claimed = (await history()).find((e) => e.type === "orchid.TaskClaimed")!;

    await checkpoint(taskId, {
      fields: { phase: "claim", baseSha: "abc123", causationId: claimed.id },
      files: { "before:x.ts": "x\n" },
    });

    const [checkpointed] = await checkpointEvents();
    expect(checkpointed!.causationId).toBe(claimed.id);
    expect(checkpointed!.correlationId).toBe(claimed.correlationId);
    // Lineage, but no routing: an event carrying a `pipelineId` is delivered into
    // that instance's machine, and an observation is nothing for a machine to act
    // on — nor may it stand in as the causation of what the instance does next.
    expect(claimed.pipelineId).toBe(PIPELINE_ID);
    expect(checkpointed!.pipelineId).toBeUndefined();
  });

  test("lands the commits list on a success-phase checkpoint", async () => {
    const taskId = await dispatched();
    const commits = [{ sha: "def456", message: "rebase onto main", files: ["src/x.ts"] }];

    const res = await checkpoint(taskId, {
      fields: {
        phase: "success",
        baseSha: "abc123",
        commits: JSON.stringify(commits),
        files: JSON.stringify([{ path: "src/x.ts", status: "modified" }]),
      },
      files: { "before:src/x.ts": "one\n", "after:src/x.ts": "two\n" },
    });
    expect(res.status).toBe(200);

    const [checkpointed] = await checkpointEvents();
    expect(checkpointed!.payload.commits).toEqual(commits);
    expect(ref(checkpointed!.payload.files, "src/x.ts")).toEqual({
      path: "src/x.ts",
      status: "modified",
      before: `/changes/${taskId}/success/before/src/x.ts`,
      after: `/changes/${taskId}/success/after/src/x.ts`,
    });
  });

  test("leaves an earlier phase's contents where its event points", async () => {
    const taskId = await dispatched();
    const upload = (phase: string, contents: string) =>
      checkpoint(taskId, {
        fields: { phase, baseSha: "abc123" },
        files: { "before:src/x.ts": contents },
      });

    expect((await upload("claim", "working tree\n")).status).toBe(200);
    expect((await upload("success", "base\n")).status).toBe(200);

    const [claimed, succeeded] = await checkpointEvents();
    const claimRef = ref(claimed!.payload.files, "src/x.ts").before!;
    expect(claimRef).not.toBe(ref(succeeded!.payload.files, "src/x.ts").before);
    expect(await (await fetch(`${base}${claimRef}`)).text()).toBe("working tree\n");
  });

  test("rejects commits on a claim-phase checkpoint", async () => {
    const res = await checkpoint(await dispatched(), {
      fields: { phase: "claim", baseSha: "abc123", commits: "[]" },
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_checkpoint");
  });

  test("skips oversized and binary files, storing the rest", async () => {
    const taskId = await dispatched();
    const big = "x".repeat(MAX_FILE_BYTES + 1);

    await checkpoint(taskId, {
      fields: {
        phase: "success",
        baseSha: "abc123",
        files: JSON.stringify([
          { path: "big.txt", status: "modified" },
          { path: "logo.png", status: "added" },
          { path: "small.ts", status: "modified" },
        ]),
      },
      files: {
        "before:big.txt": big,
        "after:big.txt": big,
        "after:logo.png": Buffer.from([0x89, 0x50, 0x00, 0x0d]),
        "before:small.ts": "one\n",
        "after:small.ts": "two\n",
      },
    });

    const files = (await checkpointEvents())[0]!.payload.files;
    expect(ref(files, "big.txt")).toEqual({
      path: "big.txt",
      status: "modified",
      skipped: { reason: SKIP_TOO_LARGE },
    });
    expect(ref(files, "logo.png").skipped).toEqual({ reason: SKIP_BINARY });
    expect(ref(files, "small.ts").after).toBe(`/changes/${taskId}/success/after/small.ts`);

    const stored = join(projectRoot, CHANGES_DIR, taskId, "success");
    expect(existsSync(join(stored, "after", "small.ts"))).toBe(true);
    expect(existsSync(join(stored, "before", "big.txt"))).toBe(false);
    expect(existsSync(join(stored, "after", "logo.png"))).toBe(false);
    expect(await (await fetch(`${base}${ref(files, "small.ts").after}`)).text()).toBe("two\n");
  });

  test("does not store the readable side of a file whose other side was skipped", async () => {
    const taskId = await dispatched();
    await checkpoint(taskId, {
      fields: { phase: "success", baseSha: "abc123" },
      files: { "before:x.ts": "one\n", "after:x.ts": "x".repeat(MAX_FILE_BYTES + 1) },
    });

    const files = (await checkpointEvents())[0]!.payload.files;
    expect(ref(files, "x.ts")).toEqual({
      path: "x.ts",
      status: "modified",
      skipped: { reason: SKIP_TOO_LARGE },
    });
    expect(existsSync(join(projectRoot, CHANGES_DIR, taskId))).toBe(false);
  });

  test.each(["before:../escape.ts", "before:/etc/passwd", "before:a/../../escape.ts"])(
    "rejects %j and writes nothing",
    async (name) => {
      const taskId = await dispatched();
      const res = await checkpoint(taskId, {
        fields: { phase: "claim", baseSha: "abc123" },
        files: { "before:kept.ts": "kept\n", [name]: "escaped\n" },
      });

      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("invalid_path");
      expect(await checkpointEvents()).toEqual([]);
      expect(readdirSync(projectRoot)).toEqual([]);
    },
  );

  test("rejects a `..` path stated in the files field", async () => {
    const res = await checkpoint(await dispatched(), {
      fields: {
        phase: "claim",
        baseSha: "abc123",
        files: JSON.stringify([{ path: "../escape.ts", status: "modified" }]),
      },
    });
    expect(res.status).toBe(400);
    expect(readdirSync(projectRoot)).toEqual([]);
  });

  test("404s for an unknown task", async () => {
    const res = await checkpoint("t-nope", { fields: { phase: "claim", baseSha: "abc123" } });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("unknown_task");
  });

  test("refuses a claim checkpoint for a terminal task but allows a fail one", async () => {
    const taskId = await dispatched();
    await fetch(`${base}/api/tasks/${taskId}/fail`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: {} }),
    });

    const claim = await checkpoint(taskId, { fields: { phase: "claim", baseSha: "abc123" } });
    expect(claim.status).toBe(409);

    const failed = await checkpoint(taskId, {
      fields: { phase: "fail", baseSha: "abc123" },
      files: { "before:x.ts": "one\n" },
    });
    expect(failed.status).toBe(200);
    expect((await checkpointEvents())[0]!.payload.phase).toBe("fail");
  });

  test("rejects a part whose prefix names no side rather than dropping its contents", async () => {
    const res = await checkpoint(await dispatched(), {
      fields: {
        phase: "claim",
        baseSha: "abc123",
        files: JSON.stringify([{ path: "src/x.ts", status: "modified" }]),
      },
      files: { "Before:src/x.ts": "export const x = 1;\n" },
    });

    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_checkpoint");
    expect(await checkpointEvents()).toEqual([]);
    expect(readdirSync(projectRoot)).toEqual([]);
  });

  test("rejects a request over the whole-request ceiling, skipped files included", async () => {
    const taskId = await dispatched();
    // Each file is skipped as too large, so nothing here counts against the
    // stored-bytes cap — only the request ceiling stands between the server and
    // reading the lot.
    const files = Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [`before:f${i}.ts`, "x".repeat(MAX_FILE_BYTES * 10)]),
    );
    const res = await checkpoint(taskId, {
      fields: { phase: "claim", baseSha: "abc123" },
      files,
    });

    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe("checkpoint_too_large");
    expect(await checkpointEvents()).toEqual([]);
    expect(readdirSync(projectRoot)).toEqual([]);
  });

  test("rejects a body that is not multipart", async () => {
    const res = await fetch(`${base}/api/tasks/${await dispatched()}/checkpoint`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_multipart");
  });
});

describe("GET /changes/...", () => {
  test("serves stored contents byte-identical with a best-effort type", async () => {
    const taskId = await dispatched();
    await checkpoint(taskId, {
      fields: { phase: "claim", baseSha: "abc123" },
      files: { "before:pkg/data.json": '{"a":1}\n', "before:pkg/x.ts": "const x = 1;\n" },
    });

    const json = await fetch(`${base}/changes/${taskId}/claim/before/pkg/data.json`);
    expect(json.headers.get("content-type")).toBe("application/json");
    expect(json.headers.get("cache-control")).toBe("no-cache");
    expect(await json.text()).toBe('{"a":1}\n');

    const source = await fetch(`${base}/changes/${taskId}/claim/before/pkg/x.ts`);
    expect(source.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await source.text()).toBe("const x = 1;\n");
  });

  test("404s for an unstored path, a bad phase and a bad side", async () => {
    const taskId = await dispatched();
    expect((await fetch(`${base}/changes/${taskId}/claim/before/missing.ts`)).status).toBe(404);
    expect((await fetch(`${base}/changes/${taskId}/someday/before/x.ts`)).status).toBe(404);
    expect((await fetch(`${base}/changes/${taskId}/claim/sideways/x.ts`)).status).toBe(404);
  });

  test("refuses a traversing path", async () => {
    const res = await fetch(`${base}/changes/t-1/claim/before/..%2F..%2Fconfig.ts`);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_path");
  });
});

async function history(): Promise<Envelope[]> {
  const events: Envelope[] = [];
  for await (const e of log.read()) events.push(e);
  return events;
}
