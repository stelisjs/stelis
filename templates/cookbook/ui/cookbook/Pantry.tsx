import { useMemo } from "react";
import { useShallow } from "stelisjs/react";
import {
  ingredientCatalog,
  pantryToggle,
  scanRecipe,
  type SavedRecipe,
  type State as Book,
} from "../../events/projection.ts";
import type { PantryTab } from "../../events/schema.ts";
import { text, type Copy } from "./i18n.ts";
import { recipePage } from "./state.ts";
import { useCommands, useStore } from "./store.ts";

export function Pantry({
  book,
  recipe,
  copy,
}: {
  book: Book;
  recipe?: SavedRecipe;
  copy: Copy;
}) {
  const { tab, search, pending, failed } = useStore(
    useShallow((state) => ({
      tab: state.pantryTab,
      search: state.search,
      pending: state.pendingStock,
      failed: state.failedStock,
    })),
  );
  const { ChoosePantryTab, OpenRecipe, SearchIngredients, SetStock } =
    useCommands();
  const name = (value: Parameters<typeof text>[0]) =>
    text(value, book.language);
  const thumb = (item: { name: Parameters<typeof text>[0]; image?: string }) =>
    item.image ? (
      <img className="thumb" src={item.image} alt="" />
    ) : (
      <span className="thumb">{name(item.name).slice(0, 1)}</span>
    );
  const catalog = useMemo(() => ingredientCatalog(book), [book]);
  const query = search.toLocaleLowerCase(book.language);
  const filtered = catalog.filter((item) =>
    name(item.name).toLocaleLowerCase(book.language).includes(query),
  );
  const matches = recipe ? scanRecipe(book, recipe.recipe) : [];
  const toggleStock = (
    ingredient: { id: string; name: Parameters<typeof text>[0] },
    have: boolean,
  ) => SetStock({ item: pantryToggle(book, ingredient, have) });
  const tabs: PantryTab[] = recipe
    ? ["pantry", "index", "recipe"]
    : ["pantry", "index"];
  return (
    <>
      <div className="tabs">
        {tabs.map((value) => (
          <button
            key={value}
            className={tab === value ? "on" : ""}
            onClick={() => ChoosePantryTab({ tab: value })}
          >
            {value === "recipe" ? copy.recipeCheck : copy[value]}
          </button>
        ))}
      </div>
      <div className="tab-body">
        {tab === "recipe" && (
          <>
            <p className="shopping">
              {matches.filter((item) => item.available).length} /{" "}
              {matches.length} · {copy.presence}
            </p>
            <ul className="tracked">
              {matches.map((item) => (
                <li key={item.id}>
                  <label className="ingredient-have">
                    <input
                      type="checkbox"
                      checked={item.available}
                      disabled={pending.includes(item.id)}
                      aria-label={name(item.name)}
                      onChange={(event) =>
                        toggleStock(item, event.target.checked)
                      }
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
                  {failed.includes(item.id) && (
                    <small className="field-error">
                      {copy.pantryUpdateFailed}
                    </small>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === "pantry" && (
          <>
            {!book.pantry.length && <p className="muted">{copy.pantryEmpty}</p>}
            {(["pantry", "fridge", "freezer"] as const).map((location) => {
              const items = book.pantry.filter(
                (item) => item.location === location,
              );
              return items.length ? (
                <section className="place" key={location}>
                  <h3>
                    {location === "pantry" ? copy.pantryPlace : copy[location]}
                  </h3>
                  <ul className="stock-grid">
                    {items.map((item) => (
                      <li key={item.id} className={item.stock}>
                        {thumb({
                          name: item.name,
                          image: book.ingredientImages[item.id],
                        })}
                        <strong>{name(item.name)}</strong>
                        <small>{item.quantity || copy.quantity}</small>
                        <span className={`stock ${item.stock}`}>
                          {copy[item.stock]}
                        </span>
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
              onChange={(event) =>
                SearchIngredients({ query: event.target.value })
              }
            />
            {!filtered.length && <p className="muted">{copy.noMatch}</p>}
            <ul className="ingredient-index">
              {filtered.map((item) => {
                const stocked = book.pantry.find(
                  (entry) => entry.id === item.id,
                );
                const have = stocked !== undefined && stocked.stock !== "out";
                return (
                  <li key={item.id}>
                    <label className="ingredient-have">
                      <input
                        type="checkbox"
                        checked={have}
                        disabled={pending.includes(item.id)}
                        onChange={(event) =>
                          toggleStock(item, event.target.checked)
                        }
                      />
                      {thumb(item)}
                      <strong>{name(item.name)}</strong>
                    </label>
                    {failed.includes(item.id) && (
                      <small className="field-error">
                        {copy.pantryUpdateFailed}
                      </small>
                    )}
                    {book.recipes
                      .filter((saved) =>
                        saved.recipe.ingredients.some(
                          (ingredient) => ingredient.id === item.id,
                        ),
                      )
                      .map((saved) => (
                        <button
                          className="link"
                          key={saved.recipeId}
                          onClick={() =>
                            OpenRecipe({
                              page: recipePage(book.recipes, saved.recipeId),
                            })
                          }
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
