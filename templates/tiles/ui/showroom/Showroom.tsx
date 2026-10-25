import { useState } from "react";
import { reason, useStelisClient } from "stelisjs/react";
import { chartColour } from "../../events/colourChart.ts";
import { VISUALISER, type Finish } from "../../events/schema.ts";
import { request } from "../shop/room.ts";
import { shapeOf } from "../shop/shapes.ts";
import { useCommands, useStore } from "../shop/store.ts";
import { TilePreview } from "../shop/TileDrawing.tsx";
import { defaultColours } from "./defaults.ts";
import { EnquirySheet } from "./EnquirySheet.tsx";
import { Picker } from "./Picker.tsx";
import { refusal, rendersOf, waiting } from "./renders.ts";
import { ACCEPTED, type Photo } from "./photo.ts";
import { Stage } from "./Stage.tsx";

function Intro({ tileName }: { tileName?: string }) {
  return (
    <header className="intro">
      <p className="eyebrow">Ručno rađene pločice iz Samobora</p>
      <h1>
        Kako bi izgledale <em>u vašoj kuhinji?</em>
      </h1>
      <p className="lede">
        Učitajte fotografiju svog prostora, odaberite oblik i boje, a mi ćemo pločice složiti na vaš
        zid.
      </p>
      {tileName && (
        <p className="picked">
          Odabrani oblik: <strong>{tileName}</strong>
        </p>
      )}
    </header>
  );
}

const HOW = ["Fotografija zida", "Oblik i boje", "Vaš zid s pločicama"];

export function Showroom({ tileId, enquiring }: { tileId?: string; enquiring: boolean }) {
  const client = useStelisClient();
  const tiles = useStore((state) => state.ledger.tiles);
  const { Navigate } = useCommands();
  const [photo, setPhoto] = useState<Photo>();
  const [chatId, setChatId] = useState<string>();
  const room = useStore((state) => (chatId ? state.rooms[chatId] : undefined));
  const [choices, setChoices] = useState<Record<string, string[]>>({});
  const [layouts, setLayouts] = useState<Record<string, number>>({});
  const [finish, setFinish] = useState<Finish>("sjaj");
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState<string>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();

  const found = tileId ? tiles[tileId] : undefined;
  const tile = found && !found.retired ? found : undefined;
  const colours = tile ? (choices[tile.tileId] ?? defaultColours(tile)) : [];
  const swatches = colours.map((code) => chartColour(code)?.hex ?? "transparent");
  const shape = tile && shapeOf(tile.tileId);
  const layout = tile && shape && (shape.layouts[layouts[tile.tileId] ?? 0] ?? shape.layouts[0]);

  const url = (attachmentId: string) =>
    `${client.url}/api/chats/${chatId}/attachments/${attachmentId}`;
  const renders = rendersOf(room, url);
  const render =
    renders.find((option) => option.id === selected) ?? (photo?.sent ? renders.at(-1) : undefined);
  const busy = sending || waiting(room);
  const notice =
    error ??
    (busy
      ? undefined
      : room?.failed
        ? "Vizualizacija nije uspjela. Pokušajte ponovno."
        : refusal(room));

  const choosePhoto = (file: File) => {
    if (!ACCEPTED.includes(file.type)) {
      setError("Pošaljite fotografiju u formatu JPG, PNG ili WebP.");
      return;
    }
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto({ file, url: URL.createObjectURL(file), sent: false });
    setSelected(undefined);
    setError(undefined);
  };

  const post = async <T,>(path: string, body?: FormData): Promise<T> => {
    const response = await fetch(`${client.url}${path}`, { method: "POST", body });
    const json = (await response.json()) as T & { error?: { message: string } };
    if (!response.ok) throw new Error(json.error?.message ?? `${response.status}`);
    return json;
  };

  const visualise = async () => {
    if (!photo || !tile) return;
    setSending(true);
    setError(undefined);
    setSelected(undefined);
    try {
      const id = chatId ?? (await post<{ chatId: string }>(`/api/bots/${VISUALISER}/chats`)).chatId;
      setChatId(id);
      const form = new FormData();
      form.append("content", request({ tile, colours, finish, shape, layout }, note));
      if (!photo.sent) form.append("files", photo.file);
      await post(`/api/chats/${id}/messages`, form);
      setPhoto({ ...photo, sent: true });
    } catch (err) {
      setError(reason(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={photo ? "showroom workspace" : "showroom"}>
      {!photo && <Intro tileName={tile?.name} />}
      <Stage
        photo={photo}
        render={render}
        renders={renders}
        busy={busy}
        swatches={swatches}
        notice={notice}
        onPhoto={choosePhoto}
        onSelect={setSelected}
      />
      {!photo && (
        <ol className="how">
          {HOW.map((step, index) => (
            <li key={step}>
              <span>{index + 1}</span>
              {step}
            </li>
          ))}
        </ol>
      )}
      {photo && (
        <Picker
          tiles={tiles}
          tile={tile}
          shape={shape}
          layout={layout}
          colours={colours}
          finish={finish}
          note={note}
          busy={busy}
          rendered={renders.length > 0}
          onShape={(id) => Navigate({ location: { page: "tile", tileId: id } })}
          onColours={(codes) => tile && setChoices({ ...choices, [tile.tileId]: codes })}
          onFinish={setFinish}
          onLayout={(index) => tile && setLayouts({ ...layouts, [tile.tileId]: index })}
          onNote={setNote}
          onVisualise={() => void visualise()}
          onEnquire={() => tile && Navigate({ location: { page: "enquiry", tileId: tile.tileId } })}
        />
      )}
      {enquiring && tile && (
        <EnquirySheet
          tile={tile}
          colours={colours}
          finish={finish}
          picture={
            render ? (
              <img src={render.after} alt="" />
            ) : (
              shape &&
              layout && (
                <TilePreview
                  shape={shape}
                  layout={layout}
                  colours={swatches}
                  gloss={finish === "sjaj"}
                />
              )
            )
          }
          onClose={() => Navigate({ location: { page: "tile", tileId: tile.tileId } })}
        />
      )}
    </div>
  );
}
