import { useMemo, useState } from "react";
import { useStelisClient } from "stelisjs/react";
import { UpdatePantry } from "../../commands/commands.ts";
import {
  ingredientCatalog,
  pantryToggle,
  scanRecipe,
  type SavedRecipe,
  type State,
} from "../../events/projection.ts";
import { text, type Copy } from "./i18n.ts";

export function Pantry({
  state,
  recipe,
  copy,
  onOpen,
  initialTab,
}: {
  state: State;
  recipe?: SavedRecipe;
  copy: Copy;
  initialTab: "pantry" | "index" | "recipe";
  onOpen(id: string): void;
}) {
  const client = useStelisClient();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"pantry" | "index" | "recipe">(initialTab);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const name = (value: Parameters<typeof text>[0]) => text(value, state.language);
  const thumb = (item: { name: Parameters<typeof text>[0]; image?: string }) =>
    item.image ? (
      <img className="thumb" src={item.image} alt="" />
    ) : (
      <span className="thumb">{name(item.name).slice(0, 1)}</span>
    );
  const catalog = useMemo(() => ingredientCatalog(state), [state]);
  const query = search.toLocaleLowerCase(state.language);
  const filtered = catalog.filter((item) =>
    name(item.name).toLocaleLowerCase(state.language).includes(query),
  );
  const matches = recipe ? scanRecipe(state, recipe.recipe) : [];
  const toggleStock = async (
    ingredient: { id: string; name: Parameters<typeof text>[0] },
    have: boolean,
  ) => {
    setPending((prev) => new Set(prev).add(ingredient.id));
    setFailed((prev) => {
      if (!prev.has(ingredient.id)) return prev;
      const next = new Set(prev);
      next.delete(ingredient.id);
      return next;
    });
    try {
      const outcome = await client.send(
        UpdatePantry.create({ items: [pantryToggle(state, ingredient, have)] }),
        { await: true },
      );
      if (outcome.status !== "done") throw new Error("Pantry update rejected");
    } catch {
      setFailed((prev) => new Set(prev).add(ingredient.id));
    } finally {
      setPending((prev) => {
        const next = new Set(prev);
        next.delete(ingredient.id);
        return next;
      });
    }
  };
  return (
    <>
      <div className="tabs">
        {(["pantry", "index", ...(recipe ? ["recipe"] : [])] as const).map((value) => (
          <button
            key={value}
            className={tab === value ? "on" : ""}
            onClick={() => setTab(value as typeof tab)}
          >
            {value === "recipe" ? copy.recipeCheck : copy[value as "pantry" | "index"]}
          </button>
        ))}
      </div>
      <div className="tab-body">
        {tab === "recipe" && (
          <>
            <p className="shopping">
              {matches.filter((item) => item.available).length} / {matches.length} · {copy.presence}
            </p>
            <ul className="tracked">
              {matches.map((item) => (
                <li key={item.id}>
                  <label className="ingredient-have">
                    <input
                      type="checkbox"
                      checked={item.available}
                      disabled={pending.has(item.id)}
                      aria-label={name(item.name)}
                      onChange={(event) => void toggleStock(item, event.target.checked)}
                    />
                  </label>
                  {thumb(item)}
                  <span className="who">
                    <strong>{name(item.name)}</strong>
                    <small>{item.amount}</small>
                  </span>
                  <span className={`stock ${item.pantry?.stock ?? "out"}`}>
                    {item.available ? copy[item.pantry!.stock] : copy.missing}
                    <small>{item.pantry?.quantity}</small>
                  </span>
                  {failed.has(item.id) && (
                    <small className="field-error">{copy.pantryUpdateFailed}</small>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === "pantry" && (
          <>
            {!state.pantry.length && <p className="muted">{copy.pantryEmpty}</p>}
            {(["pantry", "fridge", "freezer"] as const).map((location) => {
              const items = state.pantry.filter((item) => item.location === location);
              return items.length ? (
                <section className="place" key={location}>
                  <h3>{location === "pantry" ? copy.pantryPlace : copy[location]}</h3>
                  <ul className="stock-grid">
                    {items.map((item) => (
                      <li key={item.id} className={item.stock}>
                        {thumb({ name: item.name, image: state.ingredientImages[item.id] })}
                        <strong>{name(item.name)}</strong>
                        <small>{item.quantity || copy.quantity}</small>
                        <span className={`stock ${item.stock}`}>{copy[item.stock]}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null;
            })}
          </>
        )}
        {tab === "index" && (
          <>
            <input
              className="ingredient-search"
              aria-label={copy.search}
              placeholder={copy.search}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {!filtered.length && <p className="muted">{copy.noMatch}</p>}
            <ul className="ingredient-index">
              {filtered.map((item) => {
                const stocked = state.pantry.find((entry) => entry.id === item.id);
                const have = stocked !== undefined && stocked.stock !== "out";
                return (
                  <li key={item.id}>
                    <label className="ingredient-have">
                      <input
                        type="checkbox"
                        checked={have}
                        disabled={pending.has(item.id)}
                        onChange={(event) => void toggleStock(item, event.target.checked)}
                      />
                      {thumb(item)}
                      <strong>{name(item.name)}</strong>
                    </label>
                    {failed.has(item.id) && (
                      <small className="field-error">{copy.pantryUpdateFailed}</small>
                    )}
                    {state.recipes
                      .filter((saved) =>
                        saved.recipe.ingredients.some((ingredient) => ingredient.id === item.id),
                      )
                      .map((saved) => (
                        <button
                          className="link"
                          key={saved.recipeId}
                          onClick={() => onOpen(saved.recipeId)}
                        >
                          {name(saved.recipe.title)} →
                        </button>
                      ))}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
