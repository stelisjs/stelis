import { useState } from "react";
import { reason, useStelisClient } from "stelisjs/react";
import { chartColour } from "../../events/colourChart.ts";
import { VISUALISATION_FAILED, type Finish } from "../../events/schema.ts";
import { request } from "../shop/room.ts";
import { shapeOf } from "../shop/shapes.ts";
import { kitchen } from "../shop/images.ts";
import { useCommands, useStore } from "../shop/store.ts";
import { TilePreview } from "../shop/TileDrawing.tsx";
import { ask, openRoom } from "../shop/visualise.ts";
import { defaultColours } from "./defaults.ts";
import { EnquirySheet } from "./EnquirySheet.tsx";
import { Picker } from "./Picker.tsx";
import { refusal, rendersOf, waiting } from "./renders.ts";
import { ACCEPTED, type Photo } from "./photo.ts";
import { Stage } from "./Stage.tsx";

const HOW = ["Fotografija zida", "Oblik i boje", "Vaš zid s pločicama"];

function How() {
  return (
    <ol className="how">
      {HOW.map((step, index) => (
        <li key={step}>
          <span className="number">0{index + 1}</span>
          {step}
        </li>
      ))}
    </ol>
  );
}

function Teaser({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="teaser">
      <div>
        <small>Vizualizator</small>
        <h2>Pogledajte pločice na svom zidu prije narudžbe</h2>
        <p>
          Učitajte fotografiju kuhinje ili kupaonice, odaberite oblik i boje, a mi ćemo pločice
          složiti na vaš zid. Prije i poslije usporedite jednim potezom.
        </p>
        <How />
        <p className="actions">
          <button type="button" onClick={onOpen}>
            Isprobajte u svom prostoru
          </button>
        </p>
      </div>
      <img src={kitchen} alt="Arabesque pločice u kuhinji" loading="lazy" />
    </div>
  );
}

export function Visualiser({
  tileId,
  enquiring,
  open,
  onOpen,
  onInfo,
}: {
  tileId?: string;
  enquiring: boolean;
  open: boolean;
  onOpen: () => void;
  onInfo: (tileId: string) => void;
}) {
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
    (busy ? undefined : (refusal(room) ?? (room?.failed ? VISUALISATION_FAILED : undefined)));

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

  const visualise = async () => {
    if (!photo || !tile) return;
    setSending(true);
    setError(undefined);
    setSelected(undefined);
    try {
      const id = chatId ?? (await openRoom(client.url));
      setChatId(id);
      const content = request({ tile, colours, finish, shape, layout }, note);
      await ask(client.url, id, content, photo.sent ? undefined : photo.file);
      setPhoto({ ...photo, sent: true });
    } catch (err) {
      setError(reason(err));
    } finally {
      setSending(false);
    }
  };

  if (!open) return <Teaser onOpen={onOpen} />;

  return (
    <>
      <header>
        <small>Vizualizator</small>
        <h2>Vaš prostor s našim pločicama</h2>
        {!photo && (
          <p className="lede">
            Fotografirajte zid ravno, uz dnevno svjetlo. Oblik i boje birate čim se fotografija
            učita.
            {tile && (
              <>
                {" "}
                Odabrani oblik: <strong>{tile.name}</strong>.
              </>
            )}
          </p>
        )}
      </header>
      <div className={photo ? "workspace" : "landing"}>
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
        {!photo && <How />}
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
            onInfo={onInfo}
            onColours={(codes) => tile && setChoices({ ...choices, [tile.tileId]: codes })}
            onFinish={setFinish}
            onLayout={(index) => tile && setLayouts({ ...layouts, [tile.tileId]: index })}
            onNote={setNote}
            onVisualise={() => void visualise()}
            onEnquire={() =>
              tile && Navigate({ location: { page: "enquiry", tileId: tile.tileId } })
            }
          />
        )}
      </div>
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
    </>
  );
}
