import { COLOUR_CHART } from "../../events/colourChart.ts";
import type { Collection } from "../../events/schema.ts";

export const COLLECTIONS: {
  id: Collection;
  label: string;
  title: string;
  blurb: string;
}[] = [
  {
    id: "oblici",
    label: "Signature kolekcija",
    title: "Oblici",
    blurb:
      "Ručno rađene pločice dostupne u definiranim oblicima, uz mogućnost odabira boja i završnog finiša.",
  },
  {
    id: "oslikane",
    label: "Signature kolekcija",
    title: "Ručno oslikane",
    blurb:
      "Pločice s unaprijed osmišljenim motivima i mogućnošću prilagodbe boje i kombinacije motiva. Motiv se preslikava sitotiskom, a zatim se svaka pločica oslikava ručno, dio po dio, boja po boja.",
  },
  {
    id: "reljefne",
    label: "Premium kolekcija",
    title: "Reljefne pločice",
    blurb:
      "Reljefne pločice i kompleksniji projekti za prostore koji traže izrađeniji, autorski pristup.",
  },
];

export const FAQ: { q: string; a: string }[] = [
  {
    q: "Kako izgleda proces narudžbe?",
    a: "Odabir oblika, boja i završnog finiša, nakon čega slijedi ponuda, potvrda i ručna izrada pločica prema dogovorenom projektu.",
  },
  { q: "Koliko traje izrada?", a: "Rok izrade je okvirno 6 do 8 tjedana." },
  {
    q: "Mogu li dobiti pločice u točno određenoj nijansi?",
    a: `Da, uz ${COLOUR_CHART.length} boja iz karte boja možemo razviti i pločice u nijansi koju ste zamislili, uz nadoplatu ovisno o projektu.`,
  },
  {
    q: "Koja je razlika između vaše i industrijske pločice?",
    a: "Svaka pločica prolazi ručni proces izrade, zbog čega nosi karakter, dubinu i male varijacije koje industrijska proizvodnja ne može reproducirati.",
  },
  {
    q: "Što utječe na cijenu?",
    a: "Cijena ovisi o kompleksnosti projekta, količini boja, dimenzijama i razini prilagodbe.",
  },
  {
    q: "Radite li potpuno custom projekte?",
    a: "Da, izrađujemo i potpuno custom projekte prilagođene prostoru i ideji klijenta, od rekonstrukcije povijesnih pločica do novih motiva. Ako imate ideju, javite nam se.",
  },
  {
    q: "Organizirate li dostavu?",
    a: "Da, dostavu organiziramo u suradnji s logističkom službom, a pločice možete i osobno preuzeti u radioni.",
  },
  {
    q: "Radite li samo s arhitektima?",
    a: "Ne, radimo s arhitektima, dizajnerima interijera i privatnim klijentima koji traže autentične, ručno rađene materijale i individualan pristup prostoru.",
  },
];
