import type { SquishShape } from "./catalog.js";

export interface Point {
  x: number;
  y: number;
}

export type ShapeOutline = (angle: number) => Point;

function circlePoint(angle: number) {
  return {
    x: Math.cos(angle),
    y: Math.sin(angle),
  };
}

type Curve = [Point, Point, Point, Point];

const PEBBLE_CURVES: Curve[] = [
  [
    { x: 0, y: -0.84 },
    { x: 0.46, y: -0.84 },
    { x: 0.82, y: -0.56 },
    { x: 0.82, y: -0.14 },
  ],
  [
    { x: 0.82, y: -0.14 },
    { x: 0.82, y: 0.34 },
    { x: 0.48, y: 0.74 },
    { x: 0, y: 0.74 },
  ],
  [
    { x: 0, y: 0.74 },
    { x: -0.48, y: 0.74 },
    { x: -0.82, y: 0.34 },
    { x: -0.82, y: -0.14 },
  ],
  [
    { x: -0.82, y: -0.14 },
    { x: -0.82, y: -0.56 },
    { x: -0.46, y: -0.84 },
    { x: 0, y: -0.84 },
  ],
];

const PEBBLE_STEPS = 24;

function pointOnCurve(curve: Curve, t: number): Point {
  const u = 1 - t;
  return {
    x:
      u ** 3 * curve[0].x +
      3 * u ** 2 * t * curve[1].x +
      3 * u * t ** 2 * curve[2].x +
      t ** 3 * curve[3].x,
    y:
      u ** 3 * curve[0].y +
      3 * u ** 2 * t * curve[1].y +
      3 * u * t ** 2 * curve[2].y +
      t ** 3 * curve[3].y,
  };
}

const PEBBLE_SEGMENTS = PEBBLE_CURVES.flatMap((curve) => {
  let previous = curve[0];
  return Array.from({ length: PEBBLE_STEPS }, (_, index) => {
    const current = pointOnCurve(curve, (index + 1) / PEBBLE_STEPS);
    const segment = {
      start: previous,
      edge: { x: current.x - previous.x, y: current.y - previous.y },
    };
    previous = current;
    return segment;
  });
});

const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;

function pebblePoint(angle: number) {
  const direction = { x: Math.cos(angle), y: Math.sin(angle) };
  let hit = 0;
  for (const { start, edge } of PEBBLE_SEGMENTS) {
    const denominator = cross(direction, edge);
    if (Math.abs(denominator) > 1e-7) {
      const distance = cross(start, edge) / denominator;
      const along = cross(start, direction) / denominator;
      if (distance > 0 && along >= 0 && along <= 1) {
        hit = Math.max(hit, distance);
      }
    }
  }
  return {
    x: (direction.x * hit) / 0.82,
    y: (direction.y * hit + 0.05) / 0.79,
  };
}

function squirclePoint(angle: number) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const radius =
    0.9128 / (Math.abs(cosine) ** 6 + Math.abs(sine) ** 6) ** (1 / 6);
  return {
    x: cosine * radius,
    y: sine * radius,
  };
}

function capsulePoint(angle: number) {
  const xDirection = Math.cos(angle);
  const yDirection = Math.sin(angle);
  const candidates: number[] = [];
  if (Math.abs(yDirection) > 1e-9) {
    const flatEdge = 0.62 / Math.abs(yDirection);
    if (Math.abs(flatEdge * xDirection) <= 0.42) {
      candidates.push(flatEdge);
    }
  }
  for (const capCenter of [-0.42, 0.42]) {
    const projection = capCenter * xDirection;
    const discriminant = projection ** 2 - (capCenter ** 2 - 0.62 ** 2);
    if (discriminant >= 0) {
      candidates.push(projection + Math.sqrt(discriminant));
    }
  }
  const distance = Math.max(...candidates);
  return {
    x: distance * xDirection,
    y: distance * yDirection,
  };
}

const TAU = Math.PI * 2;

const wave = (angle: number, frequency: number, cosine = 0, sine = 0) =>
  cosine * Math.cos(angle * frequency) + sine * Math.sin(angle * frequency);

function polarPoint(angle: number, radius: number) {
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
  };
}

