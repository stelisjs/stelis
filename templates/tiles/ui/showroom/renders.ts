import type { Room, RoomMessage } from "../shop/room.ts";

export interface Render {
  id: string;
  before?: string;
  after: string;
  caption?: string;
}

export function rendersOf(room: Room | undefined, url: (attachmentId: string) => string): Render[] {
  const renders: Render[] = [];
  let before: string | undefined;
  let latest: Render | undefined;
  for (const message of room?.messages ?? []) {
    const file = message.files[0];
    if (message.from === "client") {
      if (file) before = url(file.attachmentId);
      latest = undefined;
    } else if (file) {
      latest = { id: message.id, before, after: url(file.attachmentId) };
      renders.push(latest);
    } else if (latest && latest.caption === undefined) {
      latest.caption = message.text;
    }
  }
  return renders;
}

function repliesToLastAsk(room: Room): RoomMessage[] | undefined {
  const asked = room.messages.findLastIndex((message) => message.from === "client");
  return asked < 0 ? undefined : room.messages.slice(asked + 1);
}

export function waiting(room: Room | undefined): boolean {
  const replies = room && repliesToLastAsk(room);
  if (!room || !replies || room.failed) return false;
  if (replies.some((reply) => reply.files.length > 0)) return false;
  return room.running.length > 0 || replies.length === 0;
}

export function refusal(room: Room | undefined): string | undefined {
  const replies = room && repliesToLastAsk(room);
  if (!replies || replies.some((reply) => reply.files.length > 0)) return undefined;
  return replies.at(-1)?.text;
}
