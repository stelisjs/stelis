import { piecesFor, priceFor } from "./domain/estimate.ts";
import { round } from "./domain/stock.ts";
import {
  BiskvitIspecen,
  IzradaZapoceta,
  KlijentRegistriran,
  MaterijalDodan,
  NarudzbaZaprimljena,
  PlociceIzrezane,
  PonudaPoslana,
  PonudaPrihvacena,
  PonudaSastavljena,
  UpitZaprimljen,
  ZalihaPotrosena,
  ZalihaRezervirana,
  ZalihaZaprimljena,
} from "./events/events.ts";
import type {
  Materijal,
  Plocica,
  Povrsina,
  VrstaPlocice,
} from "./events/schema.ts";
import {
  arabesqueId,
  arabesqueVrstaId,
  clayId,
  fishScaleId,
  fishScaleVrstaId,
  lineaVrstaId,
  moduleId,
  moduleVrstaId,
  mouldedReliefId,
  mouldedReliefVrstaId,
  ovalId,
  ovalVrstaId,
  seedData,
} from "./seedData.ts";

export const pigmentsId = "0199f0a0-0000-7000-8000-000000000004";

const id = (n: number) =>
  `0199f0a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const day = (n: number) => new Date(Date.UTC(2026, 9, n, 9)).toISOString();

const tiles = new Map<string, Plocica>();
const vrste = new Map<string, VrstaPlocice>();
const materials = new Map<string, Materijal>();
for (const seeded of seedData) {
  if (seeded.type === "PlocicaDodana") {
    tiles.set(seeded.payload.plocicaId, seeded.payload);
  }
  if (seeded.type === "VrstaPlociceDodana") {
    vrste.set(seeded.payload.vrstaId, seeded.payload);
  }
  if (seeded.type === "MaterijalDodan") {
    materials.set(seeded.payload.materijalId, seeded.payload);
  }
}

const pigments: Materijal = {
  materijalId: pigmentsId,
  naziv: "Pigmenti po boji",
  jedinica: "kg",
  koristiSeZa: "glaziranje",
  poKomadu: Object.fromEntries(
    [...vrste.keys()].map((vrstaId) => [vrstaId, 0.002]),
  ),
};

interface Order {
  ime: string;
  plocicaId: string;
  komada: number;
  boje: string[];
  povrsina: Povrsina;
}

const ORDERS: Order[] = [
  {
    ime: "Anna Keller",
    plocicaId: arabesqueId,
    komada: 120,
    boje: ["004"],
    povrsina: "sjaj",
  },
  {
    ime: "Petra Novak",
    plocicaId: arabesqueId,
    komada: 96,
    boje: ["009"],
    povrsina: "mat",
  },
  {
    ime: "Marko Horvat",
    plocicaId: fishScaleId,
    komada: 210,
    boje: ["005", "010"],
    povrsina: "sjaj",
  },
  {
    ime: "Studio Vrt",
    plocicaId: fishScaleId,
    komada: 64,
    boje: ["002"],
    povrsina: "mat",
  },
  {
    ime: "Hotel Lipa",
    plocicaId: moduleId,
    komada: 320,
    boje: ["007", "003"],
    povrsina: "sjaj",
  },
  {
    ime: "Kavana Luna",
    plocicaId: moduleId,
    komada: 80,
    boje: ["001", "003"],
    povrsina: "mat",
  },
  {
    ime: "Ivana Babić",
    plocicaId: ovalId,
    komada: 150,
    boje: ["006", "000"],
    povrsina: "sjaj",
  },
  {
    ime: "Vila Sunce",
    plocicaId: mouldedReliefId,
    komada: 60,
    boje: ["000"],
    povrsina: "mat",
  },
];

function order(
  { ime, plocicaId, komada, boje, povrsina }: Order,
  index: number,
) {
  const tile = tiles.get(plocicaId)!;
  const vrsta = vrste.get(tile.vrstaId)!;
  const klijentId = id(101 + index);
  const upitId = id(201 + index);
  const ponudaId = id(301 + index);
  const narudzbaId = id(401 + index);
  const placed = 1 + 2 * index;
  let povrsinaM2 = round(komada / (vrsta.komadaPoM2 * 1.1));
  while (piecesFor(povrsinaM2, vrsta) > komada) {
    povrsinaM2 = round(povrsinaM2 - 0.001);
  }
  return [
    KlijentRegistriran.create({
      klijentId,
      ime,
      email: `${ime.toLowerCase().replace(/ć/g, "c").replace(/\s+/g, ".")}@example.com`,
    }),
    UpitZaprimljen.create({
      upitId,
      klijentId,
      plocicaId,
      povrsinaM2,
      boje,
      povrsina,
      poruka: "",
      timestamp: day(placed),
    }),
    PonudaSastavljena.create({
      ponudaId,
      upitId,
      komada,
      ukupno: priceFor(povrsinaM2, tile, boje.length),
      rokIzradeDana: 42,
      poruka: `Poštovani,\n\nhvala na upitu za pločice ${tile.naziv}.`,
    }),
    PonudaPoslana.create({ ponudaId, timestamp: day(placed + 1) }),
    PonudaPrihvacena.create({ ponudaId, timestamp: day(placed + 2) }),
    NarudzbaZaprimljena.create({
      narudzbaId,
      ponudaId,
      klijentId,
      plocicaId,
      boje,
      povrsina,
      komada,
      timestamp: day(placed + 2),
    }),
  ];
}

const clayFor = (vrstaId: string, komada: number) =>
  round(komada * (materials.get(clayId)!.poKomadu[vrstaId] ?? 0));

interface Run {
  vrstaId: string;
  ispravnih: number;
  skartiranih: number;
}

const FIRED: Run[] = [
  { vrstaId: arabesqueVrstaId, ispravnih: 140, skartiranih: 10 },
  { vrstaId: fishScaleVrstaId, ispravnih: 64, skartiranih: 6 },
  { vrstaId: ovalVrstaId, ispravnih: 180, skartiranih: 10 },
  { vrstaId: lineaVrstaId, ispravnih: 120, skartiranih: 10 },
  { vrstaId: mouldedReliefVrstaId, ispravnih: 20, skartiranih: 2 },
];

function fired({ vrstaId, ispravnih, skartiranih }: Run, index: number) {
  const serijaId = id(501 + index);
  const komada = ispravnih + skartiranih;
  const kolicina = clayFor(vrstaId, komada);
  return [
    IzradaZapoceta.create({
      serijaId,
      vrstaId,
      komada,
      timestamp: day(2 + index),
    }),
    ZalihaRezervirana.create({ materijalId: clayId, kolicina, serijaId }),
    PlociceIzrezane.create({ serijaId, timestamp: day(4 + index) }),
    BiskvitIspecen.create({
      serijaId,
      ispravnih,
      skartiranih,
      timestamp: day(14 + index),
    }),
    ZalihaPotrosena.create({ materijalId: clayId, kolicina, serijaId }),
  ];
}

const IN_PROGRESS = [
  { vrstaId: arabesqueVrstaId, komada: 50, order: 1, cut: true },
  { vrstaId: fishScaleVrstaId, komada: 120, order: 2, cut: false },
  { vrstaId: moduleVrstaId, komada: 90, order: 4, cut: true },
  { vrstaId: mouldedReliefVrstaId, komada: 20, order: 7, cut: false },
];

function inProgress(run: (typeof IN_PROGRESS)[number], index: number) {
  const serijaId = id(601 + index);
  return [
    IzradaZapoceta.create({
      serijaId,
      vrstaId: run.vrstaId,
      komada: run.komada,
      narudzbaId: id(401 + run.order),
      timestamp: day(24 + index),
    }),
    ZalihaRezervirana.create({
      materijalId: clayId,
      kolicina: clayFor(run.vrstaId, run.komada),
      serijaId,
    }),
    ...(run.cut
      ? [PlociceIzrezane.create({ serijaId, timestamp: day(26 + index) })]
      : []),
  ];
}

const clayUsed = round(
  FIRED.reduce(
    (sum, run) => sum + clayFor(run.vrstaId, run.ispravnih + run.skartiranih),
    0,
  ),
);

export const demoData = [
  MaterijalDodan.create(pigments),
  ZalihaZaprimljena.create({ materijalId: pigmentsId, kolicina: 4.2 }),
  ZalihaZaprimljena.create({ materijalId: clayId, kolicina: clayUsed }),
  ...ORDERS.flatMap(order),
  ...FIRED.flatMap(fired),
  ...IN_PROGRESS.flatMap(inProgress),
];
