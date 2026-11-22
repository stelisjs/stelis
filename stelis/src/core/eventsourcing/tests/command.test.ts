import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../definitions/event.js";
import {
  buildCommandRegistry,
  command,
  uiCommand,
  type CommandDef,
} from "../definitions/command.js";

const SummarizeNotes = command(
  "SummarizeNotes",
  z.object({ scope: z.string() }),
);
const SelectNote = uiCommand("SelectNote", z.object({ noteId: z.string() }));

const envelope = (type: string, kind: "event" | "command"): Envelope => ({
  id: "e-1",
  kind,
  type,
  payload: { scope: "all" },
  correlationId: "e-1",
  origin: "test",
  timestamp: new Date(0),
  position: 1,
  streamId: "$all",
});

describe("command()", () => {
  test("creates a pending command carrying its kind and validated payload", () => {
    expect(SummarizeNotes.kind).toBe("command");
    expect(SummarizeNotes.create({ scope: "all" })).toEqual({
      kind: "command",
      type: "SummarizeNotes",
      payload: { scope: "all" },
    });
    expect(() =>
      SummarizeNotes.create({ scope: 1 as unknown as string }),
    ).toThrow();
  });

  test("narrows an envelope by type", () => {
    expect(SummarizeNotes.is(envelope("SummarizeNotes", "command"))).toBe(true);
    expect(SummarizeNotes.is(envelope("Other", "command"))).toBe(false);
  });

  test("refuses the reserved namespace", () => {
    expect(() => command("stelis.Anything", z.object({}))).toThrow(/reserved/);
  });
});

describe("buildCommandRegistry", () => {
  test("keys definitions by name", () => {
    const registry = buildCommandRegistry({ SummarizeNotes });
    expect(registry.get("SummarizeNotes")).toBe(SummarizeNotes);
  });

  test("refuses a value that is not a command definition", () => {
    expect(() =>
      buildCommandRegistry({
        Tick: event("Tick", z.object({})) as unknown as CommandDef,
      }),
    ).toThrow(/not a command definition/);
  });

  test("refuses two exports sharing a name", () => {
    const twin = command("SummarizeNotes", z.object({}));
    expect(() => buildCommandRegistry({ SummarizeNotes, twin })).toThrow(
      /Duplicate command name "SummarizeNotes"/,
    );
  });

  test("buildEventRegistry names a command handed to it as such", () => {
    expect(() =>
      buildEventRegistry({
        SummarizeNotes: SummarizeNotes as unknown as ReturnType<typeof event>,
      }),
    ).toThrow(/is a command definition/);
  });

  test("skips UI command definitions", () => {
    const registry = buildCommandRegistry({ SummarizeNotes, SelectNote });
    expect([...registry.keys()]).toEqual(["SummarizeNotes"]);
  });
});

describe("uiCommand()", () => {
  test("creates a pending command the store can dispatch, without an envelope matcher", () => {
    expect(SelectNote.kind).toBe("uiCommand");
    expect(SelectNote.create({ noteId: "n1" })).toEqual({
      kind: "command",
      type: "SelectNote",
      payload: { noteId: "n1" },
    });
    expect("is" in SelectNote).toBe(false);
  });
});

test("imports only zod, the event module and the send scope at runtime, so it bundles into a browser", async () => {
  const source = await readFile(
    fileURLToPath(new URL("../definitions/command.ts", import.meta.url)),
    "utf8",
  );
  const specifiers = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  expect(specifiers).toEqual([
    "zod",
    "./event.js",
    "../services/send-scope.js",
  ]);
  expect(source).toMatch(/import type \{ z \} from "zod"/);
  const scope = await readFile(
    fileURLToPath(new URL("../services/send-scope.ts", import.meta.url)),
    "utf8",
  );
  expect(scope.match(/^import (?!type ).*/gm)).toBeNull();
});
