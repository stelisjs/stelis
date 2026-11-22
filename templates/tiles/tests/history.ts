import type { PendingEvent } from "stelisjs/events";
import { round } from "../domain/stock.ts";
import {
  BiskvitIspecen,
  GlaziranjeZapoceto,
  GlazuraIspecena,
  IzradaZapoceta,
  KlijentRegistriran,
  NarudzbaZaprimljena,
  PlociceIzrezane,
  PonudaPoslana,
  PonudaPrihvacena,
  PonudaSastavljena,
  UpitZaprimljen,
  ZalihaPotrosena,
  ZalihaRezervirana,
} from "../events/events.ts";
import {
  arabesqueId,
  arabesqueVrstaId,
  clayId,
  glossGlazeId,
} from "../seedData.ts";

export const at = "2026-10-01T09:00:00.000Z";
export const anna = { ime: "Anna Keller", email: "anna@example.com" };
export const terms = {
  komada: 253,
  ukupno: 642,
  rokIzradeDana: 40,
  poruka: "Dear Anna",
};

export interface Order {
  klijentId: string;
  upitId: string;
  ponudaId: string;
  narudzbaId: string;
}

export const newOrder = (): Order => ({
  klijentId: crypto.randomUUID(),
  upitId: crypto.randomUUID(),
  ponudaId: crypto.randomUUID(),
  narudzbaId: crypto.randomUUID(),
});

export const enquiry = ({
  klijentId,
  upitId,
}: Pick<Order, "klijentId" | "upitId">) => [
  KlijentRegistriran.create({ klijentId, ...anna }),
  UpitZaprimljen.create({
    upitId,
    klijentId,
    plocicaId: arabesqueId,
    povrsinaM2: 2,
    boje: ["004"],
    povrsina: "mat",
    poruka: "For a kitchen splashback.",
    timestamp: at,
  }),
];

export const draftedQuote = (order: Order) => [
  ...enquiry(order),
  PonudaSastavljena.create({
    ponudaId: order.ponudaId,
    upitId: order.upitId,
    ...terms,
  }),
];

export const sentQuote = (order: Order) => [
  ...draftedQuote(order),
  PonudaPoslana.create({ ponudaId: order.ponudaId, timestamp: at }),
];

export const placedOrder = (order: Order): PendingEvent[] => [
  ...sentQuote(order),
  PonudaPrihvacena.create({ ponudaId: order.ponudaId, timestamp: at }),
  NarudzbaZaprimljena.create({
    narudzbaId: order.narudzbaId,
    ponudaId: order.ponudaId,
    klijentId: order.klijentId,
    plocicaId: arabesqueId,
    boje: ["004"],
    povrsina: "mat",
    komada: terms.komada,
    timestamp: at,
  }),
];

const clayFor = (komada: number) => round(komada * 0.6);
const glazeFor = (komada: number) => round(komada * 0.05);

export const shapeRun = (
  serijaId: string,
  komada: number,
  narudzbaId?: string,
) => [
  IzradaZapoceta.create({
    serijaId,
    vrstaId: arabesqueVrstaId,
    komada,
    narudzbaId,
    timestamp: at,
  }),
  ZalihaRezervirana.create({
    materijalId: clayId,
    kolicina: clayFor(komada),
    serijaId,
  }),
];

export const cutRun = (
  serijaId: string,
  komada: number,
  narudzbaId?: string,
) => [
  ...shapeRun(serijaId, komada, narudzbaId),
  PlociceIzrezane.create({ serijaId, timestamp: at }),
];

export const bisque = (serijaId: string, komada: number, ispravnih: number) => [
  ...cutRun(serijaId, komada),
  BiskvitIspecen.create({
    serijaId,
    ispravnih,
    skartiranih: komada - ispravnih,
    timestamp: at,
  }),
  ZalihaPotrosena.create({
    materijalId: clayId,
    kolicina: clayFor(komada),
    serijaId,
  }),
];

export const glazeRun = (
  serijaId: string,
  narudzbaId: string,
  komada: number,
  tehnika: "sprej" | "kist",
) => [
  GlaziranjeZapoceto.create({
    serijaId,
    narudzbaId,
    vrstaId: arabesqueVrstaId,
    komada,
    tehnika,
    timestamp: at,
  }),
  ZalihaRezervirana.create({
    materijalId: glossGlazeId,
    kolicina: glazeFor(komada),
    serijaId,
  }),
];

export const glazeFired = (
  serijaId: string,
  komada: number,
  ispravnih: number,
) => [
  GlazuraIspecena.create({
    serijaId,
    ispravnih,
    skartiranih: komada - ispravnih,
    timestamp: at,
  }),
  ZalihaPotrosena.create({
    materijalId: glossGlazeId,
    kolicina: glazeFor(komada),
    serijaId,
  }),
];
