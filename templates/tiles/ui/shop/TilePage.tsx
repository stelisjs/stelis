import { useState } from "react";
import { chartColour } from "../../events/colourChart.ts";
import {
  CUTTING_WASTE,
  leadTimeDays,
  leastColours,
  MESH_PER_SQM,
  piecesFor,
  priceFor,
  tierFor,
} from "../../events/estimate.ts";
import type { ListedTile } from "../../events/projection.ts";
import type { Finish } from "../../events/schema.ts";
import { ColourChart, ColourDots } from "./ColourChart.tsx";
import { colourRange, FINISH_NAMES, money, perSqm, priceFrom } from "./format.ts";
import { photoOf } from "./images.ts";
import { OrderSteps } from "./OrderSteps.tsx";
import { RoomPreview } from "./RoomPreview.tsx";
import { shapeOf, type Shape } from "./shapes.ts";
import { useCommands, useStore } from "./store.ts";
import { ShapeOutline, TilePreview } from "./TileDrawing.tsx";

const GLAZE_WHITE = "#f3efe6";

function ContactFields() {
  return (
    <>
      <label>
        Ime i prezime
        <input name="name" required pattern=".*\S.*" />
      </label>
      <label>
        E-mail
        <input name="email" type="email" required />
      </label>
    </>
  );
}

function previewColours(tile: ListedTile, chosen: string[]): string[] {
  const colours = chosen.flatMap((code) => chartColour(code)?.hex ?? []);
  const least = leastColours(tile);
  if (colours.length === 0 && least > 1) colours.push(GLAZE_WHITE);
  while (colours.length < least)
    colours.push(colours.includes(tile.colour) ? GLAZE_WHITE : tile.colour);
  return colours;
}

function colourHint(tile: ListedTile, least: number): string {
  if (least > 1)
    return `Odaberite ${colourRange(least, tile.maxColours)} iz karte boja. Redoslijed odabira je redoslijed boja u kombinaciji.`;
  if (tile.maxColours > 1) return `Odaberite jednu boju, ili do ${tile.maxColours} za kombinaciju.`;
  return "Odaberite jednu boju iz karte boja.";
}

function LayoutPicker({
  shape,
  chosen,
  onChoose,
}: {
  shape: Shape;
  chosen: number;
  onChoose: (index: number) => void;
}) {
  return (
    <fieldset className="layouts">
      <legend>Slaganje</legend>
      {shape.layouts.map((option, index) => (
        <label key={option.name} className="check">
          <input
            type="radio"
            name="layout"
            checked={index === chosen}
            onChange={() => onChoose(index)}
          />
          {option.name}
        </label>
      ))}
    </fieldset>
  );
}

function ChosenColours({ colours }: { colours: string[] }) {
  return colours.length > 0 ? <ColourDots codes={colours} /> : <>Odaberite boje iz karte.</>;
}

