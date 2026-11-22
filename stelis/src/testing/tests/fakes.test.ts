import { Readable } from "node:stream";
import { describe, expect, test } from "vite-plus/test";
import { FakeProcessHost } from "../fake-process-host.js";
import { MemoryAttachmentStore } from "../memory-attachment-store.js";

const spec = (command: string) => ({ label: "run", command, vars: {} });

describe("FakeProcessHost", () => {
  test("records each spawn and respawn and exits them as scripted", async () => {
    const processes = new FakeProcessHost((process) =>
      process.command === "fail" ? 1 : undefined,
    );
    const handle = processes.spawn(spec("serve"));
    expect(() => handle.respawn(spec("again"))).toThrow(/still running/);
    processes.processes[0]!.write("ready\r\n");
    expect(handle.scrollback()).toEqual(["ready\r\n"]);
    handle.kill("SIGTERM");
    expect(await handle.exited).toBe(143);
    expect(await handle.respawn(spec("fail"))).toBe(1);
    expect(processes.specs.map((process) => process.command)).toEqual([
      "serve",
      "fail",
    ]);
  });

  test("a script that throws refuses the spawn synchronously", () => {
    const processes = new FakeProcessHost(() => {
      throw new Error("no PTY");
    });
    expect(() => processes.spawn(spec("serve"))).toThrow("no PTY");
  });
});

describe("MemoryAttachmentStore", () => {
  const source = (text: string) => ({
    filename: "a.txt",
    open: async () => Readable.from([Buffer.from(text)]),
  });

  test("keeps every file or none, under the configured limits", async () => {
    const store = new MemoryAttachmentStore({ maxFiles: 2, maxFileSize: 4 });
    await expect(
      store.write([source("ok"), source("12345")]),
    ).rejects.toMatchObject({
      tooLarge: true,
    });
    await expect(
      store.write([source("a"), source("b"), source("c")]),
    ).rejects.toMatchObject({
      tooLarge: true,
    });
    expect(store.files.size).toBe(0);
    const [file] = await store.write([source("good")]);
    expect(store.text(file!.attachmentId)).toBe("good");
    await store.sweep([]);
    expect(store.files.size).toBe(0);
  });
});
