import { useState } from "react";
import { reason, useStelisClient } from "stelisjs/react";
import { VISUALISATION_FAILED } from "../../events/schema.ts";
import type { ListedTile } from "../../projections/catalogue.ts";
import { ACCEPTED, fileOf, SAMPLE, samplePhoto, type Photo } from "./photo.ts";
import { refusal, rendersOf, waiting, type Render } from "./renders.ts";
import { request, type Choice } from "./room.ts";
import { useStore } from "./store.ts";
import { ask, openRoom } from "./visualise.ts";

export interface Visualiser {
  photo: Photo;
  render?: Render;
  renders: Render[];
  busy: boolean;
  notice?: string;
  choosePhoto: (file: File) => void;
  select: (renderId: string) => void;
  visualise: (choice: Choice) => Promise<void>;
}

export function useVisualiser(): Visualiser {
  const client = useStelisClient();
  const [photo, setPhoto] = useState<Photo>(samplePhoto);
  const [chatId, setChatId] = useState<string>();
  const room = useStore((state) => (chatId ? state.rooms[chatId] : undefined));
  const [selected, setSelected] = useState<string>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();

  const url = (attachmentId: string) =>
    `${client.url}/api/chats/${chatId}/attachments/${attachmentId}`;
  const renders = rendersOf(room, url);
  const render =
    renders.find((option) => option.id === selected) ??
    (photo.sent ? renders.at(-1) : photo.file ? undefined : SAMPLE);
  const busy = sending || waiting(room);
  const notice =
    error ??
    (busy ? undefined : (refusal(room) ?? (room?.failed ? VISUALISATION_FAILED : undefined)));

  const choosePhoto = (file: File) => {
    if (!ACCEPTED.includes(file.type)) {
      setError("Pošaljite fotografiju u formatu JPG, PNG ili WebP.");
      return;
    }
    if (photo.file) URL.revokeObjectURL(photo.url);
    setPhoto({ file, url: URL.createObjectURL(file), sent: false });
    setSelected(undefined);
    setError(undefined);
  };

  const visualise = async (choice: Choice) => {
    setSending(true);
    setError(undefined);
    setSelected(undefined);
    try {
      const id = chatId ?? (await openRoom(client.url));
      setChatId(id);
      await ask(client.url, id, request(choice), photo.sent ? undefined : await fileOf(photo));
      setPhoto({ ...photo, sent: true });
    } catch (err) {
      setError(reason(err));
    } finally {
      setSending(false);
    }
  };

  return { photo, render, renders, busy, notice, choosePhoto, select: setSelected, visualise };
}

export function visualiseLabel(tile: ListedTile | undefined, { busy, renders }: Visualiser) {
  if (busy) return "Slažemo pločice…";
  if (!tile) return "Odaberite oblik";
  return renders.length > 0 ? "Prikaži s ovim odabirom" : "Prikaži u mom prostoru";
}
