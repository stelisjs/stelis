import { useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { leadTimeDays, piecesFor, priceFor } from "../../domain/estimate.ts";
import { FINISH_NAMES } from "../../domain/labels.ts";
import {
  Email,
  NacrtUpita,
  type Dostava,
  type Povrsina,
} from "../../events/schema.ts";
import type { PlocicaUKatalogu } from "../../projections/catalogue.ts";
import type { Nacrt } from "../../projections/sales.ts";
import { money } from "../../utils/format.ts";
import { ColourDots } from "./ColourDots.tsx";
import { COLLECTIONS } from "./content.ts";
import { defaultColours } from "./defaults.ts";
import { hex, moment } from "./format.ts";
import { Colours, Segmented, Shapes } from "./Picker.tsx";
import { ShapeSheet } from "./ShapeSheet.tsx";
import { shapeOf, type Layout, type Shape } from "../../domain/shapes.ts";
import { Stage } from "./Stage.tsx";
import { useCommands, useStore } from "./store.ts";
import { TilePreview } from "../TileDrawing.tsx";
import { useVisualiser, visualiseLabel } from "./useVisualiser.ts";
import { openEnquiry } from "./visitor.ts";

const DELIVERY_NAMES: Record<Dostava, string> = {
  kurir: "Dostava na adresu",
  osobno: "Preuzimanje u radioni",
};

const STEPS = [
  {
    id: "shape",
    title: "Oblik ili motiv",
    blurb: "Odaberite pločicu iz kataloga",
  },
  {
    id: "colours",
    title: "Boje i završna obrada",
    blurb: "Boje s karte, slaganje, mat ili sjaj",
  },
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

interface Form {
  tileId?: string;
  choices: Record<string, string[]>;
  layouts: Record<string, number>;
  povrsina: Povrsina;
  posebnaBoja: string;
  povrsinaM2: number;
  dostava: Dostava;
  adresa: string;
  uzorak: boolean;
  ime: string;
  email: string;
  poruka: string;
}

const blank = (tileId: string | undefined): Form => ({
  tileId,
  choices: {},
  layouts: {},
  povrsina: "sjaj",
  posebnaBoja: "",
  povrsinaM2: 2,
  dostava: "kurir",
  adresa: "",
  uzorak: false,
  ime: "",
  email: "",
  poruka: "",
});

function formOf({
  upitId: _id,
  spremljen: _at,
  plocicaId: tileId,
  boje: colours,
  slaganje: layout,
  ...rest
}: Nacrt): Form {
  const index = tileId
    ? (shapeOf(tileId)?.layouts.findIndex(({ name }) => name === layout) ?? -1)
    : -1;
  return {
    ...rest,
    tileId,
    choices: tileId && colours.length > 0 ? { [tileId]: colours } : {},
    layouts: tileId && index >= 0 ? { [tileId]: index } : {},
  };
}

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
          <TilePreview
            shape={shape}
            layout={option}
            colours={colours}
            gloss={gloss}
          />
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
  areaSqm,
  delivery,
  sample,
  missing,
  saved,
  onStep,
}: {
  tile: PlocicaUKatalogu | undefined;
  shape: Shape | undefined;
  layout: Layout | undefined;
  laying: string | undefined;
  colours: string[];
  finish: Povrsina;
  areaSqm: number;
  delivery: Dostava;
  sample: boolean;
  missing: [StepId, string][];
  saved: Nacrt | undefined;
  onStep: (id: StepId) => void;
}) {
  const production = useStore((state) => state.production);
  const vrsta = useStore(
    (state) => tile && state.catalogue.vrste[tile.vrstaId],
  );
  const pieces = vrsta ? piecesFor(areaSqm, vrsta) : 0;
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
          <h2>{tile.naziv}</h2>
          <dl className="facts">
            <dt>Boje</dt>
            <dd>
              <ColourDots codes={colours} />
            </dd>
            <dt>Obrada</dt>
            <dd>{FINISH_NAMES[finish]}</dd>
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
            <dd className="total">
              {money(priceFor(areaSqm, tile, colours.length))}
            </dd>
            <dt>Gotovo za</dt>
            <dd>{leadTimeDays(production, pieces)} dana</dd>
          </dl>
        </>
      ) : (
        <p className="hint">
          Sažetak se ispunjava kad odaberete oblik ili motiv.
        </p>
      )}
      {tile && missing.length > 0 && (
        <ul className="missing">
          {missing.map(([where, text]) => (
            <li key={text}>
              <button
                type="button"
                className="link"
                onClick={() => onStep(where)}
              >
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button className="primary" disabled={missing.length > 0}>
        Pošalji narudžbu
      </button>
      {saved && (
        <p className="hint" role="status">
          Spremljeno {moment(saved.spremljen)}. Narudžbu nastavljate na
          poveznici{" "}
          <a href={`/narudzba/${saved.upitId}`}>
            {window.location.origin}/narudzba/{saved.upitId}
          </a>
        </p>
      )}
      <p className="hint">Ništa se ne naplaćuje dok ne prihvatite ponudu.</p>
    </aside>
  );
}

function listedIn(
  tiles: Record<string, PlocicaUKatalogu>,
  tileId: string | undefined,
) {
  const found = tileId ? tiles[tileId] : undefined;
  return found && !found.povucena ? found : undefined;
}

function chosen(
  tile: PlocicaUKatalogu | undefined,
  choices: Record<string, string[]>,
  layouts: Record<string, number>,
) {
  const colours = tile ? (choices[tile.plocicaId] ?? defaultColours(tile)) : [];
  const shape = tile && shapeOf(tile.plocicaId);
  const layout =
    tile &&
    shape &&
    (shape.layouts[layouts[tile.plocicaId] ?? 0] ?? shape.layouts[0]);
  const laying = shape && shape.layouts.length > 1 ? layout?.name : undefined;
  return { tile, colours, shape, layout, laying };
}

function draftOf(
  enquiryId: string,
  form: Form,
  tiles: Record<string, PlocicaUKatalogu>,
): NacrtUpita {
  const { tileId, choices, layouts, ...fields } = form;
  const { tile, colours, laying } = chosen(
    listedIn(tiles, tileId),
    choices,
    layouts,
  );
  return {
    ...fields,
    upitId: enquiryId,
    plocicaId: tile?.plocicaId,
    boje: colours,
    slaganje: laying,
  };
}

const same = (a: NacrtUpita, b: NacrtUpita) =>
  (Object.keys(NacrtUpita.shape) as (keyof NacrtUpita)[]).every(
    (key) => JSON.stringify(a[key]) === JSON.stringify(b[key]),
  );

function gapsOf(
  form: Form,
  tile: PlocicaUKatalogu | undefined,
): [StepId, string][] {
  const gaps: [boolean, StepId, string][] = [
    [!tile, "shape", "Odaberite oblik ili motiv"],
    [form.povrsinaM2 <= 0, "contact", "Upišite površinu"],
    [
      form.dostava === "kurir" && !form.adresa.trim(),
      "contact",
      "Upišite adresu dostave",
    ],
    [!form.ime.trim(), "contact", "Upišite ime i prezime"],
    [
      !Email.safeParse(form.email).success,
      "contact",
      "Upišite ispravan e-mail",
    ],
  ];
  return gaps.filter(([open]) => open).map(([, where, text]) => [where, text]);
}

export function OrderPage({
  enquiryId,
  tileId,
}: {
  enquiryId?: string;
  tileId?: string;
}) {
  const id = enquiryId ?? openEnquiry();
  const sent = useStore((state) => state.sales.upiti[id]);
  if (sent) {
    return (
      <section className="order">
        <header>
          <small>Narudžba</small>
          <h1>Ova je narudžba poslana</h1>
          <p className="lede">
            Ponudu pripremamo ručno i objavljujemo je na{" "}
            <a href={`/klijenti/${sent.klijentId}`}>vašoj stranici</a>, gdje je
            i prihvaćate.
          </p>
        </header>
      </section>
    );
  }
  return <OrderForm key={id} enquiryId={id} tileId={tileId} />;
}

function OrderForm({
  enquiryId,
  tileId,
}: {
  enquiryId: string;
  tileId?: string;
}) {
  const tiles = useStore((state) => state.catalogue.plocice);
  const saved = useStore((state) => state.sales.nacrti[enquiryId]);
  const { SaveDraft, SendEnquiry } = useCommands();
  const room = useVisualiser(enquiryId);
  const panel = useRef<HTMLFieldSetElement>(null);
  const [form, setForm] = useState(() => blank(tileId));
  const [loaded, setLoaded] = useState(false);
  const [step, setStep] = useState<StepId | undefined>(
    tileId ? "colours" : "shape",
  );
  const [seen, setSeen] = useState<ReadonlySet<StepId>>(new Set());
  const [info, setInfo] = useState<string>();

  if (saved && !loaded) {
    const restored = formOf(saved);
    setLoaded(true);
    setForm(restored);
    setStep(
      gapsOf(restored, listedIn(tiles, restored.tileId))[0]?.[0] ?? "contact",
    );
    setSeen(new Set(STEPS.map(({ id }) => id)));
  }

  const set = (patch: Partial<Form>) =>
    setForm((before) => ({ ...before, ...patch }));
  const {
    povrsina: finish,
    posebnaBoja: customColour,
    povrsinaM2: areaSqm,
    dostava: delivery,
    adresa: address,
    uzorak: sample,
    ime: name,
    email,
    poruka: message,
  } = form;
  const { tile, colours, shape, layout, laying } = chosen(
    listedIn(tiles, form.tileId),
    form.choices,
    form.layouts,
  );
  const swatches = colours.map(hex);
  const shown = info ? tiles[info] : undefined;

  const missing = gapsOf(form, tile);
  const done = (id: StepId) =>
    seen.has(id) && !missing.some(([where]) => where === id);

  const open = (next: StepId | undefined) => {
    if (step) {
      setSeen((before) => new Set(before).add(step));
    }
    setStep(next);
    if (!next) {
      return;
    }
    const top =
      document.getElementById(`step-${next}`)?.getBoundingClientRect().top ?? 0;
    if (top < 0) {
      document
        .getElementById(`step-${next}`)
        ?.scrollIntoView({ behavior: "smooth" });
    }
  };
  const advance = (index: number) => {
    if (panel.current?.reportValidity()) {
      open(STEPS[index + 1]?.id);
    }
  };
  const save = (next: Form) => {
    const draft = draftOf(enquiryId, next, tiles);
    if (same(draft, saved ?? draftOf(enquiryId, blank(tileId), tiles))) {
      return;
    }
    setLoaded(true);
    SaveDraft(draft);
  };
  const change = (patch: Partial<Form>) => {
    const next = { ...form, ...patch };
    setForm(next);
    save(next);
  };
  const pick = (id: string) => {
    change({ tileId: id });
    open("colours");
  };

  return (
    <section className="order">
      <header>
        <small>Narudžba</small>
        <h1>Pločice po vašoj mjeri</h1>
        <p className="lede">
          Odaberite oblik, boje i završnu obradu, upišite kvadraturu i kamo da
          isporučimo. Ponudu pripremamo ručno i objavljujemo je na vašoj
          stranici, gdje je i prihvaćate.
        </p>
      </header>
      <form
        className="order-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!tile || missing.length > 0) {
            return;
          }
          SendEnquiry({
            upitId: enquiryId,
            plocicaId: tile.plocicaId,
            ime: name.trim(),
            email: email.trim(),
            povrsinaM2: areaSqm,
            boje: colours,
            povrsina: finish,
            slaganje: laying,
            posebnaBoja: customColour.trim() || undefined,
            adresa: delivery === "kurir" ? address.trim() : undefined,
            uzorak: sample,
            poruka: message.trim(),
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
                    {done(id) ? (
                      <Check size={14} aria-label="gotovo" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className="step-title">
                    <span id={`step-${id}-title`}>
                      {title}
                      {"optional" in entry && (
                        <span className="optional">po želji</span>
                      )}
                    </span>
                    <small>{blurb}</small>
                  </span>
                  <ChevronDown size={18} aria-hidden="true" />
                </button>
                {expanded && (
                  <fieldset
                    ref={panel}
                    id={`step-${id}-body`}
                    className="step-body"
                  >
                    {id === "shape" &&
                      COLLECTIONS.map((collection) => {
                        const members = Object.values(tiles).filter(
                          (candidate) =>
                            !candidate.povucena &&
                            candidate.kolekcija === collection.id,
                        );
                        if (members.length === 0) {
                          return null;
                        }
                        return (
                          <div key={collection.id} className="collection-group">
                            <small>{collection.title}</small>
                            <Shapes
                              tiles={members}
                              chosen={tile?.plocicaId}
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
                              key={tile.plocicaId}
                              tile={tile}
                              shape={shape}
                              colours={colours}
                              onColours={(codes) =>
                                change({
                                  choices: {
                                    ...form.choices,
                                    [tile.plocicaId]: codes,
                                  },
                                })
                              }
                            />
                            {shape.layouts.length > 1 && (
                              <Layouts
                                shape={shape}
                                layout={layout}
                                colours={swatches}
                                gloss={finish === "sjaj"}
                                onLayout={(choice) =>
                                  change({
                                    layouts: {
                                      ...form.layouts,
                                      [tile.plocicaId]: choice,
                                    },
                                  })
                                }
                              />
                            )}
                            <label>
                              Posebna nijansa
                              <input
                                value={customColour}
                                onChange={(event) =>
                                  set({ posebnaBoja: event.target.value })
                                }
                                onBlur={() => save(form)}
                                placeholder="Ako tražite nijansu koje nema na karti, opišite je"
                              />
                              <span className="note">
                                Custom boju razvijamo uz nadoplatu, ovisno o
                                projektu.
                              </span>
                            </label>
                          </div>
                          <div className="order-part">
                            <h3>Završna obrada</h3>
                            <Segmented
                              legend="Završna obrada"
                              options={(
                                Object.keys(FINISH_NAMES) as Povrsina[]
                              ).map((option) => [option, FINISH_NAMES[option]])}
                              value={finish}
                              onChange={(choice) =>
                                change({ povrsina: choice })
                              }
                            />
                          </div>
                        </>
                      ) : (
                        <p className="hint">
                          Najprije odaberite oblik ili motiv.
                        </p>
                      ))}

                    {id === "room" && (
                      <>
                        <p className="hint">
                          Učitajte fotografiju svog zida, snimljenu ravno i uz
                          dnevno svjetlo, ili isprobajte odabir na primjeru
                          kuhinje.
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
                            tile &&
                            void room.visualise({
                              tile,
                              colours,
                              finish,
                              shape,
                              layout,
                            })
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
                              onChange={(event) =>
                                set({
                                  povrsinaM2: Number(event.target.value) || 0,
                                })
                              }
                              onBlur={() => save(form)}
                              required
                            />
                          </label>
                        </div>
                        <p className="hint">
                          Na kvadraturu dodajemo desetinu za rezanje i lom;
                          točan broj komada vidite u sažetku.
                        </p>
                        <div className="order-part">
                          <h3>Isporuka</h3>
                          <Segmented
                            legend="Isporuka"
                            options={(
                              Object.keys(DELIVERY_NAMES) as Dostava[]
                            ).map((option) => [option, DELIVERY_NAMES[option]])}
                            value={delivery}
                            onChange={(choice) => change({ dostava: choice })}
                          />
                          {delivery === "kurir" ? (
                            <label>
                              Adresa dostave
                              <textarea
                                rows={2}
                                value={address}
                                onChange={(event) =>
                                  set({ adresa: event.target.value })
                                }
                                onBlur={() => save(form)}
                                placeholder="Ulica i broj, poštanski broj i mjesto"
                                required
                              />
                            </label>
                          ) : (
                            <p className="hint">
                              Radiona je u Samoboru; javit ćemo vam kad su
                              pločice gotove.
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
                              onChange={(event) =>
                                change({ uzorak: event.target.checked })
                              }
                            />
                            Pošaljite mi prvo uzorak poštom
                          </label>
                          <p className="hint">
                            Ponudu pripremamo u međuvremenu, pa uzorak ne
                            produžuje rok.
                          </p>
                        </div>
                        <div className="order-part">
                          <h3>Kontakt</h3>
                          <div className="fields">
                            <label>
                              Ime i prezime
                              <input
                                value={name}
                                onChange={(event) =>
                                  set({ ime: event.target.value })
                                }
                                onBlur={() => save(form)}
                                required
                                pattern=".*\S.*"
                              />
                            </label>
                            <label>
                              E-mail
                              <input
                                type="email"
                                value={email}
                                onChange={(event) =>
                                  set({ email: event.target.value })
                                }
                                onBlur={() => save(form)}
                                required
                              />
                            </label>
                            <label>
                              Poruka
                              <textarea
                                rows={3}
                                value={message}
                                onChange={(event) =>
                                  set({ poruka: event.target.value })
                                }
                                onBlur={() => save(form)}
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
          areaSqm={areaSqm}
          delivery={delivery}
          sample={sample}
          missing={missing}
          saved={saved}
          onStep={open}
        />
      </form>

      {shown && (
        <ShapeSheet
          tile={shown}
          action="Odaberite ovaj oblik"
          onAction={() => {
            pick(shown.plocicaId);
            setInfo(undefined);
          }}
          onClose={() => setInfo(undefined)}
        />
      )}
    </section>
  );
}
