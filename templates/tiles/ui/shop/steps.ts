import { COLOUR_CHART } from "../../events/colourChart.ts";

export interface Step {
  number: string;
  title: string;
  text: string;
  note?: string;
}

export const STEPS: Step[] = [
  {
    number: "01",
    title: "Odabir kolekcije i oblika",
    text: "Na stranici odabira usporedite oblike u istom mjerilu, njihove sheme slaganja i primjere boja iz kataloga te odaberete oblik ili motiv pločice. Ako niste sigurni što najbolje odgovara vašem prostoru, javite nam se pa zajedno pronađemo rješenje. Uzorak vam rado šaljemo poštom.",
  },
  {
    number: "02",
    title: "Odabir boja i završne obrade",
    text: `Zatim birate boje iz naše karte s ${COLOUR_CHART.length} boja i završnu obradu, mat ili sjaj, uz pregled kako odabrane boje izgledaju složene. Ako imate posebnu ideju ili tražite određenu nijansu, možemo razviti i potpuno custom boju.`,
    note: "Custom boja uz nadoplatu, ovisno o projektu.",
  },
  {
    number: "03",
    title: "Ponuda i potvrda projekta",
    text: "Na temelju odabira i kvadrature pripremamo ponudu i objavljujemo je na vašoj stranici, na kojoj je i prihvaćate. Nakon potvrde i uplate kreće izrada.",
  },
  {
    number: "04",
    title: "Ručna izrada u našoj radioni",
    text: "Pločice nastaju ručno u našoj radioni u Samoboru: rezanje, glaziranje, oslikavanje i pečenje u više faza. Rok izrade najčešće je 6 do 8 tjedana.",
    note: "Okvirni kapacitet u tom roku je 15 do 20 m². Radi se o ručnom procesu, pa rokovi ovise o opsegu projekta.",
  },
  {
    number: "05",
    title: "Isporuka",
    text: "Kada su pločice gotove, organiziramo dostavu u suradnji s logističkom službom ili osobno preuzimanje u radioni.",
  },
];
