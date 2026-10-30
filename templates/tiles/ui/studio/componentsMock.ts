import {
  arabesqueId,
  fishScaleId,
  lineaId,
  moduleId,
  mouldedReliefId,
  ovalId,
} from "../../seedData.ts";

export interface Bucket {
  bucketId: string;
  name: string;
  size: string;
  tileId: string;
  onHand: number;
  inProgress: number;
}

export interface MockOrder {
  orderId: string;
  bucketId: string;
  customer: string;
  pieces: number;
  colours: string[];
}

export const BUCKETS: Bucket[] = [
  {
    bucketId: "arabesque",
    name: "Arabesque",
    size: "14,5 × 14,5 cm",
    tileId: arabesqueId,
    onHand: 140,
    inProgress: 50,
  },
  {
    bucketId: "fish-scale",
    name: "Fish scale",
    size: "13 × 14,5 cm",
    tileId: fishScaleId,
    onHand: 64,
    inProgress: 120,
  },
  {
    bucketId: "module",
    name: "Module",
    size: "15,5 × 15,5 cm",
    tileId: moduleId,
    onHand: 0,
    inProgress: 90,
  },
  {
    bucketId: "oval",
    name: "Oval",
    size: "17,5 × 5,3 cm",
    tileId: ovalId,
    onHand: 180,
    inProgress: 0,
  },
  {
    bucketId: "linea",
    name: "Linea",
    size: "15,5 × 1 cm",
    tileId: lineaId,
    onHand: 120,
    inProgress: 0,
  },
  {
    bucketId: "relief",
    name: "Reljefne iz kalupa",
    size: "15 × 15 cm",
    tileId: mouldedReliefId,
    onHand: 20,
    inProgress: 20,
  },
];

export const ORDERS: MockOrder[] = [
  { orderId: "o-1", bucketId: "arabesque", customer: "Anna Keller", pieces: 120, colours: ["004"] },
  { orderId: "o-2", bucketId: "arabesque", customer: "Petra Novak", pieces: 96, colours: ["009"] },
  {
    orderId: "o-3",
    bucketId: "fish-scale",
    customer: "Marko Horvat",
    pieces: 210,
    colours: ["005", "010"],
  },
  { orderId: "o-4", bucketId: "fish-scale", customer: "Studio Vrt", pieces: 64, colours: ["002"] },
  {
    orderId: "o-5",
    bucketId: "module",
    customer: "Hotel Lipa",
    pieces: 320,
    colours: ["007", "003"],
  },
  { orderId: "o-6", bucketId: "module", customer: "Kavana Luna", pieces: 80, colours: ["001"] },
  {
    orderId: "o-7",
    bucketId: "oval",
    customer: "Ivana Babić",
    pieces: 150,
    colours: ["006", "000"],
  },
  { orderId: "o-8", bucketId: "relief", customer: "Vila Sunce", pieces: 60, colours: ["000"] },
];

export const ordersOf = (bucket: Bucket) =>
  ORDERS.filter((order) => order.bucketId === bucket.bucketId);

export const demandOf = (bucket: Bucket) =>
  ordersOf(bucket).reduce((sum, order) => sum + order.pieces, 0);

export interface Share {
  order: MockOrder;
  have: number;
  making: number;
  missing: number;
}

export const sharesOf = (bucket: Bucket): Share[] => {
  let stock = bucket.onHand;
  let making = bucket.inProgress;
  return ordersOf(bucket).map((order) => {
    const have = Math.min(order.pieces, stock);
    stock -= have;
    const inProgress = Math.min(order.pieces - have, making);
    making -= inProgress;
    return { order, have, making: inProgress, missing: order.pieces - have - inProgress };
  });
};

export interface Material {
  materialId: string;
  name: string;
  unit: string;
  onHand: number;
  inUse: number;
  needs: Record<string, number>;
}

export const MATERIALS: Material[] = [
  {
    materialId: "clay",
    name: "Glina na paleti",
    unit: "kg",
    onHand: 240,
    inUse: 60,
    needs: { arabesque: 18, "fish-scale": 54, module: 155, relief: 30 },
  },
  {
    materialId: "gloss",
    name: "Osnova sjajne glazure",
    unit: "kg",
    onHand: 20,
    inUse: 6,
    needs: { arabesque: 1.5, "fish-scale": 4.5, module: 12 },
  },
  {
    materialId: "matte",
    name: "Osnova mat glazure",
    unit: "kg",
    onHand: 3,
    inUse: 1,
    needs: { relief: 2.4 },
  },
  {
    materialId: "pigments",
    name: "Pigmenti po boji",
    unit: "kg",
    onHand: 4.2,
    inUse: 0.8,
    needs: { arabesque: 0.2, "fish-scale": 0.6, module: 1.4, relief: 0.1 },
  },
  {
    materialId: "mesh",
    name: "Mrežica",
    unit: "m²",
    onHand: 12,
    inUse: 3,
    needs: { "fish-scale": 1.2, module: 6.2 },
  },
  {
    materialId: "boxes",
    name: "Kutije",
    unit: "kom.",
    onHand: 30,
    inUse: 10,
    needs: { arabesque: 6, "fish-scale": 10, module: 14, relief: 3 },
  },
];

export interface Need {
  bucket: Bucket;
  quantity: number;
}

export const needsOf = (material: Material): Need[] =>
  BUCKETS.flatMap((bucket) => {
    const quantity = material.needs[bucket.bucketId];
    return quantity ? [{ bucket, quantity }] : [];
  });

export const neededOf = (material: Material) =>
  needsOf(material).reduce((sum, need) => sum + need.quantity, 0);

export const toOrderOf = (material: Material) =>
  Math.max(0, neededOf(material) - (material.onHand - material.inUse));
