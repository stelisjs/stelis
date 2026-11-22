import { z } from "zod";

export const ASSISTANT = "assistant";
export const VISUALISER = "visualiser";
export const VISUALISATION_FAILED =
  "The visualisation failed. Please try again.";

export const Id = z.uuid();
export const Text = z.string().trim().min(1);
export const Email = z.email().trim().toLowerCase();
export const Quantity = z.number().positive();
export const Count = z.number().int().nonnegative();
export const Timestamp = z.iso.datetime();
export const Day = z.iso.date();
export const Colour = z.string().regex(/^#[0-9a-f]{6}$/i);

export const Kolekcija = z.enum(["oblici", "oslikane", "reljefne"]);
export type Kolekcija = z.infer<typeof Kolekcija>;

export const Povrsina = z.enum(["mat", "sjaj"]);
export type Povrsina = z.infer<typeof Povrsina>;

export const Tehnika = z.enum(["sprej", "kist", "oslikavanje"]);
export type Tehnika = z.infer<typeof Tehnika>;

export const Vjestina = z.enum([
  "oblikovanje",
  "rezanje",
  "glaziranje",
  "oslikavanje",
]);
export type Vjestina = z.infer<typeof Vjestina>;

export const ColourCode = z.string().regex(/^\d{3}$/);

export const CjenovniRazred = z.object({
  brojBoja: Count.min(1),
  cijenaPoM2: Quantity,
});
export type CjenovniRazred = z.infer<typeof CjenovniRazred>;

export const VrstaPlocice = z.object({
  vrstaId: Id,
  naziv: Text,
  sirinaMm: Quantity,
  visinaMm: Quantity,
  debljinaMm: Quantity,
  danaSusenja: Count.min(1),
  komadaPoM2: Quantity,
});
export type VrstaPlocice = z.infer<typeof VrstaPlocice>;

export const Plocica = z.object({
  plocicaId: Id,
  vrstaId: Id,
  naziv: Text,
  kolekcija: Kolekcija,
  dimenzije: Text,
  boja: Colour,
  cijene: z.array(CjenovniRazred).min(1),
  najviseBoja: Count.min(1),
  opis: z.string().trim(),
});
export type Plocica = z.infer<typeof Plocica>;

export const Materijal = z.object({
  materijalId: Id,
  naziv: Text,
  jedinica: Text,
  koristiSeZa: z.enum(["izrada", "glaziranje"]),
  poKomadu: z.record(Id, Quantity),
});
export type Materijal = z.infer<typeof Materijal>;

export const Kontakt = z.object({ ime: Text, email: Email });
export type Kontakt = z.infer<typeof Kontakt>;

export const Izbor = z.object({
  boje: z.array(ColourCode).min(1).max(6),
  povrsina: Povrsina,
  posebnaBoja: Text.optional(),
  slaganje: Text.optional(),
});
export type Izbor = z.infer<typeof Izbor>;

export const ObrazacUpita = z.object({
  ...Kontakt.shape,
  upitId: Id,
  plocicaId: Id,
  povrsinaM2: Quantity,
  ...Izbor.shape,
  adresa: Text.optional(),
  uzorak: z.boolean().optional(),
  poruka: z.string().trim(),
});
export type ObrazacUpita = z.infer<typeof ObrazacUpita>;

export const Dostava = z.enum(["kurir", "osobno"]);
export type Dostava = z.infer<typeof Dostava>;

export const NacrtUpita = z.object({
  upitId: Id,
  plocicaId: Id.optional(),
  boje: z.array(ColourCode).max(6),
  povrsina: Povrsina,
  slaganje: Text.optional(),
  posebnaBoja: z.string().trim(),
  povrsinaM2: z.number().nonnegative(),
  dostava: Dostava,
  adresa: z.string().trim(),
  uzorak: z.boolean(),
  ime: z.string().trim(),
  email: z.string().trim(),
  poruka: z.string().trim(),
});
export type NacrtUpita = z.infer<typeof NacrtUpita>;

export const ObrazacUzorka = z.object({ ...Kontakt.shape, plocicaId: Id });
export type ObrazacUzorka = z.infer<typeof ObrazacUzorka>;

export const UvjetiPonude = z.object({
  komada: Count.min(1),
  ukupno: Quantity,
  rokIzradeDana: Count.min(1),
  poruka: Text,
});
export type UvjetiPonude = z.infer<typeof UvjetiPonude>;

export const StatusPonude = z.enum([
  "nacrt",
  "poslana",
  "prihvacena",
  "odbijena",
]);
export type StatusPonude = z.infer<typeof StatusPonude>;
