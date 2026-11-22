import FullCalendar, { useCalendarController } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import listPlugin from "@fullcalendar/react/list";
import hrLocale from "@fullcalendar/react/locales/hr";
import monarchThemePlugin from "@fullcalendar/react/themes/monarch";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/purple.css";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListFilter,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "cn";
import { CreateMenu, LeaveList } from "./Leave.tsx";
import { Button } from "./components/ui/button.tsx";
import { ButtonGroup } from "./components/ui/button-group.tsx";
import { Card } from "./components/ui/card.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Label } from "./components/ui/label.tsx";
import {
  anyHidden,
  clampToPlan,
  isoOf,
  isShown,
  nothingHidden,
  stretchesOf,
  tasksOf,
  WHO,
  WHO_NAMES,
  type HiddenTasks,
  type Task,
} from "./calendarTasks.ts";
import {
  dateOf,
  dayOf,
  leavesOf,
  ORDERS,
  PEOPLE_NAMES,
  PLAN_DAYS,
  skillsOf,
  todayDay,
} from "./productionMock.ts";
import { useCommands, useStore } from "./store.ts";
import { Swatch } from "./Swatch.tsx";

const VIEWS = [
  { type: "dayGridMonth", name: "Mjesec" },
  { type: "dayGridWeek", name: "Tjedan" },
  { type: "listMonth", name: "Popis" },
];

const GOOGLE = "google";
const GOOGLE_COLOUR = "var(--fc-monarch-event)";

const colourOf = (task: Task) =>
  task.late > 0 ? "var(--destructive)" : task.order.colour;

const titleOf = (task: Task) =>
  [
    task.order.customer,
    task.title,
    task.person !== undefined && PEOPLE_NAMES[task.person],
    task.late > 0 && `kasni ${task.late} d`,
  ]
    .filter(Boolean)
    .join(" · ");

const planDayOf = (local: Date) =>
  dayOf(
    new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate())),
  );

export function Calendar() {
  const hidden = useStore((state) => state.hiddenTasks);
  const vjestine = useStore((state) => state.zaposlenici.vjestine);
  const skills = useMemo(() => skillsOf(vjestine), [vjestine]);
  const settings = useStore((state) => state.planSettings);
  const godisnji = useStore((state) => state.zaposlenici.godisnji);
  const google = useStore((state) => state.google);
  const leaves = useMemo(() => leavesOf(godisnji), [godisnji]);
  const { RefreshCalendar } = useCommands();
  useEffect(() => RefreshCalendar(), [RefreshCalendar]);
  const today = clampToPlan(todayDay());
  const controller = useCalendarController();
  const [filters, setFilters] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const view = controller.view?.type ?? VIEWS[0]!.type;
  const current = controller.getDate();
  const buttons = controller.getButtonState();
  const todayShown =
    controller.view !== undefined &&
    planDayOf(controller.view.activeStart) <= today &&
    today < planDayOf(controller.view.activeEnd);
  const tasks = tasksOf(skills, settings, leaves)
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
  const leaveEvents = leaves
    .filter((leave) => !hidden.who.includes(`person-${leave.person}`))
    .map((leave) => ({
      id: `leave-${leave.person}-${leave.from}`,
      title: `${PEOPLE_NAMES[leave.person]} · godišnji`,
      start: isoOf(leave.from),
      end: isoOf(leave.to + 1),
      allDay: true,
      color: "var(--muted)",
      contrastColor: "var(--muted-foreground)",
    }));
  const googleEvents =
    google && !hidden.calendars.includes(GOOGLE)
      ? google.events.map((event) => ({
          ...event,
          title: event.title || "(bez naslova)",
          color: GOOGLE_COLOUR,
        }))
      : [];

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-center gap-1 border-b px-3 py-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-pressed={filters}
          onClick={() => setFilters((open) => !open)}
        >
          <ListFilter />
          <span className="sr-only">Filteri</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={selected === today && todayShown}
          onClick={() => {
            setSelected(today);
            controller.gotoDate(isoOf(today));
          }}
        >
          <CalendarDays />
          Danas
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={buttons.prev.isDisabled}
          onClick={() => controller.prev()}
        >
          <ChevronLeft />
          <span className="sr-only">{buttons.prev.hint}</span>
        </Button>
        <h2 className="px-1 text-lg font-medium first-letter:uppercase">
          {controller.view?.title}
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={buttons.next.isDisabled}
          onClick={() => controller.next()}
        >
          <ChevronRight />
          <span className="sr-only">{buttons.next.hint}</span>
        </Button>
        <CreateMenu />
        <ButtonGroup className="ml-auto" aria-label="Prikaz kalendara">
          {VIEWS.map(({ type, name }) => (
            <Button
              key={type}
              size="sm"
              variant={view === type ? "default" : "outline"}
              onClick={() => controller.changeView(type)}
            >
              {name}
            </Button>
          ))}
        </ButtonGroup>
      </div>
      <div className="flex flex-col md:flex-row">
        {filters && (
          <aside className="shrink-0 border-b md:w-60 md:border-r md:border-b-0">
            <MiniCalendar
              shown={current ? clampToPlan(planDayOf(current)) : today}
              selected={selected}
              onShow={(day) => controller.gotoDate(isoOf(day))}
              onPick={(day) => {
                setSelected(day);
                controller.gotoDate(isoOf(day));
              }}
            />
            <CalendarFilters />
          </aside>
        )}
        <div className="calendar min-w-0 flex-1">
          <FullCalendar
            plugins={[
              dayGridPlugin,
              listPlugin,
              interactionPlugin,
              monarchThemePlugin,
            ]}
            controller={controller}
            locale={hrLocale}
            initialView={view}
            initialDate={isoOf(today)}
            validRange={{ start: isoOf(1), end: isoOf(PLAN_DAYS + 1) }}
            headerToolbar={false}
            borderless
            titleFormat={{ year: "numeric", month: "long" }}
            height={view === "dayGridWeek" ? "calc(100svh - 10rem)" : "auto"}
            expandRows
            dayMaxEvents={false}
            dateClick={(info) => setSelected(planDayOf(info.date))}
            dayCellClass={(info) =>
              planDayOf(info.date) === selected ? "selected-day" : ""
            }
            dayHeaderClass={(info) =>
              info.view.type === "dayGridWeek" &&
              planDayOf(info.date) === selected
                ? "selected-day"
                : ""
            }
            events={[...tasks, ...leaveEvents, ...googleEvents]}
          />
        </div>
      </div>
    </Card>
  );
}

