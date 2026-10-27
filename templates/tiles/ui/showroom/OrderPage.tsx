import { useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { leadTimeDays, MESH_PER_SQM, piecesFor, priceFor } from "../../domain/estimate.ts";
import { FINISH_NAMES } from "../../domain/labels.ts";
import type { Finish } from "../../events/schema.ts";
import type { ListedTile } from "../../projections/catalogue.ts";
import { money } from "../../utils/format.ts";
import { ColourDots } from "./ColourDots.tsx";
import { COLLECTIONS } from "./content.ts";
import { defaultColours } from "./defaults.ts";
import { hex, perSqm } from "./format.ts";
import { Colours, Segmented, Shapes } from "./Picker.tsx";
import { ShapeSheet } from "./ShapeSheet.tsx";
import { shapeOf, type Layout, type Shape } from "./shapes.ts";
import { Stage } from "./Stage.tsx";
import { useCommands, useStore } from "./store.ts";
import { TilePreview } from "./TileDrawing.tsx";
import { useVisualiser, visualiseLabel } from "./useVisualiser.ts";
import { enquiryId } from "./visitor.ts";

type Delivery = "courier" | "pickup";

const DELIVERY_NAMES: Record<Delivery, string> = {
  courier: "Dostava na adresu",
  pickup: "Preuzimanje u radioni",
};

const STEPS = [
  { id: "shape", title: "Oblik ili motiv", blurb: "Odaberite pločicu iz kataloga" },
  { id: "colours", title: "Boje i završna obrada", blurb: "Boje s karte, slaganje, mat ili sjaj" },
  {
    id: "room",
    title: "Pogledajte u svom prostoru",
    blurb: "Učitajte fotografiju zida",
    optional: true,
  },
  {
    id: "contact",
    title: "Isporuka i kontakt",
    blurb: "Kvadratura, kamo šaljemo i kome se javljamo",
  },
] as const;

type StepId = (typeof STEPS)[number]["id"];

function Layouts({
  shape,
  layout,
  colours,
  gloss,
  onLayout,
}: {
  shape: Shape;
  layout: Layout;
  colours: string[];
  gloss: boolean;
  onLayout: (index: number) => void;
}) {
  return (
    <fieldset className="layouts">
      <legend>Slaganje</legend>
      {shape.layouts.map((option, index) => (
        <label key={option.name}>
          <input
            type="radio"
            name="layout"
            checked={option === layout}
            onChange={() => onLayout(index)}
          />
          <TilePreview shape={shape} layout={option} colours={colours} gloss={gloss} />
          <span>{option.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Summary({
  tile,
  shape,
  layout,
  laying,
  colours,
  finish,
  mesh,
  areaSqm,
  delivery,
  sample,
  missing,
  onStep,
}: {
  tile: ListedTile | undefined;
  shape: Shape | undefined;
  layout: Layout | undefined;
  laying: string | undefined;
  colours: string[];
  finish: Finish;
  mesh: boolean;
  areaSqm: number;
  delivery: Delivery;
  sample: boolean;
  missing: [StepId, string][];
  onStep: (id: StepId) => void;
}) {
  const production = useStore((state) => state.production);
  const pieces = tile ? piecesFor(areaSqm, tile) : 0;
  return (
    <aside className="summary" aria-label="Sažetak narudžbe">
      {tile ? (
        <>
          {shape && layout && (
            <div className="tile-sample">
              <TilePreview
                shape={shape}
                layout={layout}
                colours={colours.map(hex)}
                gloss={finish === "sjaj"}
              />
            </div>
          )}
          <h2>{tile.name}</h2>
          <dl className="facts">
            <dt>Boje</dt>
            <dd>
              <ColourDots codes={colours} />
            </dd>
            <dt>Obrada</dt>
            <dd>
              {FINISH_NAMES[finish]}
              {mesh && ", na mrežici"}
            </dd>
            {laying && (
              <>
                <dt>Slaganje</dt>
                <dd>{laying}</dd>
              </>
            )}
            <dt>Površina</dt>
            <dd>
              {areaSqm} m², {pieces} komada
            </dd>
            <dt>Isporuka</dt>
            <dd>{DELIVERY_NAMES[delivery]}</dd>
            {sample && (
              <>
                <dt>Uzorak</dt>
                <dd>Prvo poštom</dd>
              </>
            )}
            <dt>Okvirno</dt>
            <dd className="total">{money(priceFor(areaSqm, tile, colours.length, mesh))}</dd>
            <dt>Gotovo za</dt>
            <dd>{leadTimeDays(production, pieces)} dana</dd>
          </dl>
        </>
      ) : (
        <p className="hint">Sažetak se ispunjava kad odaberete oblik ili motiv.</p>
      )}
      {tile && missing.length > 0 && (
        <ul className="missing">
          {missing.map(([where, text]) => (
            <li key={text}>
              <button type="button" className="link" onClick={() => onStep(where)}>
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button className="primary" disabled={missing.length > 0}>
        Pošalji narudžbu
      </button>
      <p className="hint">Ništa se ne naplaćuje dok ne prihvatite ponudu.</p>
    </aside>
  );
}

function chosen(
  found: ListedTile | undefined,
  choices: Record<string, string[]>,
  layouts: Record<string, number>,
) {
  const tile = found && !found.retired ? found : undefined;
  const colours = tile ? (choices[tile.tileId] ?? defaultColours(tile)) : [];
  const shape = tile && shapeOf(tile.tileId);
  const layout = tile && shape && (shape.layouts[layouts[tile.tileId] ?? 0] ?? shape.layouts[0]);
  const laying = shape && shape.layouts.length > 1 ? layout?.name : undefined;
  return { tile, colours, shape, layout, laying };
}

export function OrderPage({ tileId }: { tileId?: string }) {
  const tiles = useStore((state) => state.catalogue.tiles);
  const { Navigate, SendEnquiry } = useCommands();
  const [enquiry] = useState(enquiryId);
  const room = useVisualiser(enquiry);
  const panel = useRef<HTMLFieldSetElement>(null);
  const [step, setStep] = useState<StepId | undefined>(tileId ? "colours" : "shape");
  const [seen, setSeen] = useState<ReadonlySet<StepId>>(new Set());
  const [choices, setChoices] = useState<Record<string, string[]>>({});
  const [layouts, setLayouts] = useState<Record<string, number>>({});
  const [finish, setFinish] = useState<Finish>("sjaj");
  const [areaSqm, setAreaSqm] = useState(2);
  const [mesh, setMesh] = useState(false);
  const [delivery, setDelivery] = useState<Delivery>("courier");
  const [address, setAddress] = useState("");
  const [sample, setSample] = useState(false);
  const [customColour, setCustomColour] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState({ value: "", valid: false });
  const [message, setMessage] = useState("");
  const [info, setInfo] = useState<string>();

  const { tile, colours, shape, layout, laying } = chosen(
    tileId ? tiles[tileId] : undefined,
    choices,
    layouts,
  );
  const swatches = colours.map(hex);
  const shown = info ? tiles[info] : undefined;

  const gaps: [boolean, StepId, string][] = [
    [!tile, "shape", "Odaberite oblik ili motiv"],
    [areaSqm <= 0, "contact", "Upišite površinu"],
    [delivery === "courier" && !address.trim(), "contact", "Upišite adresu dostave"],
    [!name.trim(), "contact", "Upišite ime i prezime"],
    [!email.valid, "contact", "Upišite ispravan e-mail"],
  ];
  const missing = gaps.filter(([open]) => open);
  const done = (id: StepId) => seen.has(id) && !missing.some(([, where]) => where === id);

  const open = (next: StepId | undefined) => {
    if (step) setSeen((before) => new Set(before).add(step));
    setStep(next);
    if (!next) return;
    const top = document.getElementById(`step-${next}`)?.getBoundingClientRect().top ?? 0;
    if (top < 0) document.getElementById(`step-${next}`)?.scrollIntoView({ behavior: "smooth" });
  };
  const advance = (index: number) => {
    if (panel.current?.reportValidity()) open(STEPS[index + 1]?.id);
  };
  const pick = (id: string) => {
    Navigate({ location: { page: "order", tileId: id } });
    open("colours");
  };

  return (
    <section className="order">
      <header>
        <small>Narudžba</small>
        <h1>Pločice po vašoj mjeri</h1>
        <p className="lede">
          Odaberite oblik, boje i završnu obradu, upišite kvadraturu i kamo da isporučimo. Ponudu
          pripremamo ručno i objavljujemo je na vašoj stranici, gdje je i prihvaćate.
        </p>
      </header>
      <form
        className="order-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!tile || missing.length > 0) return;
          SendEnquiry({
            enquiryId: enquiry,
            tileId: tile.tileId,
            name: name.trim(),
            email: email.value.trim(),
            areaSqm,
            colours,
            finish,
            layout: laying,
            mesh,
            customColour: customColour.trim() || undefined,
            address: delivery === "courier" ? address.trim() : undefined,
            sample,
            message: message.trim(),
          });
        }}
      >
        <div className="order-steps">
          {STEPS.map((entry, index) => {
            const { id, title, blurb } = entry;
            const expanded = id === step;
            return (
              <section
                key={id}
                id={`step-${id}`}
                className="order-step"
                aria-labelledby={`step-${id}-title`}
              >
                <button
                  type="button"
                  className="step-head"
                  aria-expanded={expanded}
                  aria-controls={`step-${id}-body`}
                  onClick={() => open(expanded ? undefined : id)}
                >
                  <span className={done(id) ? "number done" : "number"}>
                    {done(id) ? <Check size={14} aria-label="gotovo" /> : index + 1}
                  </span>
                  <span className="step-title">
                    <span id={`step-${id}-title`}>
                      {title}
                      {"optional" in entry && <span className="optional">po želji</span>}
                    </span>
                    <small>{blurb}</small>
                  </span>
                  <ChevronDown size={18} aria-hidden="true" />
                </button>
                {expanded && (
                  <fieldset ref={panel} id={`step-${id}-body`} className="step-body">
                    {id === "shape" &&
                      COLLECTIONS.map((collection) => {
                        const members = Object.values(tiles).filter(
                          (candidate) =>
                            !candidate.retired && candidate.collection === collection.id,
                        );
                        if (members.length === 0) return null;
                        return (
                          <div key={collection.id} className="collection-group">
                            <small>{collection.title}</small>
                            <Shapes
                              tiles={members}
                              chosen={tile?.tileId}
                              onShape={pick}
                              onInfo={setInfo}
                            />
                          </div>
                        );
                      })}

                    {id === "colours" &&
                      (tile && shape && layout ? (
                        <>
                          <div className="colours">
                            <Colours
                              key={tile.tileId}
                              tile={tile}
                              shape={shape}
                              colours={colours}
                              onColours={(codes) =>
                                setChoices({ ...choices, [tile.tileId]: codes })
                              }
                            />
                            {shape.layouts.length > 1 && (
                              <Layouts
                                shape={shape}
                                layout={layout}
                                colours={swatches}
                                gloss={finish === "sjaj"}
                                onLayout={(choice) =>
                                  setLayouts({ ...layouts, [tile.tileId]: choice })
                                }
                              />
                            )}
                            <label>
                              Posebna nijansa
                              <input
                                value={customColour}
                                onChange={(event) => setCustomColour(event.target.value)}
                                placeholder="Ako tražite nijansu koje nema na karti, opišite je"
                              />
                              <span className="note">
                                Custom boju razvijamo uz nadoplatu, ovisno o projektu.
                              </span>
                            </label>
                          </div>
                          <div className="order-part">
                            <h3>Završna obrada</h3>
                            <Segmented
                              legend="Završna obrada"
                              options={(Object.keys(FINISH_NAMES) as Finish[]).map((option) => [
                                option,
                                FINISH_NAMES[option],
                              ])}
                              value={finish}
                              onChange={setFinish}
                            />
                          </div>
                        </>
                      ) : (
                        <p className="hint">Najprije odaberite oblik ili motiv.</p>
                      ))}

                    {id === "room" && (
                      <>
                        <p className="hint">
                          Učitajte fotografiju svog zida, snimljenu ravno i uz dnevno svjetlo, ili
                          isprobajte odabir na primjeru kuhinje.
                        </p>
                        <Stage
                          photo={room.photo}
                          render={room.render}
                          renders={room.renders}
                          busy={room.busy}
                          since={room.since}
                          swatches={swatches}
                          notice={room.notice}
                          action={visualiseLabel(tile)}
                          icon={
                            shape &&
                            layout && (
                              <TilePreview
                                shape={shape}
                                layout={layout}
                                colours={swatches}
                                gloss={finish === "sjaj"}
                              />
                            )
                          }
                          canVisualise={!!tile}
                          onPhoto={room.choosePhoto}
                          onSelect={room.select}
                          onVisualise={() =>
                            tile && void room.visualise({ tile, colours, finish, shape, layout })
                          }
                        />
                      </>
                    )}

                    {id === "contact" && (
                      <>
                        <h3>Površina</h3>
                        <div className="fields">
                          <label>
                            Površina u m²
                            <input
                              type="number"
                              min="0.1"
                              step="0.1"
                              value={areaSqm}
                              onChange={(event) => setAreaSqm(Number(event.target.value) || 0)}
                              required
                            />
                          </label>
                        </div>
                        {tile?.mesh === "optional" && (
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={mesh}
                              onChange={(event) => setMesh(event.target.checked)}
                            />
                            Zalijepljeno na mrežice (+{perSqm(MESH_PER_SQM)})
                          </label>
                        )}
                        <p className="hint">
                          Na kvadraturu dodajemo desetinu za rezanje i lom; točan broj komada vidite
                          u sažetku.
                        </p>
                        <div className="order-part">
                          <h3>Isporuka</h3>
                          <Segmented
                            legend="Isporuka"
                            options={(Object.keys(DELIVERY_NAMES) as Delivery[]).map((option) => [
                              option,
                              DELIVERY_NAMES[option],
                            ])}
                            value={delivery}
                            onChange={setDelivery}
                          />
                          {delivery === "courier" ? (
                            <label>
                              Adresa dostave
                              <textarea
                                rows={2}
                                value={address}
                                onChange={(event) => setAddress(event.target.value)}
                                placeholder="Ulica i broj, poštanski broj i mjesto"
                                required
                              />
                            </label>
                          ) : (
                            <p className="hint">
                              Radiona je u Samoboru; javit ćemo vam kad su pločice gotove.
                            </p>
                          )}
                        </div>
                        <div className="order-part">
                          <h3>
                            Uzorak <span className="optional">po želji</span>
                          </h3>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={sample}
                              onChange={(event) => setSample(event.target.checked)}
                            />
                            Pošaljite mi prvo uzorak poštom
                          </label>
                          <p className="hint">
                            Ponudu pripremamo u međuvremenu, pa uzorak ne produžuje rok.
                          </p>
                        </div>
                        <div className="order-part">
                          <h3>Kontakt</h3>
                          <div className="fields">
                            <label>
                              Ime i prezime
                              <input
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                required
                                pattern=".*\S.*"
                              />
                            </label>
                            <label>
                              E-mail
                              <input
                                type="email"
                                value={email.value}
                                onChange={(event) =>
                                  setEmail({
                                    value: event.target.value,
                                    valid: event.target.validity.valid,
                                  })
                                }
                                required
                              />
                            </label>
                            <label>
                              Poruka
                              <textarea
                                rows={3}
                                value={message}
                                onChange={(event) => setMessage(event.target.value)}
                                placeholder="Kada vam trebaju, ima li još nešto što bismo trebali znati"
                              />
                            </label>
                          </div>
                        </div>
                      </>
                    )}

                    {index < STEPS.length - 1 && (
                      <p className="step-next">
                        <button type="button" onClick={() => advance(index)}>
                          Sljedeći korak
                        </button>
                      </p>
                    )}
                  </fieldset>
                )}
              </section>
            );
          })}
        </div>

        <Summary
          tile={tile}
          shape={shape}
          layout={layout}
          laying={laying}
          colours={colours}
          finish={finish}
          mesh={mesh}
          areaSqm={areaSqm}
          delivery={delivery}
          sample={sample}
          missing={missing.map(([, where, text]) => [where, text])}
          onStep={open}
        />
      </form>

      {shown && (
        <ShapeSheet
          tile={shown}
          action="Odaberite ovaj oblik"
          onAction={() => {
            pick(shown.tileId);
            setInfo(undefined);
          }}
          onClose={() => setInfo(undefined)}
        />
      )}
    </section>
  );
}