function roundedPolygonPoint(
  angle: number,
  sides: number,
  radius: number,
  cornerRadius: number,
  rotation: number,
) {
  const ray = { x: Math.cos(angle), y: Math.sin(angle) };
  const halfInterior = ((sides - 2) * Math.PI) / (2 * sides);
  const tangentLength = cornerRadius / Math.tan(halfInterior);
  const centerInset = cornerRadius / Math.sin(halfInterior);
  let distance = Number.POSITIVE_INFINITY;

  for (let index = 0; index < sides; index++) {
    const vertexAngle = rotation + (index * TAU) / sides;
    const nextAngle = rotation + ((index + 1) * TAU) / sides;
    const vertex = {
      x: radius * Math.cos(vertexAngle),
      y: radius * Math.sin(vertexAngle),
    };
    const next = {
      x: radius * Math.cos(nextAngle),
      y: radius * Math.sin(nextAngle),
    };
    const edge = { x: next.x - vertex.x, y: next.y - vertex.y };
    const edgeLength = Math.hypot(edge.x, edge.y);
    const direction = { x: edge.x / edgeLength, y: edge.y / edgeLength };
    const start = {
      x: vertex.x + direction.x * tangentLength,
      y: vertex.y + direction.y * tangentLength,
    };
    const end = {
      x: next.x - direction.x * tangentLength,
      y: next.y - direction.y * tangentLength,
    };
    const segment = { x: end.x - start.x, y: end.y - start.y };
    const denominator = ray.x * segment.y - ray.y * segment.x;

    if (Math.abs(denominator) > 1e-9) {
      const alongRay =
        (start.x * segment.y - start.y * segment.x) / denominator;
      const alongEdge = (start.x * ray.y - start.y * ray.x) / denominator;
      if (alongRay >= 0 && alongEdge >= 0 && alongEdge <= 1) {
        distance = Math.min(distance, alongRay);
      }
    }

    const radial = { x: Math.cos(vertexAngle), y: Math.sin(vertexAngle) };
    const center = {
      x: vertex.x - radial.x * centerInset,
      y: vertex.y - radial.y * centerInset,
    };
    const projection = ray.x * center.x + ray.y * center.y;
    const discriminant =
      projection ** 2 - (center.x ** 2 + center.y ** 2 - cornerRadius ** 2);
    if (discriminant < 0) {
      continue;
    }
    const root = Math.sqrt(discriminant);
    for (const candidate of [projection - root, projection + root]) {
      if (candidate < 0) {
        continue;
      }
      const normalAngle = Math.atan2(
        candidate * ray.y - center.y,
        candidate * ray.x - center.x,
      );
      const arcDistance = Math.atan2(
        Math.sin(normalAngle - vertexAngle),
        Math.cos(normalAngle - vertexAngle),
      );
      if (Math.abs(arcDistance) <= Math.PI / sides) {
        distance = Math.min(distance, candidate);
      }
    }
  }

  return {
    x: ray.x * distance,
    y: ray.y * distance,
  };
}

function trianglePoint(angle: number) {
  return roundedPolygonPoint(angle, 3, 1.46, 0.34, -Math.PI / 2);
}

function hexagonPoint(angle: number) {
  return roundedPolygonPoint(angle, 6, 1.0802, 0.26, 0);
}

function squarePoint(angle: number) {
  return roundedPolygonPoint(angle, 4, 1.2536, 0.25, Math.PI / 4);
}

function pentagonPoint(angle: number) {
  return roundedPolygonPoint(angle, 5, 1.139, 0.25, -Math.PI / 2);
}

function octagonPoint(angle: number) {
  return roundedPolygonPoint(angle, 8, 1.0365, 0.2, Math.PI / 8);
}

function starPoint(angle: number) {
  const radius = 0.88 + 0.22 * Math.cos(angle * 5);
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
  };
}

function flowerPoint(angle: number) {
  const radius = 0.9375 + 0.1125 * Math.cos(angle * 8);
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
  };
}

const cloudBump = (
  angle: number,
  center: number,
  width: number,
  amount: number,
) => {
  const delta = Math.atan2(Math.sin(angle - center), Math.cos(angle - center));
  return amount * Math.exp(-(delta * delta) / (2 * width * width));
};

