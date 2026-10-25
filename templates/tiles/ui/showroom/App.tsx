import { useEffect } from "react";
import { EMAIL, INSTAGRAM, INSTAGRAM_URL } from "../shop/contact.ts";
import { CustomerPage } from "../shop/CustomerPage.tsx";
import { QuotePage } from "../shop/QuotePage.tsx";
import { useCommands, useStore } from "../shop/store.ts";
import { hashOf, parseHash } from "../shop/ui.ts";
import { Showroom } from "./Showroom.tsx";
import "./showroom.css";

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

  return (
    <>
      <header className="bar">
        <a href="#/" className="brand">
          Pločica <span>u vašem prostoru</span>
        </a>
        <nav>
          <a href={INSTAGRAM_URL}>@{INSTAGRAM}</a>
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
          <CustomerPage customerId={location.customerId} home="Vizualizator" />
        ) : location.page === "quote" ? (
          <QuotePage quoteId={location.quoteId} />
        ) : (
          <Showroom
            tileId={"tileId" in location ? location.tileId : undefined}
            enquiring={location.page === "enquiry"}
          />
        )}
      </main>
    </>
  );
}
