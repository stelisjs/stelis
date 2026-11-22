import {
  CalendarDays,
  ChartGantt,
  CircleAlert,
  Inbox,
  LayoutGrid,
  Settings as SettingsIcon,
  Users,
  Warehouse,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect } from "react";
import { Assistant } from "./Assistant.tsx";
import { Calendar } from "./Calendar.tsx";
import { Catalogue } from "./Catalogue.tsx";
import { Clients } from "./Clients.tsx";
import { Alert, AlertAction, AlertTitle } from "./components/ui/alert.tsx";
import { Button } from "./components/ui/button.tsx";
import { Separator } from "./components/ui/separator.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "./components/ui/sidebar.tsx";
import { Enquiries } from "./Enquiries.tsx";
import { Inventory } from "./Inventory.tsx";
import { Plan } from "./Plan.tsx";
import { variablesOf } from "./schemes.ts";
import { Settings, SettingsSidebar } from "./Settings.tsx";
import { useCommands, useStore } from "./store.ts";
import {
  hashOf,
  parseHash,
  SECTION_NAMES,
  VIEW_NAMES,
  VIEWS,
  type View,
} from "./ui.ts";
import "./studio.css";

const VIEW_ICONS: Record<View, LucideIcon> = {
  enquiries: Inbox,
  clients: Users,
  plan: ChartGantt,
  calendar: CalendarDays,
  inventory: Warehouse,
  catalogue: LayoutGrid,
  settings: SettingsIcon,
};

export function App() {
  const location = useStore((state) => state.location);
  const error = useStore((state) => state.error);
  const colour = useStore((state) => state.colour);
  const { Navigate, DismissError, FinishGoogleConnect } = useCommands();

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const state = search.get("state");
    if (state === null) {
      return;
    }
    window.history.replaceState(null, "", window.location.pathname);
    FinishGoogleConnect({
      state,
      ...(search.has("code") && { code: search.get("code")! }),
      ...(search.has("error") && { error: search.get("error")! }),
    });
  }, [FinishGoogleConnect]);

  useEffect(() => {
    const follow = () =>
      Navigate({ location: parseHash(window.location.hash) });
    if (window.location.hash) {
      follow();
    }
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [Navigate]);

  useEffect(() => {
    if (window.location.hash !== hashOf(location)) {
      window.location.hash = hashOf(location);
    }
  }, [location]);

  useEffect(() => {
    const root = document.documentElement.style;
    for (const [name, value] of Object.entries(variablesOf(colour))) {
      root.setProperty(name, value);
    }
  }, [colour]);

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" render={<a href="#/enquiries" />}>
                <span className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary font-semibold text-sidebar-primary-foreground">
                  P
                </span>
                <span className="grid leading-tight">
                  <span className="font-semibold">Radiona</span>
                  <span className="text-xs text-muted-foreground">
                    Pločica, Samobor
                  </span>
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {VIEWS.map((view) => {
                  const Icon = VIEW_ICONS[view];
                  return (
                    <SidebarMenuItem key={view}>
                      <SidebarMenuButton
                        isActive={location.view === view}
                        tooltip={VIEW_NAMES[view]}
                        render={<a href={`#/${view}`} />}
                      >
                        <Icon />
                        <span>{VIEW_NAMES[view]}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarRail />
      </Sidebar>
      {location.view === "settings" && (
        <SettingsSidebar section={location.section} />
      )}
      <SidebarInset>
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator
            orientation="vertical"
            className="mr-2 data-vertical:h-4 data-vertical:self-auto"
          />
          <h1 className="text-sm font-medium">{VIEW_NAMES[location.view]}</h1>
          {location.view === "settings" && (
            <>
              <span className="text-sm text-muted-foreground">/</span>
              <span className="text-sm text-muted-foreground">
                {SECTION_NAMES[location.section]}
              </span>
            </>
          )}
        </header>
        <div className="@container/main flex flex-1 flex-col gap-6 p-4 md:p-6">
          {error && (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertTitle>{error}</AlertTitle>
              <AlertAction>
                <Button variant="ghost" size="xs" onClick={DismissError}>
                  Zatvori
                </Button>
              </AlertAction>
            </Alert>
          )}
          {location.view === "enquiries" && (
            <Enquiries enquiryId={location.enquiryId} />
          )}
          {location.view === "clients" && (
            <Clients customerId={location.customerId} />
          )}
          {location.view === "plan" && <Plan />}
          {location.view === "calendar" && <Calendar />}
          {location.view === "inventory" && <Inventory />}
          {location.view === "catalogue" && <Catalogue />}
          {location.view === "settings" && (
            <Settings section={location.section} />
          )}
        </div>
      </SidebarInset>
      <Assistant />
    </SidebarProvider>
  );
}
