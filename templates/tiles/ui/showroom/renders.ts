import { repliesToLastAsk, type Room } from "../shop/room.ts";

export interface Render {
  id: string;
  before?: string;
  after: string;
}

export function rendersOf(room: Room | undefined, url: (attachmentId: string) => string): Render[] {
  const renders: Render[] = [];
  let before: string | undefined;
  for (const message of room?.messages ?? []) {
    const file = message.files[0];
    if (message.from === "client") {
      if (file) before = url(file.attachmentId);
    } else if (file) {
      renders.push({ id: message.id, before, after: url(file.attachmentId) });
    }
  }
  return renders;
}

export function waiting(room: Room | undefined): boolean {
  return !!room && !room.failed && repliesToLastAsk(room)?.length === 0;
}

export function refusal(room: Room | undefined): string | undefined {
  const reply = room && repliesToLastAsk(room)?.at(-1);
  return reply && reply.files.length === 0 ? reply.text : undefined;
}
