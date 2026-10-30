import { ArcElement, Chart, DoughnutController } from "chart.js";
import { useEffect, useRef, useState } from "react";
import { shapeOf } from "../../domain/shapes.ts";
import { ShapeOutline } from "../TileDrawing.tsx";
import { amount } from "./format.ts";
import {
  BUCKETS,
  demandOf,
  MATERIALS,
  neededOf,
  needsOf,
  sharesOf,
  toOrderOf,
  type Bucket,
  type Material,
} from "./componentsMock.ts";

export function Components() {
  return (
    <>
      <h1>Materijali</h1>
      <table className="materials">
        <thead>
          <tr>
            <th>Materijal</th>
            <th></th>
            <th>Na stanju</th>
            <th>U upotrebi</th>
            <th>Treba</th>
            <th>Za naručiti</th>
          </tr>
        </thead>
        <tbody>
          {MATERIALS.map((material) => (
            <MaterialRow key={material.materialId} material={material} />
          ))}
        </tbody>
      </table>

      <h1>Komponente</h1>
      <div className="tallies">
        {BUCKETS.map((bucket) => (
          <BucketCard key={bucket.bucketId} bucket={bucket} />
        ))}
      </div>
    </>
  );
}

Chart.register(DoughnutController, ArcElement);

function Allocation({
  demand,
  stock,
  size = 72,
}: {
  demand: number;
  stock: number;
  size?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const share = stock > 0 ? demand / stock : 0;
  const filled = Math.min(1, share);
  const over = demand > stock;
  useEffect(() => {
    if (!canvas.current) return;
    const chart = new Chart(canvas.current, {
      type: "doughnut",
      data: {
        datasets: [
          {
            data: [filled, 1 - filled],
            backgroundColor: [over ? "#c0392b" : "#5b8a4e", "#ebe7df"],
            borderWidth: 0,
          },
        ],
      },
      options: { responsive: false, cutout: "74%", events: [], animation: false },
    });
    return () => chart.destroy();
  }, [filled, over]);
  return (
    <span className={over ? "pie over" : "pie"}>
      <canvas ref={canvas} width={size} height={size} />
      <b style={{ fontSize: size / 4.8 }}>{stock > 0 ? `${Math.round(share * 100)}%` : "–"}</b>
    </span>
  );
}

function MaterialRow({ material }: { material: Material }) {
  const [open, setOpen] = useState(false);
  const toOrder = toOrderOf(material);
  const needs = needsOf(material);
  const quantity = (value: number) => `${amount(value)} ${material.unit}`;
  return (
    <>
      <tr className={open ? "open" : undefined} onClick={() => setOpen(!open)}>
        <td>
          <span className="chevron" />
          {material.name}
        </td>
        <td>
          <Allocation demand={material.inUse} stock={material.onHand} size={40} />
        </td>
        <td>{quantity(material.onHand)}</td>
        <td>{quantity(material.inUse)}</td>
        <td>{quantity(neededOf(material))}</td>
        <td className={toOrder > 0 ? "missing" : undefined}>
          {toOrder > 0 ? quantity(toOrder) : ""}
        </td>
      </tr>
      {open && (
        <tr className="needs">
          <td colSpan={6}>
            <ul>
              {needs.map(({ bucket, quantity: need }) => (
                <li key={bucket.bucketId}>
                  <span>{bucket.name}</span>
                  <em>{quantity(need)}</em>
                </li>
              ))}
              {needs.length === 0 && <li className="empty">Nijedna narudžba ga ne traži.</li>}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

function BucketCard({ bucket }: { bucket: Bucket }) {
  const shape = shapeOf(bucket.tileId);
  const shares = sharesOf(bucket);
  const demand = demandOf(bucket);
  const have = shares.reduce((sum, share) => sum + share.have, 0);
  const making = shares.reduce((sum, share) => sum + share.making, 0);
  const missing = demand - have - making;
  return (
    <details className="card tally">
      <summary>
        <h2>
          <span className="icon">
            {shape && (
              <ShapeOutline shape={shape} scale={36 / Math.max(shape.width, shape.height)} />
            )}
          </span>
          {bucket.name}
          <small>{bucket.size}</small>
        </h2>
        <div className="overview">
          <dl className="stats">
            <div>
              <dt>Na stanju</dt>
              <dd>{bucket.onHand}</dd>
            </div>
            <div>
              <dt>U izradi</dt>
              <dd>{bucket.inProgress}</dd>
            </div>
            <div>
              <dt>Traženo</dt>
              <dd>{demand}</dd>
            </div>
            <div>
              <dt>Još izraditi</dt>
              <dd className={missing > 0 ? "missing" : undefined}>{missing}</dd>
            </div>
          </dl>
          <Allocation demand={demand} stock={bucket.onHand + bucket.inProgress} />
        </div>
      </summary>
      <table>
        <thead>
          <tr>
            <th>Klijent</th>
            <th>Traženo</th>
            <th>Na stanju</th>
            <th>U izradi</th>
            <th>Još izraditi</th>
          </tr>
        </thead>
        <tbody>
          {shares.map(({ order, have, making, missing }) => (
            <tr key={order.orderId}>
              <td>{order.customer}</td>
              <td>{order.pieces}</td>
              <td>{have}</td>
              <td>{making}</td>
              <td className={missing > 0 ? "missing" : undefined}>{missing}</td>
            </tr>
          ))}
          {shares.length === 0 && (
            <tr>
              <td colSpan={5} className="empty">
                Nema narudžbi.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </details>
  );
}
