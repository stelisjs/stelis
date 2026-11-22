import { useEffect, useRef } from "react";
import { EMAIL, INSTAGRAM, INSTAGRAM_URL } from "./contact.ts";
import { CustomerPage } from "./CustomerPage.tsx";
import { OrderPage } from "./OrderPage.tsx";
import { QuotePage } from "./QuotePage.tsx";
import { useCommands, useStore } from "./store.ts";
import { parsePath, pathOf } from "./ui.ts";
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
    const follow = () =>
      Navigate({ location: parsePath(window.location.pathname) });
    const click = (event: MouseEvent) => {
      const link =
        event.target instanceof Element ? event.target.closest("a") : null;
      if (
        !link ||
        link.origin !== window.location.origin ||
        link.target ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      window.history.pushState(null, "", link.pathname);
      follow();
    };
    if (window.location.pathname !== "/") {
      follow();
    }
    window.addEventListener("popstate", follow);
    document.addEventListener("click", click);
    return () => {
      window.removeEventListener("popstate", follow);
      document.removeEventListener("click", click);
    };
  }, [Navigate]);

  const path = pathOf(location);
  const arrived = useRef(false);
  useEffect(() => {
    arrived.current ||= path === pathOf(parsePath(window.location.pathname));
    if (arrived.current && window.location.pathname !== path) {
      window.history.pushState(null, "", path);
    }
  }, [path]);

  const home = location.page === "home";

  return (
    <>
      <header className="masthead">
        <a href="/" className="brand">
          Pločica
        </a>
        <nav>
          {home &&
            SECTIONS.map(([id, label]) => (
              <a key={id} href={`#${id}`} onClick={jump}>
                {label}
              </a>
            ))}
          <a
            href="/narudzba"
            aria-current={location.page === "order" || undefined}
          >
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
          <OrderPage enquiryId={location.enquiryId} tileId={location.tileId} />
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
