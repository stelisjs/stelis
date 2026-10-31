import { useState } from "react";
import { BUCKETS, MATERIALS, needsOf, sharesOf } from "./componentsMock.ts";
import { StockBoard } from "./StockBoard.tsx";

export function Components() {
  const [materials, setMaterials] = useState(MATERIALS);
  return (
    <StockBoard
      materials={materials.map((material) => ({ ...material, needs: needsOf(material) }))}
      buckets={BUCKETS.map((bucket) => ({ ...bucket, shares: sharesOf(bucket) }))}
      onReceive={(materialId, quantity) =>
        setMaterials(
          materials.map((material) =>
            material.materialId === materialId
              ? { ...material, onHand: material.onHand + quantity }
              : material,
          ),
        )
      }
    />
  );
}
