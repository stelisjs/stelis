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
} from "./seedData.ts";

export interface Sample {
  file: string;
  glaze: string;
}

const colourway = (file: string, glaze: string): Sample => ({ file: `boje/${file}.jpg`, glaze });

export const COLOURWAYS: Record<string, Sample[]> = {
  [arabesqueId]: [
    colourway("arabesque-moss", "Moss"),
    colourway("arabesque-warm-sun", "Warm Sun"),
    colourway("arabesque-aqua", "Aqua"),
    colourway("arabesque-clay-rose", "Clay Rose"),
    colourway("arabesque-sour-cherry", "Sour Cherry"),
    colourway("arabesque-indigo-gold", "Indigo Gold"),
  ],
  [ovalId]: [
    colourway("oval-beige", "Beige"),
    colourway("oval-bisque", "Bisque"),
    colourway("oval-white", "White"),
    colourway("oval-clay-rose-moss", "Clay Rose x Moss"),
    colourway("oval-beige-watergreen", "Beige x Watergreen"),
    colourway("oval-bisque-beige", "Bisque x Beige"),
  ],
  [fishScaleId]: [
    colourway("fish-scale-deep-green", "Deep Green"),
    colourway("fish-scale-honey", "Honey"),
    colourway("fish-scale-white", "White"),
    colourway("fish-scale-deep-green-beige", "Deep Green x Beige"),
    colourway("fish-scale-clay-rose-cherry", "Clay Rose x Cherry"),
    colourway("fish-scale-cherry-beige", "Cherry x Beige"),
    colourway("fish-scale-aquamarine-watergreen-petrolej", "Aquamarine x Watergreen x Petrolej"),
    colourway("fish-scale-rose-beige-green", "Rose x Beige x Green"),
    colourway("fish-scale-cobalt-sky-blue-bluegrey", "Cobalt x Sky blue x Bluegrey"),
  ],
  [lineaId]: [
    colourway("linea-terra", "Terra"),
    colourway("linea-honey", "Honey"),
    colourway("linea-white", "White"),
    colourway("linea-bisque", "Bisque"),
    colourway("linea-warm-yellow", "Warm Yellow"),
    colourway("linea-deep-green", "Deep Green"),
  ],
  [moduleId]: [
    colourway("module-blue-sky-brown", "Blue sky x Brown"),
    colourway("module-white-red", "White x Red"),
  ],
  [waveId]: [
    colourway("wave-black-white", "Black x White"),
    colourway("wave-white-red", "White x Red, mat"),
    colourway("wave-blue-white", "Blue x White, mat"),
  ],
};

const PHOTOS: Record<string, Sample[]> = {
  [arabesqueId]: [
    { file: "arabesque.jpg", glaze: "a single deep wine red" },
    { file: "arabesque-kuhinja.jpg", glaze: "a single sage green, on a kitchen wall" },
  ],
  [ovalId]: [
    { file: "oval.jpg", glaze: "greens from pale celadon to bottle green, mixed at random" },
    { file: "oval-prostor.jpg", glaze: "beige and white in a checkerboard, on a bathroom wall" },
  ],
  [fishScaleId]: [
    { file: "fish-scale.jpg", glaze: "pale aqua, sky blue and mint, mixed at random" },
    { file: "fish-scale-prostor.jpg", glaze: "a single sea green, on a kitchen backsplash" },
  ],
  [lineaId]: [
    { file: "linea.jpg", glaze: "a single cream" },
    { file: "linea-prostor.jpg", glaze: "a single warm sand, on a kitchen wall" },
  ],
  [moduleId]: [
    { file: "module.jpg", glaze: "a white ground with a plum motif" },
    {
      file: "module-prostor.jpg",
      glaze: "a white ground with a cobalt blue motif, on bathroom walls",
    },
  ],
  [curveId]: [
    { file: "curve.jpg", glaze: "a white ground with a coral red motif" },
    {
      file: "curve-pozitiv-negativ.jpg",
      glaze: "a white ground with coral red corners that meet in a star",
    },
    {
      file: "curve-prostor.jpg",
      glaze: "a white ground with a coral red motif, laid in several directions",
    },
  ],
  [waveId]: [
    { file: "wave.jpg", glaze: "a white ground with a grey-green motif" },
    {
      file: "wave-prostor.jpg",
      glaze: "a white ground with ochre, cobalt, black and terracotta motifs, on a kitchen wall",
    },
  ],
  [mouldedReliefId]: [{ file: "reljefne-kalup.jpg", glaze: "a white relief, on a lounge wall" }],
  [carvedReliefId]: [
    { file: "reljefne-rezbarene.jpg", glaze: "a bronze gold relief, on a living room wall" },
  ],
};

export const SAMPLES: Record<string, Sample[]> = Object.fromEntries(
  Object.entries(PHOTOS).map(([tileId, photos]) => [
    tileId,
    [...photos, ...(COLOURWAYS[tileId] ?? [])],
  ]),
);
