import { useEffect, useRef } from "react";
import { EMAIL, INSTAGRAM, INSTAGRAM_URL } from "./contact.ts";
import { CustomerPage } from "./CustomerPage.tsx";
import { OrderPage } from "./OrderPage.tsx";
import { QuotePage } from "./QuotePage.tsx";
import { useCommands, useStore } from "./store.ts";
import { hashOf, parseHash } from "./ui.ts";
import { jump } from "./jump.ts";
import { Showroom } from "./Showroom.tsx";
import "./base.css";
import "./showroom.css";

const SECTIONS = [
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
  const arrived = useRef(false);
  useEffect(() => {
    arrived.current ||= hash === hashOf(parseHash(window.location.hash));
    if (arrived.current && window.location.hash !== hash) window.location.hash = hash;
  }, [hash]);

  const home = location.page === "home";

  return (
    <>
      <header className="masthead">
        <a href="#/" className="brand">
          Pločica
        </a>
        <nav>
          {home &&
            SECTIONS.map(([id, label]) => (
              <a key={id} href={`#${id}`} onClick={jump}>
                {label}
              </a>
            ))}
          <a href="#/narudzba" aria-current={location.page === "order" || undefined}>
            Narudžba
          </a>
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
        ) : location.page === "order" ? (
          <OrderPage tileId={location.tileId} />
        ) : (
          <Showroom />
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
