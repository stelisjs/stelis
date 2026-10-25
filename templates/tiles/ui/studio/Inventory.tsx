import { reorderQuantity } from "../../domain/estimate.ts";
import type { Stock } from "../../projections/catalogue.ts";
import { amount } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

export function Inventory() {
  const materials = useStore((state) => state.catalogue.materials);
  const { AddMaterial } = useCommands();
  return (
    <>
      <h1>Materijali</h1>
      <table>
        <thead>
          <tr>
            <th>Materijal</th>
            <th>Na stanju</th>
            <th>Po komadu</th>
            <th>Naručiti ispod</th>
            <th>Za naručiti</th>
            <th>Nova dostava</th>
          </tr>
        </thead>
        <tbody>
          {Object.values(materials).map((material) => (
            <MaterialRow key={material.materialId} material={material} />
          ))}
        </tbody>
      </table>

      <h2>Novi materijal</h2>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          AddMaterial({
            name: fields.get("name") as string,
            unit: fields.get("unit") as string,
            perPiece: Number(fields.get("perPiece")),
            reorderLevel: Number(fields.get("reorderLevel")),
          });
          form.reset();
        }}
      >
        <label>
          Naziv
          <input name="name" required pattern=".*\S.*" />
        </label>
        <label>
          Jedinica
          <input name="unit" defaultValue="kg" required pattern=".*\S.*" />
        </label>
        <label>
          Po komadu
          <input name="perPiece" type="number" min="0" step="0.001" defaultValue={0.05} required />
        </label>
        <label>
          Naručiti ispod
          <input name="reorderLevel" type="number" min="0" step="0.1" defaultValue={4} required />
        </label>
        <button>Dodaj</button>
      </form>
    </>
  );
}

function MaterialRow({ material }: { material: Stock }) {
  const { ReceiveStock } = useCommands();
  const toOrder = reorderQuantity(material);
  return (
    <tr className={toOrder === undefined ? undefined : "low"}>
      <td>{material.name}</td>
      <td>
        {amount(material.onHand)} {material.unit}
      </td>
      <td>
        {amount(material.perPiece)} {material.unit}
      </td>
      <td>
        {amount(material.reorderLevel)} {material.unit}
      </td>
      <td>{toOrder === undefined ? "" : `${amount(toOrder)} ${material.unit}`}</td>
      <td>
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            ReceiveStock({
              materialId: material.materialId,
              quantity: Number(new FormData(form).get("quantity")),
            });
            form.reset();
          }}
        >
          <input
            name="quantity"
            type="number"
            min="0.001"
            step="0.001"
            placeholder={material.unit}
            required
          />
          <button>Dodaj na stanje</button>
        </form>
      </td>
    </tr>
  );
}
