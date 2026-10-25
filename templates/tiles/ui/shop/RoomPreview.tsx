import { useRef, useState, type FormEvent } from "react";
import { reason, useStelisClient } from "stelisjs/react";
import type { ListedTile } from "../../events/projection.ts";
import { VISUALISER, type Finish } from "../../events/schema.ts";
import { FINISH_NAMES } from "./format.ts";
import type { RoomMessage } from "./room.ts";
import type { Layout, Shape } from "./shapes.ts";
import { useStore } from "./store.ts";

interface Choice {
  tile: ListedTile;
  colours: string[];
  finish: Finish;
  shape?: Shape;
  layout?: Layout;
}

function request({ tile, colours, finish, shape, layout }: Choice, note: string): string {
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

function Message({ message, url }: { message: RoomMessage; url: (id: string) => string }) {
  const note = message.text.match(/^Napomena: (.*)$/m)?.[1];
  return message.from === "client" ? (
    <li className="client">
      {message.files.map((file) => (
        <img key={file.attachmentId} src={url(file.attachmentId)} alt="Vaša fotografija" />
      ))}
      <p>{note ?? message.text.match(/^Boje: (.*)$/m)?.[0]}</p>
    </li>
  ) : (
    <li className="studio">
      {message.files.map((file) => (
        <a key={file.attachmentId} href={url(file.attachmentId)} target="_blank" rel="noreferrer">
          <img src={url(file.attachmentId)} alt={message.text} />
        </a>
      ))}
      {message.files.length === 0 && <p>{message.text}</p>}
    </li>
  );
}

export function RoomPreview(choice: Choice) {
  const client = useStelisClient();
  const [chatId, setChatId] = useState<string>();
  const room = useStore((state) => (chatId ? state.rooms[chatId] : undefined));
  const [photo, setPhoto] = useState<File>();
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);

  const post = async <T,>(path: string, body?: FormData): Promise<T> => {
    const response = await fetch(`${client.url}${path}`, { method: "POST", body });
    const json = (await response.json()) as T & { error?: { message: string } };
    if (!response.ok) throw new Error(json.error?.message ?? `${response.status}`);
    return json;
  };
  const url = (attachmentId: string) =>
    `${client.url}/api/chats/${chatId}/attachments/${attachmentId}`;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError(undefined);
    try {
      const id = chatId ?? (await post<{ chatId: string }>(`/api/bots/${VISUALISER}/chats`)).chatId;
      setChatId(id);
      const form = new FormData();
      form.append("content", request(choice, note));
      if (photo) form.append("files", photo);
      await post(`/api/chats/${id}/messages`, form);
      setPhoto(undefined);
      setNote("");
      if (input.current) input.current.value = "";
    } catch (err) {
      setError(reason(err));
    } finally {
      setSending(false);
    }
  };

  const working = sending || (room?.running.length ?? 0) > 0;
  const ready = choice.colours.length > 0 && (photo !== undefined || room !== undefined);

  return (
    <section className="room">
      <h2>Pogledajte pločice u svom prostoru</h2>
      <p className="hint">
        Pošaljite fotografiju kuhinje ili kupaonice, snimljenu ravno prema zidu. Postavit ćemo
        odabrani oblik u odabranim bojama na zid koji je za pločice.
      </p>
      {room && room.messages.length > 0 && (
        <ol className="room-messages" aria-live="polite">
          {room.messages.map((message) => (
            <Message key={message.id} message={message} url={url} />
          ))}
        </ol>
      )}
      {working && <p className="note">Slažemo pločice u vaš prostor, to traje do minute…</p>}
      {room?.failed && !working && (
        <p className="note">Vizualizacija nije uspjela. Pošaljite zahtjev ponovno.</p>
      )}
      {error && <p className="note">{error}</p>}
      <form onSubmit={(event) => void submit(event)}>
        <div className="row">
          <label>
            {room ? "Nova fotografija (po želji)" : "Fotografija prostora"}
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              required={!room}
              onChange={(event) => setPhoto(event.target.files?.[0])}
            />
          </label>
          <label>
            {room ? "Što da promijenimo?" : "Gdje idu pločice? (po želji)"}
            <input
              value={note}
              placeholder={room ? "Samo zid iza štednjaka" : "Zid iznad radne ploče"}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        <button className="quiet" disabled={!ready || working}>
          {choice.colours.length === 0
            ? "Prvo odaberite boje"
            : room
              ? "Prikaži ponovno"
              : "Prikaži u mom prostoru"}
        </button>
      </form>
    </section>
  );
}
