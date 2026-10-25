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
import { COLOURWAYS } from "../../samples.ts";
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

export function colourwaysOf(tileId: string): Picture[] {
  return (COLOURWAYS[tileId] ?? []).flatMap(({ file, glaze }) => {
    const src = swatches[`./images/${file}`];
    return src ? [{ src, alt: glaze }] : [];
  });
}