const cloudRadius = (a: number) =>
  0.8422387 +
  cloudBump(a, -1.57, 0.36, 0.16) +
  cloudBump(a, -0.72, 0.44, 0.12) -
  Math.max(0, Math.sin(a)) * 0.1 +
  wave(a, 1, -0.0323235, 0.0789311) +
  wave(a, 2, 0.0281204, 0.0050365) +
  wave(a, 3, 0.0116579, 0.0428747) +
  wave(a, 4, -0.0134179, -0.0169167) +
  wave(a, 5, -0.0102561, 0.049765) +
  wave(a, 6, -0.0038206, 0.0103565) +
  wave(a, 8, 0.0091071, -0.002668) +
  wave(a, 9, -0.0038829, 0.0016796) +
  wave(a, 10, 0.0064463, 0.0031359) +
  wave(a, 11, 0.0034112, 0.0022035) +
  wave(a, 12, 0.0007913, 0.0011971) +
  wave(a, 13, -0.0006873, -0.003813) +
  wave(a, 14, 0.0003652, 0.0005157) +
  wave(a, 15, 0.0009684, -0.0008358) +
  wave(a, 16, 0.0008058, -0.0008826) +
  wave(a, 17, 0.0010082, -0.0004585) +
  wave(a, 18, -0.0013058, 0.0000609) +
  wave(a, 19, -0.0003114, -0.0001693) +
  wave(a, 20, -0.0000504, -0.0002759);

const dropRadius = (a: number) =>
  0.7447678 +
  wave(a, 1, 0, 0.0890141) +
  wave(a, 2, -0.151536) +
  wave(a, 3, 0, 0.0773989) +
  wave(a, 4, 0.0443515) +
  wave(a, 5, 0, -0.0292999) +
  wave(a, 6, -0.0230356) +
  wave(a, 7, 0, 0.0181505) +
  wave(a, 8, 0.0130637) +
  wave(a, 9, 0, -0.009134) +
  wave(a, 10, -0.0070664) +
  wave(a, 11, 0, 0.0056967) +
  wave(a, 12, 0.0042896) +
  wave(a, 13, 0, -0.0029012) +
  wave(a, 14, -0.0020529) +
  wave(a, 15, 0, 0.0016059) +
  wave(a, 16, 0.0011353) +
  wave(a, 17, 0, -0.0005512) +
  wave(a, 18, -0.0001894) +
  wave(a, 19, 0, 0.000057) +
  wave(a, 20, -0.0001108) +
  wave(a, 21, 0, 0.0003802) +
  wave(a, 22, 0.0004395) +
  wave(a, 23, 0, -0.0004996) +
  wave(a, 24, -0.0005944) +
  wave(a, 25, 0, 0.0006431) +
  wave(a, 26, 0, 0.0006136) +
  wave(a, 27, 0, -0.0008002) +
  wave(a, 28, -0.0006186) +
  wave(a, 29, 0, 0.0007734) +
  wave(a, 30, 0, 0.0007272) +
  wave(a, 31, 0, -0.0006849);

function cloudPoint(angle: number) {
  return polarPoint(angle, cloudRadius(angle));
}

function dropPoint(angle: number) {
  return polarPoint(angle, dropRadius(angle));
}

const catRadius = (a: number) =>
  0.8437818 +
  wave(a, 1, 0, -0.040621) +
  wave(a, 3, 0, -0.038071) +
  wave(a, 4, -0.0508797) +
  wave(a, 5, 0, 0.0334423) +
  wave(a, 7, 0, 0.0275348) +
  wave(a, 8, 0.0345042) +
  wave(a, 9, 0, -0.0212507) +
  wave(a, 11, 0, -0.0153733) +
  wave(a, 12, -0.0180561) +
  wave(a, 13, 0, 0.0104229) +
  wave(a, 15, 0, 0.0066203) +
  wave(a, 16, 0.0072705) +
  wave(a, 17, 0, -0.0039374) +
  wave(a, 19, 0, -0.0021929) +
  wave(a, 20, -0.0022808) +
  wave(a, 21, 0, 0.0011456) +
  wave(a, 23, 0, 0.0005638) +
  wave(a, 24, 0.000539);

