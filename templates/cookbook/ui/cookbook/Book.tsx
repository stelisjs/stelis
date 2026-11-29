import type { ReactNode } from "react";
import type { SavedRecipe } from "../../events/projection.ts";
import type { Language } from "../../events/schema.ts";
import { text, type Copy } from "./i18n.ts";
import { Icon, type Glyph } from "./icons.tsx";
import { recipePage } from "./state.ts";
import { useCommands, useStore } from "./store.ts";

export function Page({
  side,
  className = "",
  children,
}: {
  side: "left" | "right";
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`page ${side} ${className}`}>
      <div className="page-body">{children}</div>
    </section>
  );
}
export function Cover({
  recipes,
  language,
  copy,
}: {
  recipes: SavedRecipe[];
  language: Language;
  copy: Copy;
}) {
  const { OpenChannel, OpenRecipe } = useCommands();
  const latest = recipes.toReversed();
  const lead = latest[0];
  const date = coverDate(language).format(
    lead ? new Date(lead.addedAt) : new Date(),
  );
  return (
    <>
      <section className="page left blank" aria-hidden="true" />
      <Page side="right" className="cover">
        {lead?.recipe.images[0] ? (
          <img className="cover-hero" src={lead.recipe.images[0]} alt="" />
        ) : (
          <div className="cover-hero placeholder" />
        )}
        <div className="cover-ink">
          <header className="masthead">
            <span className="kicker">{copy.personal}</span>
            <h1>{copy.title}</h1>
            <span className="issue">
              {date} · {recipes.length}{" "}
              {recipes.length === 1 ? copy.recipeSingular : copy.recipeCount}
            </span>
          </header>
          {latest.length ? (
            <ul className="cover-lines">
              {latest.slice(0, 4).map((item, index) => (
                <li key={item.recipeId} className={index === 0 ? "lead" : ""}>
                  <button
                    onClick={() =>
                      OpenRecipe({ page: recipePage(recipes, item.recipeId) })
                    }
                  >
                    <span className="kicker">
                      {copy.sections[item.recipe.section]}
                    </span>
                    <span className="line">
                      {text(item.recipe.title, language)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="cover-empty">
              <p>{copy.first}</p>
              <button className="link" onClick={OpenChannel}>
                {copy.add} →
              </button>
            </div>
          )}
        </div>
      </Page>
    </>
  );
}
export function Contents({
  recipes,
  language,
  copy,
}: {
  recipes: SavedRecipe[];
  language: Language;
  copy: Copy;
}) {
  const { OpenChannel, TurnPage } = useCommands();
  return (
    <>
      <Page side="left" className="colophon">
        <span className="kicker">{copy.colophon}</span>
        <h2>{copy.how}</h2>
        <p>{copy.about}</p>
        <p>{copy.recipeHelp}</p>
        <p>{copy.ingredientHelp}</p>
        <button className="link" onClick={OpenChannel}>
          {copy.add} →
        </button>
      </Page>
      <Page side="right" className="contents">
        <span className="kicker">{copy.inIssue}</span>
        <h2>{copy.contents}</h2>
        {!recipes.length && <p className="muted">{copy.empty}</p>}
        {Object.entries(copy.sections).map(([section, label]) => {
          const entries = recipes
            .map((item, index) => ({ item, index }))
            .filter(({ item }) => item.recipe.section === section);
          return entries.length ? (
            <section className="toc-section" key={section}>
              <h3>{label}</h3>
              <ol>
                {entries.map(({ item, index }) => (
                  <li key={item.recipeId}>
                    <button onClick={() => TurnPage({ page: index + 2 })}>
                      <span className="title">
                        {text(item.recipe.title, language)}
                      </span>
                      <span className="leader" />
                      <span className="page-ref">{(index + 2) * 2}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          ) : null;
        })}
      </Page>
    </>
  );
}
export function RecipeSpread({
  item,
  language,
  copy,
}: {
  item: SavedRecipe;
  language: Language;
  copy: Copy;
}) {
  const { recipe } = item;
  const image = useStore((state) => state.image);
  const brokenImages = useStore((state) => state.brokenImages);
  const { MarkImageBroken, ShowImage } = useCommands();
  const currentImage = recipe.images[image % Math.max(1, recipe.images.length)];
  const facts: [Glyph, string, string | undefined][] = [
    ["prep", copy.prep, recipe.prepTime],
    ["cook", copy.cook, recipe.cookTime],
    ["serves", copy.serves, recipe.servings],
    [
      "difficulty",
      copy.difficulty,
      recipe.difficulty ? text(recipe.difficulty, language) : undefined,
    ],
    ["protein", copy.protein, recipe.protein],
    ["carbs", copy.carbs, recipe.carbs],
    ["fat", copy.fat, recipe.fat],
  ];
  return (
    <>
      <Page side="left" className="recipe-left">
        <header className="recipe-head">
          <span className="kicker section">
            {copy.sections[recipe.section]}
          </span>
          <h2>{text(recipe.title, language)}</h2>
        </header>
        <dl className="recipe-facts" aria-label={copy.facts}>
          {facts.map(([glyph, label, value]) => (
            <div className="fact" key={glyph}>
              <Icon glyph={glyph} />
              <dt>{label}</dt>
              <dd>{value ?? "·"}</dd>
            </div>
          ))}
        </dl>
        <div className="hero-frame gallery">
          {currentImage && !brokenImages.includes(currentImage) ? (
            <img
              className="hero"
              src={currentImage}
              alt={text(recipe.title, language)}
              onError={() => MarkImageBroken({ image: currentImage })}
            />
          ) : (
            <div className="hero placeholder">
              <span>{text(recipe.title, language).slice(0, 1)}</span>
            </div>
          )}
          {recipe.images.length > 1 && (
            <>
              <button
                className="hero-turn prev"
                aria-label={copy.imagePrevious}
                onClick={() =>
                  ShowImage({
                    index:
                      (image + recipe.images.length - 1) % recipe.images.length,
                  })
                }
              >
                ‹
              </button>
              <button
                className="hero-turn next"
                aria-label={copy.imageNext}
                onClick={() =>
                  ShowImage({ index: (image + 1) % recipe.images.length })
                }
              >
                ›
              </button>
            </>
          )}
        </div>
      </Page>
      <Page side="right" className="recipe-working">
        <section className="recipe-ingredients">
          <h3>{copy.ingredientList}</h3>
          <ul>
            {recipe.ingredients.map((item) => (
              <li key={item.id}>
                <span className="measure">{item.amount}</span>
                <span className="name">{text(item.name, language)}</span>
              </li>
            ))}
          </ul>
          {recipe.source && (
            <a
              className="recipe-source"
              href={recipe.source}
              target="_blank"
              rel="noreferrer"
            >
              {copy.source} ↗
            </a>
          )}
        </section>
        <section className="method">
          <h3>{copy.method}</h3>
          <ol>
            {recipe.steps.map((step, index) => (
              <li key={index}>
                <span className="step-number">{index + 1}</span>
                <p>{text(step, language)}</p>
              </li>
            ))}
          </ol>
        </section>
      </Page>
    </>
  );
}

const coverDates = new Map<Language, Intl.DateTimeFormat>();

function coverDate(language: Language): Intl.DateTimeFormat {
  let format = coverDates.get(language);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(language, {
      month: "long",
      year: "numeric",
    });
    coverDates.set(language, format);
  }
  return format;
}
