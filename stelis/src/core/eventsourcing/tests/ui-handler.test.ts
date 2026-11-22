import { describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { command, uiCommand } from "../definitions/command.js";
import { uiEvent } from "../definitions/event.js";
import {
  defineUiHandler,
  uiHandlers,
  type UiHandlerContext,
} from "../definitions/ui-handler.js";

const SelectNote = uiCommand("SelectNote", z.object({ noteId: z.string() }));
const ClearSelection = uiCommand("ClearSelection", z.object({}));
const SummarizeNotes = command(
  "SummarizeNotes",
  z.object({ scope: z.string() }),
);
const NoteSelected = uiEvent("NoteSelected", z.object({ noteId: z.string() }));

const selectNote = defineUiHandler({
  trigger: SelectNote,
  handler: async ({ payload }, { emit }) => {
    await emit(NoteSelected.create({ noteId: payload.noteId }));
  },
});

const clearSelection = defineUiHandler({
  trigger: ClearSelection,
  handler: async (_, { sendCommand }) => {
    await sendCommand(SummarizeNotes.create({ scope: "none" }));
  },
});

function context(): UiHandlerContext & { emitted: unknown[]; sent: unknown[] } {
  const emitted: unknown[] = [];
  const sent: unknown[] = [];
  return {
    emitted,
    sent,
    emit: async (event) => {
      emitted.push(event);
    },
    sendCommand: vi.fn(async (command: unknown) => {
      sent.push(command);
      return {} as never;
    }) as unknown as UiHandlerContext["sendCommand"],
    query: vi.fn(),
  };
}

describe("uiHandlers()", () => {
  test("runs the handler for its trigger with the typed payload", async () => {
    const ctx = context();
    const handled = await uiHandlers([selectNote]).dispatch(
      SelectNote.create({ noteId: "n-1" }),
      ctx,
    );
    expect(handled).toBe(true);
    expect(ctx.emitted).toEqual([
      { type: "NoteSelected", payload: { noteId: "n-1" } },
    ]);
  });

  test("lets a handler forward a command to the server", async () => {
    const ctx = context();
    await uiHandlers([clearSelection]).dispatch(ClearSelection.create({}), ctx);
    expect(ctx.sent).toEqual([
      { kind: "command", type: "SummarizeNotes", payload: { scope: "none" } },
    ]);
  });

  test("leaves a command it does not own to the caller", async () => {
    const ctx = context();
    const handled = await uiHandlers([selectNote]).dispatch(
      SummarizeNotes.create({ scope: "all" }),
      ctx,
    );
    expect(handled).toBe(false);
    expect(ctx.emitted).toEqual([]);
  });

  test("surfaces a handler's throw to the dispatcher", async () => {
    const failing = defineUiHandler({
      trigger: SelectNote,
      handler: async () => {
        throw new Error("No such note.");
      },
    });
    await expect(
      uiHandlers([failing]).dispatch(
        SelectNote.create({ noteId: "n-1" }),
        context(),
      ),
    ).rejects.toThrow("No such note.");
  });

  test("refuses two handlers for one UI command", () => {
    expect(() => uiHandlers([selectNote, selectNote])).toThrow(
      'UI command "SelectNote" has two handlers.',
    );
  });

  test("given the commands record, refuses a UI command without a handler", () => {
    const commands = { SelectNote, ClearSelection, SummarizeNotes };
    expect(() => uiHandlers([selectNote], commands)).toThrow(
      'UI command "ClearSelection" has no handler.',
    );
    expect(() =>
      uiHandlers([selectNote, clearSelection], commands),
    ).not.toThrow();
  });
});