const ghostRadius = (a: number) =>
  0.8879889 +
  wave(a, 2, -0.0683074) +
  wave(a, 4, 0.0338336) +
  wave(a, 5, 0, 0.0403926) +
  wave(a, 6, -0.0239956) +
  wave(a, 8, -0.0067739) +
  wave(a, 10, -0.0036398) +
  wave(a, 12, -0.0023855) +
  wave(a, 14, -0.0017377) +
  wave(a, 16, -0.0013539) +
  wave(a, 18, -0.0011021) +
  wave(a, 20, -0.0009347) +
  wave(a, 22, -0.0008251) +
  wave(a, 24, -0.0007438) +
  wave(a, 26, -0.0006951) +
  wave(a, 28, -0.0006646);

const ufoRadius = (a: number) =>
  0.8598646 +
  wave(a, 1, 0, 0.1686754) +
  wave(a, 2, -0.0308688) +
  wave(a, 3, 0, 0.0169516) +
  wave(a, 4, 0.0130741) +
  wave(a, 5, 0, -0.0090619) +
  wave(a, 6, -0.0052607) +
  wave(a, 7, 0, 0.021205) +
  wave(a, 8, -0.0001659) +
  wave(a, 9, 0, 0.0014904) +
  wave(a, 10, 0.0019518) +
  wave(a, 11, 0, -0.0017363) +
  wave(a, 12, -0.0011182) +
  wave(a, 13, 0, 0.0003532) +
  wave(a, 14, -0.0003231) +
  wave(a, 15, 0, 0.0007263) +
  wave(a, 16, 0.0008503) +
  wave(a, 17, 0, -0.0006757) +
  wave(a, 18, -0.0003513) +
  wave(a, 19, 0, -0.0000351) +
  wave(a, 20, -0.0003394) +
  wave(a, 21, 0, 0.0004763) +
  wave(a, 22, 0.0004631) +
  wave(a, 23, 0, -0.000296) +
  wave(a, 24, -0.0000553);

const botRadius = (a: number) =>
  0.894271 +
  wave(a, 1, 0, 0.0773445) +
  wave(a, 2, 0.0113329) +
  wave(a, 3, 0, 0.077849) +
  wave(a, 4, 0.0059836) +
  wave(a, 5, 0, -0.0163545) +
  wave(a, 6, -0.0661846) +
  wave(a, 7, 0, 0.0254971) +
  wave(a, 8, 0.0104856) +
  wave(a, 9, 0, -0.0075892) +
  wave(a, 10, -0.0078926) +
  wave(a, 11, 0, 0.0083205) +
  wave(a, 12, -0.0014887) +
  wave(a, 13, 0, -0.0006156) +
  wave(a, 14, -0.0021853) +
  wave(a, 15, 0, 0.0012076) +
  wave(a, 16, 0.0007318);

function alienPoint(angle: number) {
  const radius =
    0.843547 +
    0.126532 * Math.sin(angle * 3) +
    0.030562 * Math.cos(angle * 7) -
    0.078627 * Math.sin(angle * 7);
  return polarPoint(angle, radius);
}

const lionRadius = (a: number) =>
  0.8559143 +
  wave(a, 1, 0, 0.025802) +
  wave(a, 2, 0.1260005) +
  wave(a, 3, 0, -0.092849) +
  wave(a, 4, 0.0063454) +
  wave(a, 5, 0, -0.0392755) +
  wave(a, 6, -0.0482486) +
  wave(a, 7, 0, 0.0213423) +
  wave(a, 8, -0.0267201) +
  wave(a, 9, 0, 0.0205997) +
  wave(a, 10, -0.0042196) +
  wave(a, 11, 0, -0.0070324) +
  wave(a, 12, -0.0103312) +
  wave(a, 13, 0, -0.0089657) +
  wave(a, 14, -0.0134167) +
  wave(a, 15, 0, 0.0050351) +
  wave(a, 16, -0.0016524) +
  wave(a, 17, 0, 0.0052174) +
  wave(a, 18, 0.0021842) +
  wave(a, 19, 0, -0.0018497) +
  wave(a, 20, -0.006038) +
  wave(a, 21, 0, 0.0002366) +
  wave(a, 22, -0.0071642) +
  wave(a, 23, 0, 0.0035524) +
  wave(a, 24, 0.0000034) +
  wave(a, 25, 0, -0.0006834) +
  wave(a, 26, 0.0006688) +
  wave(a, 27, 0, -0.0025335) +
  wave(a, 28, -0.0038505) +
  wave(a, 29, 0, 0.00239) +
  wave(a, 30, -0.0025543) +
  wave(a, 31, 0, 0.0027558);

