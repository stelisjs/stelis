import { useState, type ReactNode } from "react";
import { leadTimeDays, MESH_PER_SQM, piecesFor, priceFor } from "../../domain/estimate.ts";
import type { ListedTile } from "../../projections/catalogue.ts";
import type { Finish } from "../../events/schema.ts";
import { ColourDots } from "./ColourDots.tsx";
import { FINISH_NAMES } from "../../domain/labels.ts";
import { money } from "../../utils/format.ts";
import { perSqm } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

export function EnquirySheet({
  tile,
  colours,
  finish,
  picture,
  onClose,
}: {
  tile: ListedTile;
  colours: string[];
  finish: Finish;
  picture: ReactNode;
  onClose: () => void;
}) {
  const production = useStore((state) => state.production);
  const { SendEnquiry, SendSampleRequest } = useCommands();
  const [areaSqm, setAreaSqm] = useState(2);
  const [mesh, setMesh] = useState(false);
  const pieces = piecesFor(areaSqm, tile);

  return (
    <div
      className="sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        className="sheet"
        role="dialog"
        aria-modal
        aria-labelledby="sheet-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(
            event.currentTarget,
            (event.nativeEvent as SubmitEvent).submitter,
          );
          const contact = {
            tileId: tile.tileId,
            name: form.get("name") as string,
            email: form.get("email") as string,
          };
          if (form.get("intent") === "sample") SendSampleRequest(contact);
          else
            SendEnquiry({
              ...contact,
              areaSqm,
              colours,
              finish,
              mesh,
              message: form.get("message") as string,
            });
        }}
      >
        <button type="button" className="close" aria-label="Zatvori" onClick={onClose}>
          ×
        </button>
        <header>
          <div className="thumb">{picture}</div>
          <div>
            <h2 id="sheet-title">Upit za ponudu</h2>
            <p>
              {tile.name} · {FINISH_NAMES[finish]}
            </p>
            <ColourDots codes={colours} />
          </div>
        </header>
        <div className="fields">
          <label>
            Ime i prezime
            <input name="name" required pattern=".*\S.*" autoFocus />
          </label>
          <label>
            E-mail
            <input name="email" type="email" required />
          </label>
          <label>
            Površina u m²
            <input
              name="areaSqm"
              type="number"
              min="0.1"
              step="0.1"
              value={areaSqm}
              onChange={(event) => setAreaSqm(Number(event.target.value) || 0)}
              required
            />
          </label>
        </div>
        {tile.mesh === "optional" && (
          <label className="toggle">
            <input
              type="checkbox"
              checked={mesh}
              onChange={(event) => setMesh(event.target.checked)}
            />
            Zalijepljeno na mrežice (+{perSqm(MESH_PER_SQM)})
          </label>
        )}
        <label>
          Poruka
          <textarea
            name="message"
            rows={2}
            placeholder="Kada vam trebaju, ima li još nešto što bismo trebali znati"
          />
        </label>
        <dl className="figures">
          <div>
            <dt>Komada</dt>
            <dd>{pieces}</dd>
          </div>
          <div>
            <dt>Okvirno</dt>
            <dd>{money(priceFor(areaSqm, tile, colours.length, mesh))}</dd>
          </div>
          <div>
            <dt>Gotovo za</dt>
            <dd>{leadTimeDays(production, pieces)} dana</dd>
          </div>
        </dl>
        <p className="hint">
          Ponudu pripremamo ručno i objavljujemo je na vašoj stranici. Ništa se ne naplaćuje dok je
          ne prihvatite.
        </p>
        <div className="actions">
          <button className="primary">Zatraži ponudu</button>
          <button className="quiet" name="intent" value="sample">
            Prvo uzorak, poštom
          </button>
        </div>
      </form>
    </div>
  );
}
