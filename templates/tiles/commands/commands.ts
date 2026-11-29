import { attachmentSchema, command, query } from "stelisjs/events";
import { z } from "zod";
import {
  ColourCode,
  Count,
  Day,
  Email,
  NacrtUpita,
  ObrazacUpita,
  Povrsina,
  Id,
  Materijal,
  Tehnika,
  Quantity,
  UvjetiPonude,
  Vjestina,
  ObrazacUzorka,
  Text,
  Plocica,
  VrstaPlocice,
} from "../events/schema.ts";

export const ReadStudio = query("ReadStudio", z.object({}));

export const DodajVrstuPlocice = command(
  "DodajVrstuPlocice",
  VrstaPlocice.omit({ vrstaId: true }),
  {
    result: z.object({ vrstaId: Id }),
  },
);
export const IzmijeniVrstuPlocice = command(
  "IzmijeniVrstuPlocice",
  z.object({
    vrstaId: Id,
    ...VrstaPlocice.omit({ vrstaId: true }).partial().shape,
  }),
);
export const PovuciVrstuPlocice = command(
  "PovuciVrstuPlocice",
  z.object({ vrstaId: Id }),
);

export const DodajPlocicu = command(
  "DodajPlocicu",
  Plocica.omit({ plocicaId: true }),
  {
    result: z.object({ plocicaId: Id }),
  },
);
export const IzmijeniPlocicu = command(
  "IzmijeniPlocicu",
  z.object({
    plocicaId: Id,
    ...Plocica.omit({ plocicaId: true }).partial().shape,
  }),
);
export const PovuciPlocicu = command(
  "PovuciPlocicu",
  z.object({ plocicaId: Id }),
);

export const DodajMaterijal = command(
  "DodajMaterijal",
  z.object({
    naziv: Text,
    jedinica: Text,
    koristiSeZa: z.enum(["izrada", "glaziranje"]),
    poKomadu: z.record(Id, Quantity).default({}),
  }),
  { result: z.object({ materijalId: Id }) },
);
export const IzmijeniMaterijal = command(
  "IzmijeniMaterijal",
  z.object({
    materijalId: Id,
    ...Materijal.omit({ materijalId: true }).partial().shape,
  }),
);
export const ZaprimiZalihu = command(
  "ZaprimiZalihu",
  z.object({ materijalId: Id, kolicina: Quantity }),
);

export const ZatraziUzorak = command("ZatraziUzorak", ObrazacUzorka, {
  result: z.object({ klijentId: Id, uzorakId: Id }),
});
export const PosaljiUzorak = command(
  "PosaljiUzorak",
  z.object({ uzorakId: Id }),
);

export const SpremiUpit = command("SpremiUpit", NacrtUpita);
export const PosaljiUpit = command("PosaljiUpit", ObrazacUpita, {
  result: z.object({ klijentId: Id, upitId: Id }),
});
export const IzmijeniKlijenta = command(
  "IzmijeniKlijenta",
  z.object({ klijentId: Id, ime: Text.optional(), email: Email.optional() }),
);
export const DodajBiljesku = command(
  "DodajBiljesku",
  z.object({ klijentId: Id, tekst: Text }),
  {
    result: z.object({ biljeskaId: Id }),
  },
);

export const DodijeliVjestinu = command(
  "DodijeliVjestinu",
  z.object({ zaposlenik: Text, vjestina: Vjestina }),
);
export const OduzmiVjestinu = command(
  "OduzmiVjestinu",
  z.object({ zaposlenik: Text, vjestina: Vjestina }),
);
export const OdobriGodisnji = command(
  "OdobriGodisnji",
  z.object({ zaposlenik: Text, od: Day, do: Day }),
  { result: z.object({ godisnjiId: Id }) },
);
export const PomakniGodisnji = command(
  "PomakniGodisnji",
  z.object({ godisnjiId: Id, od: Day, do: Day }),
);
export const OtkaziGodisnji = command(
  "OtkaziGodisnji",
  z.object({ godisnjiId: Id }),
);

export const SastaviPonudu = command(
  "SastaviPonudu",
  z.object({ upitId: Id, ...UvjetiPonude.shape }),
  {
    result: z.object({ ponudaId: Id }),
  },
);
export const IzmijeniPonudu = command(
  "IzmijeniPonudu",
  z.object({ ponudaId: Id, ...UvjetiPonude.shape }),
);
export const PosaljiPonudu = command(
  "PosaljiPonudu",
  z.object({ ponudaId: Id }),
);
export const PrihvatiPonudu = command(
  "PrihvatiPonudu",
  z.object({ ponudaId: Id }),
  {
    result: z.object({ narudzbaId: Id }),
  },
);
export const OdbijiPonudu = command("OdbijiPonudu", z.object({ ponudaId: Id }));

export const ZapocniIzradu = command(
  "ZapocniIzradu",
  z.object({ vrstaId: Id, komada: Count.min(1), narudzbaId: Id.optional() }),
  { result: z.object({ serijaId: Id }) },
);
export const IzreziPlocice = command(
  "IzreziPlocice",
  z.object({ serijaId: Id }),
);
export const IspeciBiskvit = command(
  "IspeciBiskvit",
  z.object({ serijaId: Id, ispravnih: Count, skartiranih: Count }),
);
export const ZapocniGlaziranje = command(
  "ZapocniGlaziranje",
  z.object({ narudzbaId: Id, komada: Count.min(1), tehnika: Tehnika }),
  { result: z.object({ serijaId: Id }) },
);
export const IspeciGlazuru = command(
  "IspeciGlazuru",
  z.object({ serijaId: Id, ispravnih: Count, skartiranih: Count }),
);
export const OtkaziNarudzbu = command(
  "OtkaziNarudzbu",
  z.object({ narudzbaId: Id }),
);
export const IsporuciNarudzbu = command(
  "IsporuciNarudzbu",
  z.object({ narudzbaId: Id }),
);

export const RequestVisualisation = command(
  "RequestVisualisation",
  z.object({
    enquiryId: Id,
    clientId: Id,
    channelId: Id,
    tileId: Id,
    colours: z.array(ColourCode).min(1).max(6),
    finish: Povrsina,
    layout: Text.optional(),
    message: Text.describe("What the visualiser bot reads."),
    photo: attachmentSchema
      .optional()
      .describe(
        "A photo already uploaded; without one the bot takes the chat's last photo.",
      ),
  }),
  { result: z.object({ visualisationId: Id }) },
);

export const EndVisualiserSession = command(
  "EndVisualiserSession",
  z.object({ runId: Id.describe("The visualiser bot session that ended.") }),
);

export const GenerateImage = command(
  "GenerateImage",
  z.object({
    photoId: Id.describe(
      "The attachment id of the client's photo in this chat.",
    ),
    tileId: Id,
    colours: z.array(ColourCode).min(1).max(6),
    finish: Povrsina,
    samples: z
      .array(Text)
      .min(1)
      .max(3)
      .describe(
        "The tile's samples by the names in backticks under the client's message, not their paths, the best first.",
      ),
    prompt: Text.describe(
      "The editing instruction for the image model, in English: the surface you chose for the tiles, what stays untouched, and the scale.",
    ),
  }),
  { result: z.object({ attachmentId: Id }) },
);
