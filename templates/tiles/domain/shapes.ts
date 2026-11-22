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
} from "../seedData.ts";

export interface Placed {
  x: number;
  y: number;
  rotate: number;
  mirror: boolean;
  fills: number[];
}

export interface Layout {
  name: string;
  place: (colours: number) => Placed[];
}

export interface Shape {
  width: number;
  height: number;
  widthLabel?: string;
  outline: string;
  motifs: string[];
  view: number;
  layouts: Layout[];
}

const GAP = 0.3;

export function noise(...seed: number[]): number {
  const x =
    Math.sin(seed.reduce((sum, n, i) => sum + n * (12.9898 + i * 65.3), 0)) *
    43758.5453;
  return x - Math.floor(x);
}

const pick = (count: number, ...seed: number[]) =>
  Math.floor(noise(...seed) * count);
const odd = (n: number) => Math.abs(n) % 2 === 1;

type Cell = Partial<Omit<Placed, "fills">> & { fills: number[] };

function cover(
  view: number,
  stepX: number,
  stepY: number,
  cell: (col: number, row: number) => Cell,
): Placed[] {
  const tiles: Placed[] = [];
  for (let row = -1; row * stepY < view * 0.75 + stepY; row++) {
    for (let col = -1; col * stepX < view + stepX; col++) {
      const {
        x = 0,
        y = 0,
        rotate = 0,
        mirror = false,
        fills,
      } = cell(col, row);
      tiles.push({
        x: col * stepX + x,
        y: row * stepY + y,
        rotate,
        mirror,
        fills,
      });
    }
  }
  return tiles;
}

const mixed = (colours: number, col: number, row: number) => [
  pick(colours, col, row),
];

function plain(
  width: number,
  height: number,
  view: number,
  name = "Ravno",
): Layout {
  return {
    name,
    place: (colours) =>
      cover(view, width + GAP, height + GAP, (col, row) => ({
        fills: mixed(colours, col, row),
      })),
  };
}

const arabesque: Shape = {
  width: 14.5,
  height: 14.5,
  outline:
    "M7.25 0C7.25 3 14.5 4.25 14.5 7.25C14.5 10.25 7.25 11.5 7.25 14.5C7.25 11.5 0 10.25 0 7.25C0 4.25 7.25 3 7.25 0Z",
  motifs: [],
  view: 58,
  layouts: [
    {
      name: "Mreža",
      place: (colours) =>
        cover(58, 14.5, 7.25, (col, row) => ({
          x: odd(row) ? 7.25 : 0,
          fills: mixed(colours, col, row),
        })),
    },
  ],
};

const oval: Shape = {
  width: 5.3,
  height: 17.5,
  outline: "M0 2.65A2.65 2.65 0 0 1 5.3 2.65V14.85A2.65 2.65 0 0 1 0 14.85Z",
  motifs: [],
  view: 45,
  layouts: [
    {
      name: "U pomaku",
      place: (colours) =>
        cover(45, 5.3 + GAP, 17.5 + GAP, (col, row) => ({
          y: odd(col) ? (17.5 + GAP) / 2 : 0,
          fills: mixed(colours, col, row),
        })),
    },
    plain(5.3, 17.5, 45),
  ],
};

const fishScale: Shape = {
  width: 14.5,
  height: 13,
  outline:
    "M0 6.5A7.25 6.5 0 0 1 14.5 6.5A7.25 6.5 0 0 0 7.25 13A7.25 6.5 0 0 0 0 6.5Z",
  motifs: [],
  view: 58,
  layouts: [
    {
      name: "Ljuske",
      place: (colours) =>
        cover(58, 14.5, 6.5, (col, row) => ({
          x: odd(row) ? 7.25 : 0,
          fills: mixed(colours, col, row),
        })),
    },
  ],
};

const linea: Shape = {
  width: 0.9,
  height: 15.5,
  widthLabel: "0,8–1 cm",
  outline: "M0 0H0.9V15.5H0Z",
  motifs: [],
  view: 30,
  layouts: [
    {
      name: "Ravno",
      place: (colours) =>
        cover(30, 0.9 + 0.2, 15.5 + GAP, (col, row) => ({
          fills: mixed(colours, col, row),
        })),
    },
    {
      name: "Razlomljeno",
      place: (colours) =>
        cover(30, 0.9 + 0.2, 15.5 + GAP, (col, row) => ({
          y: noise(col, 3) * (15.5 + GAP),
          fills: mixed(colours, col, row),
        })),
    },
  ],
};

const module: Shape = {
  width: 15.5,
  height: 15.5,
  outline: "M0 0H15.5V15.5H0Z",
  motifs: ["M15.5 0V15.5H7Z"],
  view: 62,
  layouts: [
    {
      name: "Modularno",
      place: () =>
        cover(62, 15.5 + GAP, 15.5 + GAP, (col, row) => {
          const swap = pick(2, col, row, 1);
          return { rotate: 90 * pick(4, col, row, 2), fills: [swap, 1 - swap] };
        }),
    },
  ],
};

const curve: Shape = {
  width: 10,
  height: 20,
  outline: "M0 0H10V20H0Z",
  motifs: ["M0 0A10 10 0 0 1 0 20Z"],
  view: 60,
  layouts: [
    {
      name: "Krugovi",
      place: () =>
        cover(60, 10 + GAP, 20 + GAP, (col) => ({
          mirror: !odd(col),
          fills: [0, 1],
        })),
    },
    {
      name: "Pozitiv / negativ",
      place: () =>
        cover(60, 10 + GAP, 20 + GAP, (col, row) => ({
          mirror: !odd(col),
          fills: odd(row) ? [1, 0] : [0, 1],
        })),
    },
  ],
};

const wave: Shape = {
  width: 15.5,
  height: 15.5,
  outline: "M0 0H15.5V15.5H0Z",
  motifs: ["M0 0C1.5 8.5 14 8.5 15.5 0Z", "M0 15.5C1.5 7 14 7 15.5 15.5Z"],
  view: 62,
  layouts: [
    {
      name: "Val",
      place: (colours) =>
        cover(62, 15.5 + GAP, 15.5 + GAP, (col, row) => ({
          rotate: 90 * pick(2, col, row, 4),
          fills: [
            0,
            1 + pick(colours - 1, col, row, 5),
            1 + pick(colours - 1, col, row, 6),
          ],
        })),
    },
  ],
};

const relief: Shape = {
  width: 15,
  height: 15,
  outline: "M0 0H15V15H0Z",
  motifs: [],
  view: 60,
  layouts: [plain(15, 15, 60)],
};

const shapes: Record<string, Shape> = {
  [arabesqueId]: arabesque,
  [ovalId]: oval,
  [fishScaleId]: fishScale,
  [lineaId]: linea,
  [moduleId]: module,
  [curveId]: curve,
  [waveId]: wave,
  [mouldedReliefId]: relief,
  [carvedReliefId]: relief,
};

export function shapeOf(tileId: string): Shape | undefined {
  return shapes[tileId];
}
