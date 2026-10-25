import { MaterialAdded, StockReceived, TileListed } from "./events/events.ts";

export const clayId = "0199f0a0-0000-7000-8000-000000000001";
export const glossGlazeId = "0199f0a0-0000-7000-8000-000000000002";
export const matteGlazeId = "0199f0a0-0000-7000-8000-000000000003";

export const arabesqueId = "0199f0a0-0000-7000-8000-000000000011";
export const ovalId = "0199f0a0-0000-7000-8000-000000000012";
export const fishScaleId = "0199f0a0-0000-7000-8000-000000000013";
export const lineaId = "0199f0a0-0000-7000-8000-000000000014";
export const moduleId = "0199f0a0-0000-7000-8000-000000000015";
export const curveId = "0199f0a0-0000-7000-8000-000000000016";
export const waveId = "0199f0a0-0000-7000-8000-000000000017";
export const mouldedReliefId = "0199f0a0-0000-7000-8000-000000000018";
export const carvedReliefId = "0199f0a0-0000-7000-8000-000000000019";

const HANDMADE = "Zbog procesa ručne izrade moguće su manje varijacije u dimenzijama i nijansi.";

export const seedData = [
  MaterialAdded.create({
    materialId: clayId,
    name: "Glina za kameninu",
    unit: "kg",
    perPiece: 0.6,
    reorderLevel: 60,
  }),
  MaterialAdded.create({
    materialId: glossGlazeId,
    name: "Osnova sjajne glazure",
    unit: "kg",
    perPiece: 0.05,
    reorderLevel: 4,
  }),
  MaterialAdded.create({
    materialId: matteGlazeId,
    name: "Osnova mat glazure",
    unit: "kg",
    perPiece: 0.05,
    reorderLevel: 4,
  }),
  StockReceived.create({ materialId: clayId, quantity: 240 }),
  StockReceived.create({ materialId: glossGlazeId, quantity: 20 }),
  StockReceived.create({ materialId: matteGlazeId, quantity: 3 }),
  TileListed.create({
    tileId: arabesqueId,
    name: "Arabesque",
    collection: "oblici",
    size: "14,5 × 14,5 cm, debljina 0,8 cm",
    colour: "#8a2a2e",
    pricing: [{ colours: 1, pricePerSqm: 300 }],
    maxColours: 1,
    mesh: "none",
    piecesPerSqm: 65,
    clayId,
    glazeId: glossGlazeId,
    description: `Lanterna rezana iz ploče, slaže se u neprekinutu mrežu. ${HANDMADE}`,
  }),
  TileListed.create({
    tileId: ovalId,
    name: "Oval",
    collection: "oblici",
    size: "17,5 × 5,3 cm, debljina 0,8 cm",
    colour: "#5f8a6a",
    pricing: [
      { colours: 1, pricePerSqm: 315 },
      { colours: 2, pricePerSqm: 325 },
    ],
    maxColours: 2,
    mesh: "optional",
    piecesPerSqm: 105,
    clayId,
    glazeId: glossGlazeId,
    description: `Izduženi oval, uspravno ili u pomaku, jednobojno ili u dvije boje. ${HANDMADE}`,
  }),
  TileListed.create({
    tileId: fishScaleId,
    name: "Fish scale",
    collection: "oblici",
    size: "13 × 14,5 cm, debljina 0,8 cm",
    colour: "#a8c8c4",
    pricing: [
      { colours: 1, pricePerSqm: 310 },
      { colours: 2, pricePerSqm: 325 },
      { colours: 3, pricePerSqm: 340 },
    ],
    maxColours: 3,
    mesh: "optional",
    piecesPerSqm: 75,
    clayId,
    glazeId: glossGlazeId,
    description: `Riblja ljuska koja se preklapa, do tri boje u kombinaciji. ${HANDMADE}`,
  }),
  TileListed.create({
    tileId: lineaId,
    name: "Linea",
    collection: "oblici",
    size: "15,5 × 0,8–1 cm, debljina 0,8 cm",
    colour: "#e8d8b0",
    pricing: [{ colours: 1, pricePerSqm: 340 }],
    maxColours: 1,
    mesh: "included",
    piecesPerSqm: 600,
    clayId,
    glazeId: matteGlazeId,
    description:
      "Uski štapići složeni u ravne ili razlomljene redove. Lijepljenje na mrežice radi lakšeg i bržeg postavljanja uključeno je u cijenu.",
  }),
  TileListed.create({
    tileId: moduleId,
    name: "Module",
    collection: "oslikane",
    size: "15,5 × 15,5 cm, debljina 0,8 cm",
    colour: "#4a1f2e",
    pricing: [{ colours: 2, pricePerSqm: 430 }],
    maxColours: 2,
    mesh: "none",
    piecesPerSqm: 42,
    clayId,
    glazeId: glossGlazeId,
    description: `Dijagonalno podijeljen kvadrat u pozitivu i negativu. Modularnim slaganjem nemoguće je da netko drugi ima isti zid kao vi. ${HANDMADE}`,
  }),
  TileListed.create({
    tileId: curveId,
    name: "Curve",
    collection: "oslikane",
    size: "20 × 10 cm, debljina 0,8 cm",
    colour: "#d9472b",
    pricing: [{ colours: 2, pricePerSqm: 470 }],
    maxColours: 2,
    mesh: "none",
    piecesPerSqm: 50,
    clayId,
    glazeId: glossGlazeId,
    description: `Dva motiva luka u pozitivu i negativu, iz kojih nastaju krugovi, valovi i listovi. ${HANDMADE}`,
  }),
  TileListed.create({
    tileId: waveId,
    name: "Wave",
    collection: "oslikane",
    size: "15,5 × 15,5 cm, debljina 0,8 cm",
    colour: "#9aa59c",
    pricing: [
      { colours: 2, pricePerSqm: 430 },
      { colours: 3, pricePerSqm: 460 },
      { colours: 5, pricePerSqm: 500 },
    ],
    maxColours: 6,
    mesh: "none",
    piecesPerSqm: 42,
    clayId,
    glazeId: matteGlazeId,
    description: `Ručno oslikan val koji se nastavlja preko ruba pločice, u dvije do šest boja. ${HANDMADE}`,
  }),
  TileListed.create({
    tileId: mouldedReliefId,
    name: "Reljefne iz kalupa",
    collection: "reljefne",
    size: "15 × 15 cm, debljina do 2 cm",
    colour: "#e9e4d8",
    pricing: [{ colours: 1, pricePerSqm: 500 }],
    maxColours: 1,
    mesh: "none",
    piecesPerSqm: 44,
    clayId,
    glazeId: glossGlazeId,
    description:
      "Reljefne pločice izrađuju se iz posebno razvijenih kalupa, dok ručna završna obrada i custom razvijene glazure naglašavaju njihovu dubinu, teksturu i karakter ručnog rada. Cijena kreće od 500 € po m².",
  }),
  TileListed.create({
    tileId: carvedReliefId,
    name: "Ručno rezbarene",
    collection: "reljefne",
    size: "15 × 15 cm, debljina do 2 cm",
    colour: "#b8884a",
    pricing: [{ colours: 1, pricePerSqm: 500 }],
    maxColours: 1,
    mesh: "none",
    piecesPerSqm: 44,
    clayId,
    glazeId: glossGlazeId,
    description:
      "Svaka pločica ručno se rezbari prije prvog pečenja, stvarajući reljef kroz koji se glazure prirodno prelijevaju i zadržavaju u teksturi. Glazure razvijene s oksidima dodatno naglašavaju sjaj, slojevitost i karakter svake pločice. Cijena kreće od 500 € po m².",
  }),
];