const MONDAY = 1 - ((dateOf(1).getUTCDay() + 6) % 7);
const WEEKDAYS = Array.from({ length: 7 }, (_, weekday) =>
  dateOf(MONDAY + weekday).toLocaleDateString("hr-HR", {
    weekday: "short",
    timeZone: "UTC",
  }),
);

function MiniCalendar({
  shown,
  selected,
  onShow,
  onPick,
}: {
  shown: number;
  selected: number | null;
  onShow: (day: number) => void;
  onPick: (day: number) => void;
}) {
  const today = todayDay();
  const date = dateOf(shown);
  const month = date.getUTCMonth();
  const first = new Date(Date.UTC(date.getUTCFullYear(), month, 1));
  const firstDay = dayOf(first);
  const nextMonthDay = dayOf(
    new Date(Date.UTC(date.getUTCFullYear(), month + 1, 1)),
  );
  const lead = (first.getUTCDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, cell) => firstDay - lead + cell);
  const inPlan = (candidate: number) =>
    1 <= candidate && candidate <= PLAN_DAYS;

  return (
    <div className="mx-auto grid max-w-60 gap-1 px-3 pt-3 pb-2">
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={firstDay <= 1}
          onClick={() => onShow(clampToPlan(firstDay - 1))}
        >
          <ChevronLeft />
          <span className="sr-only">Prethodni mjesec</span>
        </Button>
        <span className="flex-1 text-center text-sm font-medium first-letter:uppercase">
          {first.toLocaleDateString("hr-HR", {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          })}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={!inPlan(nextMonthDay)}
          onClick={() => onShow(nextMonthDay)}
        >
          <ChevronRight />
          <span className="sr-only">Sljedeći mjesec</span>
        </Button>
      </div>
      <div className="grid grid-cols-7 justify-items-center gap-y-0.5 text-xs">
        {WEEKDAYS.map((weekday) => (
          <span
            key={weekday}
            className="py-1 text-[0.65rem] text-muted-foreground"
          >
            {weekday}
          </span>
        ))}
        {cells.map((cell) => (
          <button
            key={cell}
            type="button"
            disabled={!inPlan(cell)}
            aria-current={cell === today ? "date" : undefined}
            aria-pressed={cell === selected}
            onClick={() => onPick(cell)}
            className={cn(
              "size-7 rounded-full tabular-nums transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-30",
              dateOf(cell).getUTCMonth() !== month && "text-muted-foreground",
              cell === today &&
                cell !== selected &&
                "font-semibold text-primary inset-ring-1 inset-ring-primary",
              cell === selected &&
                "bg-primary text-primary-foreground hover:bg-primary",
            )}
          >
            {dateOf(cell).getUTCDate()}
          </button>
        ))}
      </div>
    </div>
  );
}

function CalendarFilters() {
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
    <div className="border-t">
      <div className="flex h-10 items-center justify-between px-4">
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
      </div>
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
            <Button
              size="xs"
              variant="ghost"
              onClick={() => DisconnectGoogle()}
            >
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
      <FilterGroup label="Godišnji">
        <LeaveList />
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
            <span className="ml-auto text-xs text-muted-foreground">
              {order.tile}
            </span>
          </Toggle>
        ))}
      </FilterGroup>
    </div>
  );
}

function FilterGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-0.5 px-2 pb-2">
      <h3 className="px-2 py-1 text-xs font-medium text-muted-foreground">
        {label}
      </h3>
      {children}
    </section>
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
    <Label className="h-8 cursor-pointer rounded-md px-2 font-normal hover:bg-accent hover:text-accent-foreground">
      <Checkbox
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
      {children}
    </Label>
  );
}
