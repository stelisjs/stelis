import { leastColours } from "../../domain/estimate.ts";
import { Collection, Mesh } from "../../events/schema.ts";
import { colourCount } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

const COLLECTION_NAMES: Record<Collection, string> = {
  oblici: "Oblici",
  oslikane: "Ručno oslikane",
  reljefne: "Reljefne",
};

const MESH_NAMES: Record<Mesh, string> = {
  none: "bez mrežice",
  optional: "mrežica po izboru",
  included: "na mrežici",
};

export function Catalogue() {
  const catalogue = useStore((state) => state.catalogue);
  const { ListTile, RetireTile } = useCommands();
  const materials = Object.values(catalogue.materials);
  return (
    <>
      <h1>Pločice</h1>
      <table>
        <thead>
          <tr>
            <th></th>
            <th>Naziv</th>
            <th>Kolekcija</th>
            <th>Dimenzija</th>
            <th>€ / m²</th>
            <th>Boje</th>
            <th>Komada / m²</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {Object.values(catalogue.tiles).map((tile) => (
            <tr key={tile.tileId} className={tile.retired ? "retired" : undefined}>
              <td>
                <span className="swatch" style={{ background: tile.colour }} />
              </td>
              <td>{tile.name}</td>
              <td>{COLLECTION_NAMES[tile.collection]}</td>
              <td>{tile.size}</td>
              <td>
                {tile.pricing
                  .map((tier) => `${colourCount(tier.colours)}: ${tier.pricePerSqm}`)
                  .join(", ")}
              </td>
              <td>
                {leastColours(tile) === tile.maxColours
                  ? tile.maxColours
                  : `${leastColours(tile)}–${tile.maxColours}`}
                , {MESH_NAMES[tile.mesh]}
              </td>
              <td>{tile.piecesPerSqm}</td>
              <td>
                {tile.retired ? (
                  "povučeno"
                ) : (
                  <button onClick={() => RetireTile({ tileId: tile.tileId })}>Povuci</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Nova pločica</h2>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          const text = (name: string) => fields.get(name) as string;
          const pricePerSqm = Number(text("pricePerSqm"));
          ListTile({
            name: text("name"),
            collection: Collection.parse(text("collection")),
            size: text("size"),
            colour: text("colour"),
            pricing: [{ colours: 1, pricePerSqm }],
            maxColours: Number(text("maxColours")),
            mesh: Mesh.parse(text("mesh")),
            piecesPerSqm: Number(text("piecesPerSqm")),
            clayId: text("clayId"),
            glazeId: text("glazeId"),
            description: text("description"),
          });
          form.reset();
        }}
      >
        <div className="row">
          <label>
            Naziv
            <input name="name" required pattern=".*\S.*" />
          </label>
          <label>
            Kolekcija
            <select name="collection" required>
              {Collection.options.map((collection) => (
                <option key={collection} value={collection}>
                  {COLLECTION_NAMES[collection]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Dimenzija
            <input
              name="size"
              placeholder="14,5 × 14,5 cm, debljina 0,8 cm"
              required
              pattern=".*\S.*"
            />
          </label>
          <label>
            Boja za prikaz
            <input name="colour" type="color" defaultValue="#8a2a2e" />
          </label>
        </div>
        <div className="row">
          <label>
            € po m², jedna boja
            <input
              name="pricePerSqm"
              type="number"
              min="1"
              step="0.01"
              defaultValue={300}
              required
            />
          </label>
          <label>
            Najviše boja
            <input name="maxColours" type="number" min="1" max="6" defaultValue={1} required />
          </label>
          <label>
            Mrežica
            <select name="mesh" required>
              {Mesh.options.map((mesh) => (
                <option key={mesh} value={mesh}>
                  {MESH_NAMES[mesh]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Komada po m²
            <input name="piecesPerSqm" type="number" min="1" defaultValue={65} required />
          </label>
        </div>
        <div className="row">
          <label>
            Glina
            <select name="clayId" required>
              {materials.map((material) => (
                <option key={material.materialId} value={material.materialId}>
                  {material.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Glazura
            <select name="glazeId" required>
              {materials.map((material) => (
                <option key={material.materialId} value={material.materialId}>
                  {material.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Opis, kako ga čita klijent
          <textarea name="description" rows={2} />
        </label>
        <div className="row">
          <button>Dodaj pločicu</button>
        </div>
      </form>
    </>
  );
}
