import {
  MaterijalDodan,
  VjestinaDodijeljena,
  ZalihaZaprimljena,
  PlocicaDodana,
  VrstaPlociceDodana,
} from "./events/events.ts";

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

export const arabesqueVrstaId = "0199f0a0-0000-7000-8000-000000000021";
export const ovalVrstaId = "0199f0a0-0000-7000-8000-000000000022";
export const fishScaleVrstaId = "0199f0a0-0000-7000-8000-000000000023";
export const lineaVrstaId = "0199f0a0-0000-7000-8000-000000000024";
export const moduleVrstaId = "0199f0a0-0000-7000-8000-000000000025";
export const curveVrstaId = "0199f0a0-0000-7000-8000-000000000026";
export const waveVrstaId = "0199f0a0-0000-7000-8000-000000000027";
export const mouldedReliefVrstaId = "0199f0a0-0000-7000-8000-000000000028";
export const carvedReliefVrstaId = "0199f0a0-0000-7000-8000-000000000029";

const HANDMADE =
  "Zbog procesa ručne izrade moguće su manje varijacije u dimenzijama i nijansi.";

export const seedData = [
  VjestinaDodijeljena.create({ zaposlenik: "Lorena", vjestina: "glaziranje" }),
  VjestinaDodijeljena.create({ zaposlenik: "Lorena", vjestina: "oslikavanje" }),
  VjestinaDodijeljena.create({ zaposlenik: "Mihael", vjestina: "oblikovanje" }),
  VjestinaDodijeljena.create({ zaposlenik: "Mihael", vjestina: "rezanje" }),
  VrstaPlociceDodana.create({
    vrstaId: arabesqueVrstaId,
    naziv: "Arabesque",
    sirinaMm: 145,
    visinaMm: 145,
    debljinaMm: 8,
    danaSusenja: 8,
    komadaPoM2: 65,
  }),
  VrstaPlociceDodana.create({
    vrstaId: ovalVrstaId,
    naziv: "Oval",
    sirinaMm: 175,
    visinaMm: 53,
    debljinaMm: 8,
    danaSusenja: 6,
    komadaPoM2: 105,
  }),
  VrstaPlociceDodana.create({
    vrstaId: fishScaleVrstaId,
    naziv: "Fish scale",
    sirinaMm: 130,
    visinaMm: 145,
    debljinaMm: 8,
    danaSusenja: 8,
    komadaPoM2: 75,
  }),
  VrstaPlociceDodana.create({
    vrstaId: lineaVrstaId,
    naziv: "Linea",
    sirinaMm: 155,
    visinaMm: 9,
    debljinaMm: 8,
    danaSusenja: 4,
    komadaPoM2: 600,
  }),
  VrstaPlociceDodana.create({
    vrstaId: moduleVrstaId,
    naziv: "Module",
    sirinaMm: 155,
    visinaMm: 155,
    debljinaMm: 8,
    danaSusenja: 10,
    komadaPoM2: 42,
  }),
  VrstaPlociceDodana.create({
    vrstaId: curveVrstaId,
    naziv: "Curve",
    sirinaMm: 200,
    visinaMm: 100,
    debljinaMm: 8,
    danaSusenja: 8,
    komadaPoM2: 50,
  }),
  VrstaPlociceDodana.create({
    vrstaId: waveVrstaId,
    naziv: "Wave",
    sirinaMm: 155,
    visinaMm: 155,
    debljinaMm: 8,
    danaSusenja: 12,
    komadaPoM2: 42,
  }),
  VrstaPlociceDodana.create({
    vrstaId: mouldedReliefVrstaId,
    naziv: "Reljefne iz kalupa",
    sirinaMm: 150,
    visinaMm: 150,
    debljinaMm: 20,
    danaSusenja: 12,
    komadaPoM2: 44,
  }),
  VrstaPlociceDodana.create({
    vrstaId: carvedReliefVrstaId,
    naziv: "Ručno rezbarene",
    sirinaMm: 150,
    visinaMm: 150,
    debljinaMm: 20,
    danaSusenja: 12,
    komadaPoM2: 44,
  }),
  MaterijalDodan.create({
    materijalId: clayId,
    naziv: "Glina za kameninu",
    jedinica: "kg",
    koristiSeZa: "izrada",
    poKomadu: {
      [arabesqueVrstaId]: 0.6,
      [ovalVrstaId]: 0.3,
      [fishScaleVrstaId]: 0.6,
      [lineaVrstaId]: 0.1,
      [moduleVrstaId]: 0.5,
      [curveVrstaId]: 0.5,
      [waveVrstaId]: 0.5,
      [mouldedReliefVrstaId]: 1.5,
      [carvedReliefVrstaId]: 1.5,
    },
  }),
  MaterijalDodan.create({
    materijalId: glossGlazeId,
    naziv: "Osnova sjajne glazure",
    jedinica: "kg",
    koristiSeZa: "glaziranje",
    poKomadu: {
      [arabesqueVrstaId]: 0.05,
      [ovalVrstaId]: 0.03,
      [fishScaleVrstaId]: 0.05,
      [moduleVrstaId]: 0.04,
      [curveVrstaId]: 0.04,
      [mouldedReliefVrstaId]: 0.06,
      [carvedReliefVrstaId]: 0.06,
    },
  }),
  MaterijalDodan.create({
    materijalId: matteGlazeId,
    naziv: "Osnova mat glazure",
    jedinica: "kg",
    koristiSeZa: "glaziranje",
    poKomadu: { [lineaVrstaId]: 0.02, [waveVrstaId]: 0.05 },
  }),
  ZalihaZaprimljena.create({ materijalId: clayId, kolicina: 240 }),
  ZalihaZaprimljena.create({ materijalId: glossGlazeId, kolicina: 20 }),
  ZalihaZaprimljena.create({ materijalId: matteGlazeId, kolicina: 3 }),
  PlocicaDodana.create({
    plocicaId: arabesqueId,
    vrstaId: arabesqueVrstaId,
    naziv: "Arabesque",
    kolekcija: "oblici",
    dimenzije: "14,5 × 14,5 cm, debljina 0,8 cm",
    boja: "#8a2a2e",
    cijene: [{ brojBoja: 1, cijenaPoM2: 300 }],
    najviseBoja: 1,
    opis: `Lanterna rezana iz ploče, slaže se u neprekinutu mrežu. ${HANDMADE}`,
  }),
  PlocicaDodana.create({
    plocicaId: ovalId,
    vrstaId: ovalVrstaId,
    naziv: "Oval",
    kolekcija: "oblici",
    dimenzije: "17,5 × 5,3 cm, debljina 0,8 cm",
    boja: "#5f8a6a",
    cijene: [
      { brojBoja: 1, cijenaPoM2: 315 },
      { brojBoja: 2, cijenaPoM2: 325 },
    ],
    najviseBoja: 2,
    opis: `Izduženi oval, uspravno ili u pomaku, jednobojno ili u dvije boje. ${HANDMADE}`,
  }),
  PlocicaDodana.create({
    plocicaId: fishScaleId,
    vrstaId: fishScaleVrstaId,
    naziv: "Fish scale",
    kolekcija: "oblici",
    dimenzije: "13 × 14,5 cm, debljina 0,8 cm",
    boja: "#a8c8c4",
    cijene: [
      { brojBoja: 1, cijenaPoM2: 310 },
      { brojBoja: 2, cijenaPoM2: 325 },
      { brojBoja: 3, cijenaPoM2: 340 },
    ],
    najviseBoja: 3,
    opis: `Riblja ljuska koja se preklapa, do tri boje u kombinaciji. ${HANDMADE}`,
  }),
  PlocicaDodana.create({
    plocicaId: lineaId,
    vrstaId: lineaVrstaId,
    naziv: "Linea",
    kolekcija: "oblici",
    dimenzije: "15,5 × 0,8–1 cm, debljina 0,8 cm",
    boja: "#e8d8b0",
    cijene: [{ brojBoja: 1, cijenaPoM2: 340 }],
    najviseBoja: 1,
    opis: "Uski štapići složeni u ravne ili razlomljene redove. Lijepljenje na mrežice radi lakšeg i bržeg postavljanja uključeno je u cijenu.",
  }),
  PlocicaDodana.create({
    plocicaId: moduleId,
    vrstaId: moduleVrstaId,
    naziv: "Module",
    kolekcija: "oslikane",
    dimenzije: "15,5 × 15,5 cm, debljina 0,8 cm",
    boja: "#4a1f2e",
    cijene: [{ brojBoja: 2, cijenaPoM2: 430 }],
    najviseBoja: 2,
    opis: `Dijagonalno podijeljen kvadrat u pozitivu i negativu. Modularnim slaganjem nemoguće je da netko drugi ima isti zid kao vi. ${HANDMADE}`,
  }),
  PlocicaDodana.create({
    plocicaId: curveId,
    vrstaId: curveVrstaId,
    naziv: "Curve",
    kolekcija: "oslikane",
    dimenzije: "20 × 10 cm, debljina 0,8 cm",
    boja: "#d9472b",
    cijene: [{ brojBoja: 2, cijenaPoM2: 470 }],
    najviseBoja: 2,
    opis: `Dva motiva luka u pozitivu i negativu, iz kojih nastaju krugovi, valovi i listovi. ${HANDMADE}`,
  }),
  PlocicaDodana.create({
    plocicaId: waveId,
    vrstaId: waveVrstaId,
    naziv: "Wave",
    kolekcija: "oslikane",
    dimenzije: "15,5 × 15,5 cm, debljina 0,8 cm",
    boja: "#9aa59c",
    cijene: [
      { brojBoja: 2, cijenaPoM2: 430 },
      { brojBoja: 3, cijenaPoM2: 460 },
      { brojBoja: 5, cijenaPoM2: 500 },
    ],
    najviseBoja: 6,
    opis: `Ručno oslikan val koji se nastavlja preko ruba pločice, u dvije do šest boja. ${HANDMADE}`,
  }),
  PlocicaDodana.create({
    plocicaId: mouldedReliefId,
    vrstaId: mouldedReliefVrstaId,
    naziv: "Reljefne iz kalupa",
    kolekcija: "reljefne",
    dimenzije: "15 × 15 cm, debljina do 2 cm",
    boja: "#e9e4d8",
    cijene: [{ brojBoja: 1, cijenaPoM2: 500 }],
    najviseBoja: 1,
    opis: "Reljefne pločice izrađuju se iz posebno razvijenih kalupa, dok ručna završna obrada i custom razvijene glazure naglašavaju njihovu dubinu, teksturu i karakter ručnog rada. Cijena kreće od 500 € po m².",
  }),
  PlocicaDodana.create({
    plocicaId: carvedReliefId,
    vrstaId: carvedReliefVrstaId,
    naziv: "Ručno rezbarene",
    kolekcija: "reljefne",
    dimenzije: "15 × 15 cm, debljina do 2 cm",
    boja: "#b8884a",
    cijene: [{ brojBoja: 1, cijenaPoM2: 500 }],
    najviseBoja: 1,
    opis: "Svaka pločica ručno se rezbari prije prvog pečenja, stvarajući reljef kroz koji se glazure prirodno prelijevaju i zadržavaju u teksturi. Glazure razvijene s oksidima dodatno naglašavaju sjaj, slojevitost i karakter svake pločice. Cijena kreće od 500 € po m².",
  }),
];
