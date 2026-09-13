import { useState } from "react";
import { ingredientCatalog, scanRecipe, type SavedRecipe, type State } from "../../events/projection.ts";
import { text, type Copy } from "./i18n.ts";

export function Pantry({ state, recipe, copy, onChat, onOpen, initialTab }: {
  state: State; recipe?: SavedRecipe; copy: Copy; initialTab: "pantry" | "index" | "recipe"; onChat(checkRecipe: boolean): void; onOpen(id: string): void;
}) {
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"pantry" | "index" | "recipe">(initialTab);
  const name = (value: Parameters<typeof text>[0]) => text(value, state.language);
  const filtered = ingredientCatalog(state).filter(item => name(item.name).toLocaleLowerCase(state.language).includes(search.toLocaleLowerCase(state.language)));
  const matches = recipe ? scanRecipe(state, recipe.recipe) : [];
  return <>
    <div className="tabs">
      {(["pantry", "index", ...(recipe ? ["recipe"] : [])] as const).map(value => <button key={value} className={tab === value ? "on" : ""}
        onClick={() => setTab(value as typeof tab)}>{value === "recipe" ? copy.recipeCheck : copy[value as "pantry" | "index"]}</button>)}
    </div>
    <div className="tab-body">
      {tab === "recipe" && <><p className="shopping">{matches.filter(item => item.available).length} / {matches.length} · {copy.presence}</p>
        <ul className="tracked">{matches.map(item => <li key={item.id}><span className="thumb">{name(item.name).slice(0, 1)}</span>
          <span className="who"><strong>{name(item.name)}</strong><small>{item.amount}</small></span>
          <span className={`stock ${item.pantry?.stock ?? "out"}`}>{item.available ? copy[item.pantry!.stock] : copy.missing}<small>{item.pantry?.quantity}</small></span>
        </li>)}</ul></>}
      {tab === "pantry" && <>
        {!state.pantry.length && <p className="muted">{copy.pantryEmpty}</p>}
        {(["pantry", "fridge", "freezer"] as const).map(location => {
          const items = state.pantry.filter(item => item.location === location);
          return items.length ? <section className="place" key={location}><h3>{location === "pantry" ? copy.pantryPlace : copy[location]}</h3>
            <ul className="stock-grid">{items.map(item => <li key={item.id} className={item.stock}>
              <span className="thumb">{name(item.name).slice(0, 1)}</span><strong>{name(item.name)}</strong><small>{item.quantity || copy.quantity}</small><span className={`stock ${item.stock}`}>{copy[item.stock]}</span>
            </li>)}</ul></section> : null;
        })}
      </>}
      {tab === "index" && <><input className="ingredient-search" aria-label={copy.search} placeholder={copy.search} value={search} onChange={event => setSearch(event.target.value)} />
        {!filtered.length && <p className="muted">{copy.noMatch}</p>}
        <ul className="ingredient-index">{filtered.map(item => <li key={item.id}><strong>{name(item.name)}</strong>
          {state.recipes.filter(saved => saved.recipe.ingredients.some(ingredient => ingredient.id === item.id)).map(saved =>
            <button className="link" key={saved.recipeId} onClick={() => onOpen(saved.recipeId)}>{name(saved.recipe.title)} →</button>)}
        </li>)}</ul></>}
    </div>
    <footer className="drawer-footer"><button className="action" onClick={() => onChat(tab === "recipe")}>{tab === "recipe" ? copy.check : copy.assistant}</button></footer>
  </>;
}
