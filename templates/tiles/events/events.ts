import { event } from "stelisjs/events";
import { z } from "zod";
import {
  Izbor,
  ColourCode,
  Count,
  Day,
  NacrtUpita,
  Povrsina,
  Id,
  Materijal,
  Tehnika,
  Quantity,
  UvjetiPonude,
  Text,
  Plocica,
  Timestamp,
  Vjestina,
  VrstaPlocice,
} from "./schema.ts";

export const VrstaPlociceDodana = event("VrstaPlociceDodana", VrstaPlocice);
export const VrstaPlociceIzmijenjena = event(
  "VrstaPlociceIzmijenjena",
  VrstaPlocice,
);
export const VrstaPlocicePovucena = event(
  "VrstaPlocicePovucena",
  z.object({ vrstaId: Id }),
);

export const PlocicaDodana = event("PlocicaDodana", Plocica);
export const PlocicaIzmijenjena = event("PlocicaIzmijenjena", Plocica);
export const PlocicaPovucena = event(
  "PlocicaPovucena",
  z.object({ plocicaId: Id }),
);

export const MaterijalDodan = event("MaterijalDodan", Materijal);
export const MaterijalIzmijenjen = event("MaterijalIzmijenjen", Materijal);
export const ZalihaZaprimljena = event(
  "ZalihaZaprimljena",
  z.object({ materijalId: Id, kolicina: Quantity }),
);
export const ZalihaRezervirana = event(
  "ZalihaRezervirana",
  z.object({ materijalId: Id, kolicina: Quantity, serijaId: Id }),
);
export const ZalihaOslobodena = event(
  "ZalihaOslobodena",
  z.object({ materijalId: Id, kolicina: Quantity, serijaId: Id }),
);
export const ZalihaPotrosena = event(
  "ZalihaPotrosena",
  z.object({ materijalId: Id, kolicina: Quantity, serijaId: Id }),
);

export const KlijentRegistriran = event(
  "KlijentRegistriran",
  z.object({ klijentId: Id, ime: Text, email: Text }),
);
export const KlijentIzmijenjen = event(
  "KlijentIzmijenjen",
  z.object({ klijentId: Id, ime: Text, email: Text }),
);
export const BiljeskaDodana = event(
  "BiljeskaDodana",
  z.object({
    biljeskaId: Id,
    klijentId: Id,
    tekst: Text,
    timestamp: Timestamp,
  }),
);

export const VjestinaDodijeljena = event(
  "VjestinaDodijeljena",
  z.object({ zaposlenik: Text, vjestina: Vjestina }),
);
export const VjestinaOduzeta = event(
  "VjestinaOduzeta",
  z.object({ zaposlenik: Text, vjestina: Vjestina }),
);
export const GodisnjiOdobren = event(
  "GodisnjiOdobren",
  z.object({ godisnjiId: Id, zaposlenik: Text, od: Day, do: Day }),
);
export const GodisnjiPomaknut = event(
  "GodisnjiPomaknut",
  z.object({ godisnjiId: Id, od: Day, do: Day }),
);
export const GodisnjiOtkazan = event(
  "GodisnjiOtkazan",
  z.object({ godisnjiId: Id }),
);

export const UzorakZatrazen = event(
  "UzorakZatrazen",
  z.object({
    uzorakId: Id,
    klijentId: Id,
    plocicaId: Id,
    timestamp: Timestamp,
  }),
);
export const UzorakPoslan = event(
  "UzorakPoslan",
  z.object({ uzorakId: Id, timestamp: Timestamp }),
);

export const UpitSpremljen = event(
  "UpitSpremljen",
  z.object({ ...NacrtUpita.shape, timestamp: Timestamp }),
);
export const UpitZaprimljen = event(
  "UpitZaprimljen",
  z.object({
    upitId: Id,
    klijentId: Id,
    plocicaId: Id,
    povrsinaM2: Quantity,
    ...Izbor.shape,
    adresa: Text.optional(),
    poruka: z.string().trim(),
    timestamp: Timestamp,
  }),
);

export const PonudaSastavljena = event(
  "PonudaSastavljena",
  z.object({ ponudaId: Id, upitId: Id, ...UvjetiPonude.shape }),
);
export const PonudaIzmijenjena = event(
  "PonudaIzmijenjena",
  z.object({ ponudaId: Id, ...UvjetiPonude.shape }),
);
export const PonudaPoslana = event(
  "PonudaPoslana",
  z.object({ ponudaId: Id, timestamp: Timestamp }),
);
export const PonudaPrihvacena = event(
  "PonudaPrihvacena",
  z.object({ ponudaId: Id, timestamp: Timestamp }),
);
export const PonudaOdbijena = event(
  "PonudaOdbijena",
  z.object({ ponudaId: Id, timestamp: Timestamp }),
);

export const NarudzbaZaprimljena = event(
  "NarudzbaZaprimljena",
  z.object({
    narudzbaId: Id,
    ponudaId: Id,
    klijentId: Id,
    plocicaId: Id,
    boje: z.array(ColourCode).min(1),
    povrsina: Povrsina,
    komada: Count.min(1),
    timestamp: Timestamp,
  }),
);
export const IzradaZapoceta = event(
  "IzradaZapoceta",
  z.object({
    serijaId: Id,
    vrstaId: Id,
    komada: Count.min(1),
    narudzbaId: Id.optional(),
    timestamp: Timestamp,
  }),
);
export const PlociceIzrezane = event(
  "PlociceIzrezane",
  z.object({ serijaId: Id, timestamp: Timestamp }),
);
export const BiskvitIspecen = event(
  "BiskvitIspecen",
  z.object({
    serijaId: Id,
    ispravnih: Count,
    skartiranih: Count,
    timestamp: Timestamp,
  }),
);
export const GlaziranjeZapoceto = event(
  "GlaziranjeZapoceto",
  z.object({
    serijaId: Id,
    narudzbaId: Id,
    vrstaId: Id,
    komada: Count.min(1),
    tehnika: Tehnika,
    timestamp: Timestamp,
  }),
);
export const GlazuraIspecena = event(
  "GlazuraIspecena",
  z.object({
    serijaId: Id,
    ispravnih: Count,
    skartiranih: Count,
    timestamp: Timestamp,
  }),
);
export const NarudzbaOtkazana = event(
  "NarudzbaOtkazana",
  z.object({ narudzbaId: Id, timestamp: Timestamp }),
);
export const NarudzbaIsporucena = event(
  "NarudzbaIsporucena",
  z.object({ narudzbaId: Id, timestamp: Timestamp }),
);

export const VisualisationRequested = event(
  "VisualisationRequested",
  z.object({
    visualisationId: Id,
    enquiryId: Id,
    clientId: Id,
    channelId: Id,
    tileId: Id,
    colours: z.array(ColourCode).min(1),
    finish: Povrsina,
    layout: Text.optional(),
    at: Timestamp,
  }),
);
export const VisualisationRendered = event(
  "VisualisationRendered",
  z.object({
    visualisationId: Id,
    enquiryId: Id,
    clientId: Id,
    photoId: Id,
    imageId: Id,
    at: Timestamp,
  }),
);
export const VisualisationFailed = event(
  "VisualisationFailed",
  z.object({
    visualisationId: Id,
    enquiryId: Id,
    clientId: Id,
    reason: Text,
    at: Timestamp,
  }),
);
