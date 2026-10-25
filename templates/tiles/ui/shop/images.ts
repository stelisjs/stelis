import {
  arabesqueId,
  carvedReliefId,
  curveId,
  fishScaleId,
  lineaId,
  moduleId,
  mouldedReliefId,
  ovalId,
  waveId,
} from "../../seedData.ts";
import kitchen from "./images/arabesque-kuhinja.jpg";
import arabesque from "./images/arabesque.jpg";
import carved from "./images/reljefne-rezbarene.jpg";
import curvePattern from "./images/curve-pozitiv-negativ.jpg";
import curveRoom from "./images/curve-prostor.jpg";
import curve from "./images/curve.jpg";
import fishScaleRoom from "./images/fish-scale-prostor.jpg";
import fishScale from "./images/fish-scale.jpg";
import lineaRoom from "./images/linea-prostor.jpg";
import linea from "./images/linea.jpg";
import moduleRoom from "./images/module-prostor.jpg";
import module from "./images/module.jpg";
import moulded from "./images/reljefne-kalup.jpg";
import ovalRoom from "./images/oval-prostor.jpg";
import oval from "./images/oval.jpg";
import waveRoom from "./images/wave-prostor.jpg";
import wave from "./images/wave.jpg";

export { default as cover } from "./images/naslovna.jpg";
export { default as workshop } from "./images/radiona.jpg";
export { default as glazeShelf } from "./images/proces.jpg";
export { default as founders } from "./images/o-nama.jpg";
export { default as sign } from "./images/kontakt.jpg";
export { kitchen };

const photos: Record<string, string> = {
  [arabesqueId]: arabesque,
  [ovalId]: oval,
  [fishScaleId]: fishScale,
  [lineaId]: linea,
  [moduleId]: module,
  [curveId]: curve,
  [waveId]: wave,
  [mouldedReliefId]: moulded,
  [carvedReliefId]: carved,
};

export function photoOf(tileId: string): string | undefined {
  return photos[tileId];
}

export interface Picture {
  src: string;
  alt: string;
}

const rooms: Record<string, Picture[]> = {
  [arabesqueId]: [{ src: kitchen, alt: "Arabesque pločice u kuhinji" }],
  [ovalId]: [{ src: ovalRoom, alt: "Oval pločice u kupaonici, bež i bijele" }],
  [fishScaleId]: [{ src: fishScaleRoom, alt: "Fish scale pločice iznad kuhinjske ploče" }],
  [lineaId]: [{ src: lineaRoom, alt: "Linea pločice u kuhinji" }],
  [moduleId]: [{ src: moduleRoom, alt: "Module pločice u kupaonici, White x Cobalt blue" }],
  [curveId]: [
    { src: curvePattern, alt: "Curve u kombinaciji pozitiva i negativa" },
    { src: curveRoom, alt: "Curve pločice složene u više smjerova" },
  ],
  [waveId]: [{ src: waveRoom, alt: "Wave pločice u kuhinji, u više boja" }],
};

export function galleryOf(tileId: string, name: string): Picture[] {
  const photo = photos[tileId];
  return [...(photo ? [{ src: photo, alt: name }] : []), ...(rooms[tileId] ?? [])];
}

const swatches = import.meta.glob<string>("./images/boje/*.jpg", {
  eager: true,
  import: "default",
});

const colourways: Record<string, [file: string, name: string][]> = {
  [arabesqueId]: [
    ["arabesque-moss", "Moss"],
    ["arabesque-warm-sun", "Warm Sun"],
    ["arabesque-aqua", "Aqua"],
    ["arabesque-clay-rose", "Clay Rose"],
    ["arabesque-sour-cherry", "Sour Cherry"],
    ["arabesque-indigo-gold", "Indigo Gold"],
  ],
  [ovalId]: [
    ["oval-beige", "Beige"],
    ["oval-bisque", "Bisque"],
    ["oval-white", "White"],
    ["oval-clay-rose-moss", "Clay Rose x Moss"],
    ["oval-beige-watergreen", "Beige x Watergreen"],
    ["oval-bisque-beige", "Bisque x Beige"],
  ],
  [fishScaleId]: [
    ["fish-scale-deep-green", "Deep Green"],
    ["fish-scale-honey", "Honey"],
    ["fish-scale-white", "White"],
    ["fish-scale-deep-green-beige", "Deep Green x Beige"],
    ["fish-scale-clay-rose-cherry", "Clay Rose x Cherry"],
    ["fish-scale-cherry-beige", "Cherry x Beige"],
    ["fish-scale-aquamarine-watergreen-petrolej", "Aquamarine x Watergreen x Petrolej"],
    ["fish-scale-rose-beige-green", "Rose x Beige x Green"],
    ["fish-scale-cobalt-sky-blue-bluegrey", "Cobalt x Sky blue x Bluegrey"],
  ],
  [lineaId]: [
    ["linea-terra", "Terra"],
    ["linea-honey", "Honey"],
    ["linea-white", "White"],
    ["linea-bisque", "Bisque"],
    ["linea-warm-yellow", "Warm Yellow"],
    ["linea-deep-green", "Deep Green"],
  ],
  [moduleId]: [
    ["module-blue-sky-brown", "Blue sky x Brown"],
    ["module-white-red", "White x Red"],
  ],
  [waveId]: [
    ["wave-black-white", "Black x White"],
    ["wave-white-red", "White x Red, mat"],
    ["wave-blue-white", "Blue x White, mat"],
  ],
};

export function colourwaysOf(tileId: string): Picture[] {
  return (colourways[tileId] ?? []).flatMap(([file, name]) => {
    const src = swatches[`./images/boje/${file}.jpg`];
    return src ? [{ src, alt: name }] : [];
  });
}
