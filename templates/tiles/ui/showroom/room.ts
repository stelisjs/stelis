import {
  BOT_SESSION_RUN_TYPE,
  ChatMessageReceived,
  ChatMessageSent,
  ChatToolStarted,
  eventUnion,
  RunFailed,
  RunStarted,
  RunSucceeded,
  type Attachment,
} from "stelisjs/events";
import type { z } from "zod";
import { GenerateImage } from "../../commands/commands.ts";
import type { ListedTile } from "../../projections/catalogue.ts";
import { VISUALISER, type Finish } from "../../events/schema.ts";
import { FINISH_NAMES } from "../../domain/labels.ts";
import type { Layout, Shape } from "./shapes.ts";

export const RoomEvent = eventUnion(
  ChatMessageReceived,
  ChatMessageSent,
  ChatToolStarted,
  RunStarted,
  RunSucceeded,
  RunFailed,
);
export type RoomEvent = z.infer<typeof RoomEvent>;

export interface Choice {
  tile: ListedTile;
  colours: string[];
  finish: Finish;
  shape?: Shape;
  layout?: Layout;
}

export function request({ tile, colours, finish, shape, layout }: Choice, note = ""): string {
  return [
    `Pločica: ${tile.name} (${tile.tileId})`,
    `Boje: ${colours.join(", ")}`,
    `Završna obrada: ${FINISH_NAMES[finish]}`,
    ...(layout && shape && shape.layouts.length > 1 ? [`Slaganje: ${layout.name}`] : []),
    ...(shape?.motifs.length && colours.length > 1
      ? ["Prva boja je podloga, ostale su motiv."]
      : []),
    ...(note.trim() ? [`Napomena: ${note.trim()}`] : []),
  ].join("\n");
}

export interface RoomMessage {
  id: string;
  from: "client" | "studio";
  text: string;
  files: Attachment[];
}

export interface Room {
  messages: RoomMessage[];
  running: string[];
  generating: boolean;
  failed: boolean;
}

export type Rooms = Record<string, Room>;

export function repliesToLastAsk(room: Room): RoomMessage[] | undefined {
  const asked = room.messages.findLastIndex((message) => message.from === "client");
  return asked < 0 ? undefined : room.messages.slice(asked + 1);
}

function update(rooms: Rooms, chatId: string, change: (room: Room) => Partial<Room>): Rooms {
  const room = rooms[chatId];
  return room ? { ...rooms, [chatId]: { ...room, ...change(room) } } : rooms;
}

export function reduceRooms(rooms: Rooms, event: RoomEvent): Rooms {
  switch (event.type) {
    case "stelis.ChatMessageReceived": {
      const { bot, chatId, messageId, content, attachments = [] } = event.payload;
      if (bot !== VISUALISER) return rooms;
      const room = rooms[chatId] ?? { messages: [], running: [], generating: false, failed: false };
      return {
        ...rooms,
        [chatId]: {
          ...room,
          generating: false,
          failed: false,
          messages: [
            ...room.messages,
            { id: messageId, from: "client", text: content, files: attachments },
          ],
        },
      };
    }
    case "stelis.ChatMessageSent": {
      const { chatId, messageId, content, notice, attachments = [] } = event.payload;
      if (notice) return rooms;
      return update(rooms, chatId, (room) => ({
        generating: false,
        failed: false,
        messages: [
          ...room.messages,
          { id: messageId, from: "studio", text: content, files: attachments },
        ],
      }));
    }
    case "stelis.ChatToolStarted": {
      const { chatId, tool } = event.payload;
      return tool === GenerateImage.name
        ? update(rooms, chatId, () => ({ generating: true }))
        : rooms;
    }
    case "stelis.RunStarted": {
      const { runType, runId, input } = event.payload;
      const chatId = input["chatId"];
      const room = typeof chatId === "string" ? rooms[chatId] : undefined;
      return runType === BOT_SESSION_RUN_TYPE && room
        ? { ...rooms, [chatId as string]: { ...room, running: [...room.running, runId] } }
        : rooms;
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId } = event.payload;
      const entry = Object.entries(rooms).find(([, room]) => room.running.includes(runId));
      if (!entry) return rooms;
      const [chatId, room] = entry;
      return {
        ...rooms,
        [chatId]: {
          ...room,
          running: room.running.filter((id) => id !== runId),
          failed:
            event.type === "stelis.RunFailed" ||
            (!room.generating && repliesToLastAsk(room)?.length === 0),
        },
      };
    }
  }
}
