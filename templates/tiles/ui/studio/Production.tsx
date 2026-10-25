import { daysPerPiece, kilnYield, piecesQueued } from "../../domain/estimate.ts";
import type { Batch, Order } from "../../projections/production.ts";
import { Colours } from "./Enquiries.tsx";
import { day } from "../../utils/format.ts";
import { amount } from "./format.ts";
import { FINISH_NAMES } from "../../domain/labels.ts";
import { useCommands, useStore } from "./store.ts";

const today = () => new Date().toISOString().slice(0, 10);

export function Production() {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const production = useStore((state) => state.production);
  const orders = Object.values(production.orders);
  const open = orders.filter((order) => !order.shippedAt);
  const shipped = orders.filter((order) => order.shippedAt).reverse();
  return (
    <>
      <dl className="stats">
        <dt>Iskoristivost peći</dt>
        <dd>{Math.round(kilnYield(production) * 100)}%</dd>
        <dt>Dana po komadu</dt>
        <dd>{amount(daysPerPiece(production))}</dd>
        <dt>Komada u redu</dt>
        <dd>{piecesQueued(production)}</dd>
      </dl>

      <h1>U izradi</h1>
      {open.length === 0 && <p className="empty">Peć je slobodna.</p>}
      {open.map((order) => (
        <OrderCard key={order.orderId} order={order} />
      ))}

      <h1>Isporučeno</h1>
      <ul className="rows">
        {shipped.map((order) => (
          <li key={order.orderId}>
            <span>
              {clients.customers[order.customerId]?.name}, {order.pieces} ×{" "}
              {catalogue.tiles[order.tileId]?.name}
            </span>
            <em>{order.shippedAt && day(order.shippedAt)}</em>
          </li>
        ))}
        {shipped.length === 0 && <li className="empty">Još ništa nije isporučeno.</li>}
      </ul>
    </>
  );
}

function OrderCard({ order }: { order: Order }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const production = useStore((state) => state.production);
  const { ScheduleBatch, ShipOrder } = useCommands();
  const { orderId } = order;
  const batches = Object.values(production.batches).filter((batch) => batch.orderId === orderId);
  const good = batches.reduce((sum, batch) => sum + (batch.good ?? 0), 0);
  const scheduled = batches.reduce((sum, batch) => sum + batch.pieces, 0);
  const customer = clients.customers[order.customerId];
  const tile = catalogue.tiles[order.tileId];

  return (
    <section className="card">
      <h2>
        {customer?.name}: {order.pieces} × {tile?.name}
        <small>
          <Colours codes={order.colours} /> {FINISH_NAMES[order.finish]}
        </small>
      </h2>
      <p>
        Zakazano za pečenje {scheduled} kom., ispravnih zasad {good} kom. Naručeno{" "}
        {day(order.placedAt)}
      </p>
      <table>
        <thead>
          <tr>
            <th>Datum pečenja</th>
            <th>Komada</th>
            <th>Ispravno</th>
            <th>Škart</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {batches.map((batch) => (
            <BatchRow key={batch.batchId} batch={batch} />
          ))}
        </tbody>
      </table>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          ScheduleBatch({
            orderId,
            pieces: Number(form.get("pieces")),
            kilnDate: form.get("kilnDate") as string,
          });
        }}
      >
        <label>
          Komada
          <input
            name="pieces"
            type="number"
            min="1"
            defaultValue={Math.max(1, order.pieces - scheduled)}
            required
          />
        </label>
        <label>
          Datum pečenja
          <input name="kilnDate" type="date" defaultValue={today()} required />
        </label>
        <button>Zakaži seriju</button>
        <button type="button" disabled={good < order.pieces} onClick={() => ShipOrder({ orderId })}>
          Isporuči narudžbu
        </button>
      </form>
    </section>
  );
}

function BatchRow({ batch }: { batch: Batch }) {
  const { RecordFiring } = useCommands();
  if (batch.firedAt)
    return (
      <tr>
        <td>{day(batch.kilnDate)}</td>
        <td>{batch.pieces}</td>
        <td>{batch.good}</td>
        <td>{batch.rejected}</td>
        <td>pečeno</td>
      </tr>
    );
  return (
    <tr>
      <td>{day(batch.kilnDate)}</td>
      <td>{batch.pieces}</td>
      <td colSpan={3}>
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault();
            const good = Number(new FormData(event.currentTarget).get("good"));
            RecordFiring({
              batchId: batch.batchId,
              good,
              rejected: batch.pieces - good,
            });
          }}
        >
          <input
            name="good"
            type="number"
            min="0"
            max={batch.pieces}
            placeholder="ispravnih komada"
            required
          />
          <button>Upiši pečenje</button>
        </form>
      </td>
    </tr>
  );
}
