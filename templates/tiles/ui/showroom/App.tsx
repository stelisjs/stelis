import { useEffect } from "react";
import { EMAIL, INSTAGRAM, INSTAGRAM_URL } from "../shop/contact.ts";
import { CustomerPage } from "../shop/CustomerPage.tsx";
import { QuotePage } from "../shop/QuotePage.tsx";
import { useCommands, useStore } from "../shop/store.ts";
import { hashOf, parseHash } from "../shop/ui.ts";
import { jump } from "./jump.ts";
import { Showroom } from "./Showroom.tsx";
import "../shop/shop.css";
import "./showroom.css";

const SECTIONS = [
  ["vas-prostor", "Vaš prostor"],
  ["kolekcije", "Kolekcije"],
  ["proces", "Proces narudžbe"],
  ["o-nama", "O nama"],
];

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

  const client = location.page === "customer" || location.page === "quote";

  return (
    <>
      <header className="masthead">
        <a href="#/" className="brand">
          Pločica
        </a>
        <nav>
          {!client &&
            SECTIONS.map(([id, label]) => (
              <a key={id} href={`#${id}`} onClick={jump}>
                {label}
              </a>
            ))}
          <a href={`mailto:${EMAIL}`}>Kontakt</a>
        </nav>
      </header>
      {error && (
        <p className="toast" role="alert">
          {error}
          <button onClick={DismissError}>Zatvori</button>
        </p>
      )}
      <main>
        {location.page === "customer" ? (
          <CustomerPage customerId={location.customerId} home="Početna" />
        ) : location.page === "quote" ? (
          <QuotePage quoteId={location.quoteId} />
        ) : (
          <Showroom
            tileId={"tileId" in location ? location.tileId : undefined}
            enquiring={location.page === "enquiry"}
          />
        )}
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
