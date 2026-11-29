import { useState } from "react";
import { reason, useStelisClient } from "stelisjs/react";
import { RequestVisualisation } from "../../commands/commands.ts";
import type { PlocicaUKatalogu } from "../../projections/catalogue.ts";
import { ofEnquiry } from "../../projections/visualisations.ts";
import { ACCEPTED, fileOf, samplePhoto, type Photo } from "./photo.ts";
import { rendersOf, type Render } from "./renders.ts";
import { request, type Choice } from "./room.ts";
import { useStore } from "./store.ts";
import { openRoom, upload } from "./visualise.ts";
import { clientId } from "./visitor.ts";

export interface Visualiser {
  photo: Photo;
  render?: Render;
  renders: Render[];
  busy: boolean;
  since?: number;
  notice?: string;
  choosePhoto: (file: File) => void;
  select: (renderId: string) => void;
  visualise: (choice: Choice) => Promise<void>;
}

export function useVisualiser(enquiryId: string): Visualiser {
  const client = useStelisClient();
  const all = useStore((state) => state.visualisations);
  const [photo, setPhoto] = useState<Photo>(samplePhoto);
  const [selected, setSelected] = useState<string>();
  const [sending, setSending] = useState<number>();
  const [error, setError] = useState<string>();

  const asked = ofEnquiry(all, enquiryId);
  const latest = asked.at(-1);
  const pending = latest?.status === "pending" ? latest : undefined;
  const url = (channelId: string, attachmentId: string) =>
    `${client.url}/api/channels/${channelId}/attachments/${attachmentId}`;
  const renders = rendersOf(asked, url);
  const fresh = !!photo.file && !photo.sent;
  const render =
    renders.find((option) => option.id === selected) ??
    (fresh ? undefined : renders.at(-1));
  const busy = sending !== undefined || !!pending;
  const since = pending ? Date.parse(pending.requestedAt) : sending;
  const notice =
    error ?? (busy || latest?.status !== "failed" ? undefined : latest.reason);

  const choosePhoto = (file: File) => {
    if (!ACCEPTED.includes(file.type)) {
      setError("Pošaljite fotografiju u formatu JPG, PNG ili WebP.");
      return;
    }
    if (photo.file) {
      URL.revokeObjectURL(photo.url);
    }
    setPhoto({ file, url: URL.createObjectURL(file), sent: false });
    setSelected(undefined);
    setError(undefined);
  };

  const visualise = async (choice: Choice) => {
    setSending(Date.now());
    setError(undefined);
    setSelected(undefined);
    try {
      const channelId = latest?.channelId ?? (await openRoom(client));
      const uploading = fresh || renders.length === 0;
      const { status, reason: why } = await client.send(
        RequestVisualisation.create({
          enquiryId,
          clientId: clientId(),
          channelId,
          tileId: choice.tile.plocicaId,
          colours: choice.colours,
          finish: choice.finish,
          layout:
            choice.shape && choice.shape.layouts.length > 1
              ? choice.layout?.name
              : undefined,
          message: request(choice),
          photo: uploading
            ? await upload(client.url, await fileOf(photo))
            : undefined,
        }),
      );
      if (status !== "done") {
        throw new Error(why ?? status);
      }
      setPhoto({ ...photo, sent: true });
    } catch (err) {
      setError(reason(err));
    } finally {
      setSending(undefined);
    }
  };

  return {
    photo,
    render,
    renders,
    busy,
    since,
    notice,
    choosePhoto,
    select: setSelected,
    visualise,
  };
}

export const visualiseLabel = (tile: PlocicaUKatalogu | undefined) =>
  tile ? "Generiraj sliku" : "Najprije odaberite oblik";