export function TilePage({ tileId, step }: { tileId: string; step: "tile" | "enquiry" }) {
  const tile = useStore((state) => state.ledger.tiles[tileId]);
  const ledger = useStore((state) => state.ledger);
  const { Navigate, SendSampleRequest, SendEnquiry } = useCommands();
  const [areaSqm, setAreaSqm] = useState(2);
  const [colours, setColours] = useState<string[]>([]);
  const [finish, setFinish] = useState<Finish>("sjaj");
  const [mesh, setMesh] = useState(false);
  const [custom, setCustom] = useState(false);
  const [customColour, setCustomColour] = useState("");
  const [layoutIndex, setLayoutIndex] = useState(0);

  if (!tile || tile.retired) return <p className="empty">Ta pločica više nije u ponudi.</p>;

  const least = leastColours(tile);
  const enough = colours.length >= least;
  const pieces = piecesFor(areaSqm, tile);
  const price = priceFor(areaSqm, tile, Math.max(colours.length, least), mesh);
  const days = leadTimeDays(ledger, pieces);
  const shape = shapeOf(tileId);
  const layout = shape && (shape.layouts[layoutIndex] ?? shape.layouts[0]!);
  const photo = photoOf(tileId);
  const preview =
    shape && layout ? (
      <TilePreview
        shape={shape}
        layout={layout}
        colours={previewColours(tile, colours)}
        gloss={finish === "sjaj"}
      />
    ) : (
      photo && <img src={photo} alt={tile.name} />
    );

  const toggle = (code: string) =>
    setColours((chosen) =>
      chosen.includes(code) ? chosen.filter((other) => other !== code) : [...chosen, code],
    );

  return (
    <article className="tile">
      <OrderSteps current={step === "tile" ? 2 : 3} tileId={tileId} />
      <header className="chosen">
        {shape && <ShapeOutline shape={shape} scale={3.2} />}
        <div>
          <small>Odabrani oblik</small>
          <h1>{tile.name}</h1>
          <p>
            {tile.size} · {priceFrom(tile)}
          </p>
        </div>
        <a className="button quiet" href={`#/odabir/${tileId}`}>
          Promijeni oblik
        </a>
      </header>

      {step === "tile" ? (
        <form
          className="enquiry"
          onSubmit={(event) => {
            event.preventDefault();
            Navigate({ location: { page: "enquiry", tileId } });
          }}
        >
          <section>
            <h2>
              <span className="number">02</span> Boje i završna obrada
            </h2>
            <div className="configurator">
              <div>
                <p className="hint">{colourHint(tile, least)}</p>
                <ColourChart chosen={colours} limit={tile.maxColours} onToggle={toggle} />
              </div>
              <aside className="live">
                {preview}
                {shape && shape.layouts.length > 1 && (
                  <LayoutPicker shape={shape} chosen={layoutIndex} onChoose={setLayoutIndex} />
                )}
                <p className="hint">
                  <ChosenColours colours={colours} />
                </p>
                {shape && (
                  <p className="note">
                    {shape.motifs.length > 0 && "Prva odabrana boja je podloga, ostale su motiv. "}
                    Pregled je okviran: ručno rađene pločice imaju male razlike u nijansi i
                    dimenzijama.
                  </p>
                )}
              </aside>
            </div>
            <div className="row">
              <fieldset>
                <legend>Završna obrada</legend>
                {(Object.keys(FINISH_NAMES) as Finish[]).map((option) => (
                  <label key={option} className="check">
                    <input
                      type="radio"
                      name="finish"
                      value={option}
                      checked={finish === option}
                      onChange={() => setFinish(option)}
                    />
                    {FINISH_NAMES[option]}
                  </label>
                ))}
              </fieldset>
              {tile.mesh === "optional" && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={mesh}
                    onChange={(event) => setMesh(event.target.checked)}
                  />
                  Zalijepljeno na mrežice (+{perSqm(MESH_PER_SQM)})
                </label>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={custom}
                  onChange={(event) => setCustom(event.target.checked)}
                />
                Trebam nijansu koje nema u karti boja
              </label>
            </div>
            {custom && (
              <label>
                Opišite nijansu, ili čemu je treba prilagoditi
                <input
                  name="customColour"
                  required
                  pattern=".*\S.*"
                  value={customColour}
                  onChange={(event) => setCustomColour(event.target.value)}
                />
              </label>
            )}
            <button disabled={!enough}>
              {enough
                ? "Nastavite na upit za ponudu"
                : `Odaberite još ${least - colours.length} boja`}
            </button>
          </section>
        </form>
      ) : enough ? (
        <form
          className="enquiry"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            SendEnquiry({
              tileId,
              name: form.get("name") as string,
              email: form.get("email") as string,
              areaSqm,
              colours,
              finish,
              mesh,
              customColour: custom && customColour.trim() ? customColour.trim() : undefined,
              message: form.get("message") as string,
            });
          }}
        >
          <section className="choice">
            <div className="choice-preview">{preview}</div>
            <dl className="estimate">
              <dt>Boje</dt>
              <dd>
                <ChosenColours colours={colours} />
              </dd>
              <dt>Završna obrada</dt>
              <dd>{FINISH_NAMES[finish]}</dd>
              {tile.mesh === "optional" && (
                <>
                  <dt>Mrežice</dt>
                  <dd>{mesh ? "zalijepljeno na mrežice" : "bez mrežica"}</dd>
                </>
              )}
              {custom && customColour.trim() && (
                <>
                  <dt>Posebna nijansa</dt>
                  <dd>{customColour.trim()}</dd>
                </>
              )}
            </dl>
            <a className="back" href={`#/plocice/${tileId}`}>
              ← Promijeni boje
            </a>
          </section>

          <section>
            <h2>
              <span className="number">03</span> Upit za ponudu
            </h2>
            <div className="row">
              <ContactFields />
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
            <label>
              Poruka
              <textarea
                name="message"
                rows={3}
                placeholder="Za koji prostor su pločice, kada vam trebaju, ima li još nešto što bismo trebali znati"
              />
            </label>
            <dl className="estimate">
              <dt>Komada</dt>
              <dd>
                {pieces}, uključujući {Math.round(CUTTING_WASTE * 100)}% za rezanje
              </dd>
              <dt>Okvirna cijena</dt>
              <dd>
                {money(price)}
                <small> ({perSqm(tierFor(tile, colours.length).pricePerSqm)})</small>
                {custom && <small>, plus nadoplata za custom boju</small>}
              </dd>
              <dt>Gotovo za oko</dt>
              <dd>{days} dana od potvrde</dd>
            </dl>
            <p className="hint">
              Ponudu pripremamo ručno i objavljujemo je na vašoj stranici. Ništa se ne naplaćuje dok
              je ne prihvatite.
            </p>
            <button>Zatraži ponudu</button>
          </section>
        </form>
      ) : (
        <section className="enquiry">
          <p className="hint">Za upit prvo odaberite boje.</p>
          <a className="button" href={`#/plocice/${tileId}`}>
            Odaberite boje
          </a>
        </section>
      )}

      {step === "tile" && (
        <RoomPreview tile={tile} colours={colours} finish={finish} shape={shape} layout={layout} />
      )}

      {step === "enquiry" && (
        <form
          className="sample"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            SendSampleRequest({
              tileId,
              name: form.get("name") as string,
              email: form.get("email") as string,
            });
          }}
        >
          <h2>Zatražite uzorak</h2>
          <p className="hint">Jedna glazirana pločica poštom, bez naknade.</p>
          <div className="row">
            <ContactFields />
          </div>
          <button className="quiet">Pošaljite mi uzorak</button>
        </form>
      )}
    </article>
  );
}