const monkeyRadius = (a: number) =>
  0.8839422 +
  wave(a, 1, 0, 0.0075504) +
  wave(a, 2, 0.0567831) +
  wave(a, 3, 0, 0.0199997) +
  wave(a, 4, 0.0437135) +
  wave(a, 5, 0, 0.0256709) +
  wave(a, 6, 0.0270512) +
  wave(a, 7, 0, 0.0233791) +
  wave(a, 8, 0.0121207) +
  wave(a, 9, 0, 0.0151972) +
  wave(a, 10, 0.0025854) +
  wave(a, 11, 0, 0.005227) +
  wave(a, 12, -0.0006666) +
  wave(a, 13, 0, -0.0024715) +
  wave(a, 14, 0.00041) +
  wave(a, 15, 0, -0.0056949) +
  wave(a, 16, 0.0027287) +
  wave(a, 17, 0, -0.0047685) +
  wave(a, 18, 0.0036601) +
  wave(a, 19, 0, -0.0018595) +
  wave(a, 20, 0.0023347) +
  wave(a, 21, 0, 0.0005398) +
  wave(a, 22, -0.0002175) +
  wave(a, 23, 0, 0.0010327) +
  wave(a, 24, -0.0023101) +
  wave(a, 25, 0, -0.0001325) +
  wave(a, 26, -0.0026653) +
  wave(a, 27, 0, -0.0015822) +
  wave(a, 28, -0.0013333) +
  wave(a, 29, 0, -0.0019541) +
  wave(a, 30, 0.0004429) +
  wave(a, 31, 0, -0.0008702);

const mechaRadius = (a: number) =>
  0.8270027 +
  wave(a, 1, 0, 0.1503181) +
  wave(a, 2, 0.0309314) +
  wave(a, 3, 0, -0.0570965) +
  wave(a, 4, -0.1147072) +
  wave(a, 5, 0, -0.0222479) +
  wave(a, 6, -0.0448762) +
  wave(a, 7, 0, 0.0038864) +
  wave(a, 8, 0.0234528) +
  wave(a, 9, 0, 0.0055351) +
  wave(a, 10, 0.000782) +
  wave(a, 11, 0, 0.0065911) +
  wave(a, 12, -0.004355) +
  wave(a, 13, 0, 0.0061225) +
  wave(a, 14, 0.0037169) +
  wave(a, 15, 0, 0.0014958) +
  wave(a, 16, -0.0007349);

function catPoint(angle: number) {
  return polarPoint(angle, catRadius(angle));
}
function ghostPoint(angle: number) {
  return polarPoint(angle, ghostRadius(angle));
}
function ufoPoint(angle: number) {
  return polarPoint(angle, ufoRadius(angle));
}
function botPoint(angle: number) {
  return polarPoint(angle, botRadius(angle));
}
function lionPoint(angle: number) {
  return polarPoint(angle, lionRadius(angle));
}
function monkeyPoint(angle: number) {
  return polarPoint(angle, monkeyRadius(angle));
}
function mechaPoint(angle: number) {
  return polarPoint(angle, mechaRadius(angle));
}

const OUTLINES: Record<SquishShape, ShapeOutline> = {
  circle: circlePoint,
  pebble: pebblePoint,
  squircle: squirclePoint,
  capsule: capsulePoint,
  triangle: trianglePoint,
  hexagon: hexagonPoint,
  cloud: cloudPoint,
  drop: dropPoint,
  square: squarePoint,
  pentagon: pentagonPoint,
  octagon: octagonPoint,
  star: starPoint,
  cat: catPoint,
  ghost: ghostPoint,
  ufo: ufoPoint,
  flower: flowerPoint,
  bot: botPoint,
  alien: alienPoint,
  lion: lionPoint,
  monkey: monkeyPoint,
  mecha: mechaPoint,
};

export function shapeOutline(shape: SquishShape): ShapeOutline {
  return OUTLINES[shape];
}

export function blendOutlines(
  from: ShapeOutline,
  to: ShapeOutline,
  amount: number,
): ShapeOutline {
  const mix = (a: number, b: number) => a + (b - a) * amount;
  return (angle) => {
    const a = from(angle);
    const b = to(angle);
    return { x: mix(a.x, b.x), y: mix(a.y, b.y) };
  };
}
