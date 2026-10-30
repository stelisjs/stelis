import { useEffect } from "react";
import { Assistant } from "./Assistant.tsx";
import { Catalogue } from "./Catalogue.tsx";
import { Clients } from "./Clients.tsx";
import { Components } from "./Components.tsx";
import { Enquiries } from "./Enquiries.tsx";
import { Inventory } from "./Inventory.tsx";
import { Production } from "./Production.tsx";
import { useCommands, useStore } from "./store.ts";
import { hashOf, parseHash, VIEW_NAMES, VIEWS } from "./ui.ts";
import "./studio.css";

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

  useEffect(() => {
    if (window.location.hash !== hashOf(location)) window.location.hash = hashOf(location);
  }, [location]);

  return (
    <div className="studio">
      <nav className="views">
        <span className="brand">Radiona</span>
        {VIEWS.map((view) => (
          <a key={view} href={`#/${view}`} aria-current={location.view === view}>
            {VIEW_NAMES[view]}
          </a>
        ))}
      </nav>
      {error && (
        <p className="error" role="alert">
          {error}
          <button onClick={DismissError}>Zatvori</button>
        </p>
      )}
      <main>
        {location.view === "enquiries" && <Enquiries enquiryId={location.enquiryId} />}
        {location.view === "clients" && <Clients customerId={location.customerId} />}
        {location.view === "production" && <Production />}
        {location.view === "components" && <Components />}
        {location.view === "inventory" && <Inventory />}
        {location.view === "catalogue" && <Catalogue />}
      </main>
      <Assistant />
    </div>
  );
}
