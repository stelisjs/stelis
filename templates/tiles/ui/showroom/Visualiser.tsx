import { useState } from "react";
import { reason, useStelisClient } from "stelisjs/react";
import { chartColour } from "../../events/colourChart.ts";
import { VISUALISATION_FAILED, type Finish } from "../../events/schema.ts";
import { request } from "../shop/room.ts";
import { shapeOf } from "../shop/shapes.ts";
import { useCommands, useStore } from "../shop/store.ts";
import { TilePreview } from "../shop/TileDrawing.tsx";
import { ask, openRoom } from "../shop/visualise.ts";
import { defaultColours } from "./defaults.ts";
import { EnquirySheet } from "./EnquirySheet.tsx";
import { Picker } from "./Picker.tsx";
import { refusal, rendersOf, waiting } from "./renders.ts";
import { ACCEPTED, fileOf, SAMPLE, samplePhoto, type Photo } from "./photo.ts";
import { Stage } from "./Stage.tsx";

export function Visualiser({
  tileId,
  enquiring,
  onInfo,
}: {
  tileId?: string;
  enquiring: boolean;
  onInfo: (tileId: string) => void;
}) {
  const client = useStelisClient();
  const tiles = useStore((state) => state.ledger.tiles);
  const { Navigate } = useCommands();
  const [photo, setPhoto] = useState<Photo>(samplePhoto);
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

  const visualise = async () => {
    if (!tile) return;
    setSending(true);
    setError(undefined);
    setSelected(undefined);
    try {
      const id = chatId ?? (await openRoom(client.url));
      setChatId(id);
      const content = request({ tile, colours, finish, shape, layout }, note);
      await ask(client.url, id, content, photo.sent ? undefined : await fileOf(photo));
      setPhoto({ ...photo, sent: true });
    } catch (err) {
      setError(reason(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <header>
        <small>Vizualizator</small>
        <h2>Vaš prostor s našim pločicama</h2>
        {!photo.file && (
          <p className="lede">
            Primjer prikazuje Oval u bojama 000 i 003. Učitajte fotografiju svog zida, snimljenu
            ravno i uz dnevno svjetlo, pa odaberite oblik i boje.
          </p>
        )}
      </header>
      <div className="workspace">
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
          onEnquire={() => tile && Navigate({ location: { page: "enquiry", tileId: tile.tileId } })}
        />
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
