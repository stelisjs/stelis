import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import listPlugin from "@fullcalendar/react/list";
import hrLocale from "@fullcalendar/react/locales/hr";
import monarchThemePlugin from "@fullcalendar/react/themes/monarch";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/purple.css";
import { Flag, Flame, Hourglass, Truck } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "cn";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Label } from "./components/ui/label.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
} from "./components/ui/sidebar.tsx";
import {
  anyHidden,
  clampToPlan,
  isoOf,
  isShown,
  KINDS,
  nothingHidden,
  stretchesOf,
  tasksOf,
  WHO,
  WHO_NAMES,
  type HiddenTasks,
  type Kind,
  type Task,
} from "./calendarTasks.ts";
import { Swatch } from "./Production.tsx";
import { ORDERS, PEOPLE_NAMES, PLAN_DAYS, todayDay } from "./productionMock.ts";
import { useCommands, useStore } from "./store.ts";

const ICONS: Partial<Record<Kind, LucideIcon>> = {
  dry: Hourglass,
  kiln: Flame,
  ship: Truck,
  deadline: Flag,
};

const GOOGLE = "google";
const GOOGLE_COLOUR = "var(--fc-monarch-event)";

const colourOf = (task: Task) => (task.late > 0 ? "var(--destructive)" : task.order.colour);

const titleOf = (task: Task) =>
  [
    task.order.customer,
    task.title,
    task.person !== undefined && PEOPLE_NAMES[task.person],
    task.late > 0 && `kasni ${task.late} d`,
  ]
    .filter(Boolean)
    .join(" · ");

export function Calendar() {
  const hidden = useStore((state) => state.hiddenTasks);
  const skills = useStore((state) => state.skills);
  const google = useStore((state) => state.google);
  const { RefreshCalendar } = useCommands();
  useEffect(() => RefreshCalendar(), [RefreshCalendar]);
  const today = clampToPlan(todayDay());
  const [view, setView] = useState("dayGridMonth");
  const tasks = tasksOf(skills)
    .filter((task) => isShown(task, hidden))
    .flatMap((task) =>
      stretchesOf(task).map((stretch) => ({
        id: `${task.key}-${stretch.start}`,
        groupId: task.key,
        title: titleOf(task),
        start: isoOf(stretch.start),
        end: isoOf(stretch.end + 1),
        allDay: true,
        color:
          task.person === undefined
            ? `color-mix(in srgb, ${colourOf(task)} 22%, var(--card))`
            : colourOf(task),
        contrastColor: task.person === undefined ? colourOf(task) : "white",
      })),
    );
  const googleEvents =
    google && !hidden.calendars.includes(GOOGLE)
      ? google.events.map((event) => ({
          ...event,
          title: event.title || "(bez naslova)",
          color: GOOGLE_COLOUR,
        }))
      : [];

  return (
    <FullCalendar
      plugins={[dayGridPlugin, listPlugin, monarchThemePlugin]}
      locale={hrLocale}
      initialView={view}
      initialDate={isoOf(today)}
      validRange={{ start: isoOf(1), end: isoOf(PLAN_DAYS + 1) }}
      headerToolbar={{
        start: "today prev,next title",
        end: "dayGridMonth,dayGridWeek,listMonth",
      }}
      buttons={{
        dayGridMonth: { text: "Mjesec" },
        dayGridWeek: { text: "Tjedan" },
        listMonth: { text: "Popis" },
      }}
      titleFormat={{ year: "numeric", month: "long" }}
      toolbarTitleClass="first-letter:uppercase"
      height={view === "dayGridWeek" ? "calc(100svh - 6rem)" : "auto"}
      expandRows
      datesSet={({ view }) => setView(view.type)}
      dayMaxEvents={false}
      events={[...tasks, ...googleEvents]}
    />
  );
}

export function CalendarFilters({ open }: { open: boolean }) {
  const hidden = useStore((state) => state.hiddenTasks);
  const google = useStore((state) => state.google);
  const { FilterCalendar, ConnectGoogle, DisconnectGoogle } = useCommands();
  const toggle = <K extends keyof HiddenTasks>(
    group: K,
    value: HiddenTasks[K][number],
    show: boolean,
  ) =>
    FilterCalendar({
      hidden: {
        ...hidden,
        [group]: show
          ? hidden[group].filter((other) => other !== value)
          : [...hidden[group], value],
      },
    });

  return (
    <Sidebar
      collapsible="none"
      className={cn(
        "sticky top-0 hidden h-svh overflow-hidden transition-[width] duration-200 ease-linear *:w-60 md:flex",
        open ? "w-60 border-r" : "w-0",
      )}
    >
      <SidebarHeader className="h-12 flex-row items-center justify-between border-b px-4 py-0">
        <span className="text-sm font-medium">Filteri</span>
        {anyHidden(hidden) && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => FilterCalendar({ hidden: nothingHidden })}
          >
            Prikaži sve
          </Button>
        )}
      </SidebarHeader>
      <SidebarContent>
        <FilterGroup label="Google kalendar">
          {google ? (
            <>
              <Toggle
                checked={!hidden.calendars.includes(GOOGLE)}
                onChange={(show) => toggle("calendars", GOOGLE, show)}
              >
                <Swatch colour={GOOGLE_COLOUR} />
                <span className="truncate">{google.name}</span>
              </Toggle>
              <Button size="xs" variant="ghost" onClick={() => DisconnectGoogle()}>
                Odspoji
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" onClick={() => ConnectGoogle()}>
              Poveži Google kalendar
            </Button>
          )}
        </FilterGroup>
        <FilterGroup label="Tko">
          {WHO.map((who, index) => (
            <Toggle
              key={who}
              checked={!hidden.who.includes(who)}
              onChange={(show) => toggle("who", who, show)}
            >
              {WHO_NAMES[index]}
            </Toggle>
          ))}
        </FilterGroup>
        <FilterGroup label="Narudžba">
          {ORDERS.map((order) => (
            <Toggle
              key={order.orderId}
              checked={!hidden.orders.includes(order.orderId)}
              onChange={(show) => toggle("orders", order.orderId, show)}
            >
              <Swatch colour={order.colour} />
              {order.customer}
              <span className="ml-auto text-xs text-muted-foreground">{order.tile}</span>
            </Toggle>
          ))}
        </FilterGroup>
        <FilterGroup label="Posao">
          {KINDS.map(({ kind, name }) => {
            const Icon = ICONS[kind];
            return (
              <Toggle
                key={kind}
                checked={!hidden.kinds.includes(kind)}
                onChange={(show) => toggle("kinds", kind, show)}
              >
                {name}
                {Icon && <Icon className="ml-auto size-3.5 text-muted-foreground" />}
              </Toggle>
            );
          })}
        </FilterGroup>
      </SidebarContent>
    </Sidebar>
  );
}

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent className="grid gap-0.5">{children}</SidebarGroupContent>
    </SidebarGroup>
  );
}

function Toggle({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Label className="h-8 cursor-pointer rounded-md px-2 font-normal hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
      <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      {children}
    </Label>
  );
}
