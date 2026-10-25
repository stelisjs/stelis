import { useEffect } from "react";
import { Catalogue } from "./Catalogue.tsx";
import { EMAIL, INSTAGRAM, INSTAGRAM_URL } from "./contact.ts";
import { CustomerPage } from "./CustomerPage.tsx";
import { ProcessPage } from "./ProcessPage.tsx";
import { QuotePage } from "./QuotePage.tsx";
import { ShapesPage } from "./ShapesPage.tsx";
import { useCommands, useStore } from "./store.ts";
import { TilePage } from "./TilePage.tsx";
import { hashOf, parseHash } from "./ui.ts";
import "./shop.css";

export function App() {
  const location = useStore((state) => state.location);
  const error = useStore((state) => state.error);
  const { Navigate, DismissError } = useCommands();

  useEffect(() => {
    const follow = () => Navigate({ location: parseHash(window.location.hash) });
    if (window.location.hash) follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [Navigate]);

  const hash = hashOf(location);
  useEffect(() => {
    if (window.location.hash !== hash) window.location.hash = hash;
  }, [hash]);

  const view = location.page === "shapes" ? location.page : hash;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  return (
    <>
      <header className="masthead">
        <a href="#/" className="brand">
          Pločica
        </a>
        <nav>
          <a href="#/" aria-current={location.page === "catalogue" || undefined}>
            Katalog
          </a>
          <a
            href="#/odabir"
            aria-current={
              location.page === "shapes" ||
              location.page === "tile" ||
              location.page === "enquiry" ||
              undefined
            }
          >
            Odabir pločica
          </a>
          <a href="#/proces" aria-current={location.page === "process" || undefined}>
            Proces narudžbe
          </a>
          <a href={`mailto:${EMAIL}`}>Kontakt</a>
        </nav>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
          <button onClick={DismissError}>Zatvori</button>
        </p>
      )}
      <main>
        {location.page === "catalogue" && <Catalogue />}
        {location.page === "process" && <ProcessPage />}
        {location.page === "shapes" && <ShapesPage tileId={location.tileId} />}
        {(location.page === "tile" || location.page === "enquiry") && (
          <TilePage key={location.tileId} tileId={location.tileId} step={location.page} />
        )}
        {location.page === "customer" && <CustomerPage customerId={location.customerId} />}
        {location.page === "quote" && <QuotePage quoteId={location.quoteId} />}
      </main>
      <footer className="colophon">
        <div>
          <strong>Pločica</strong>
          <span>Ručno rađene keramičke pločice, Samobor</span>
        </div>
        <div>
          <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
          <a href={INSTAGRAM_URL}>@{INSTAGRAM}</a>
        </div>
      </footer>
    </>
  );
}
