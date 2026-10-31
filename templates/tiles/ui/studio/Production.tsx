import { cn } from "cn";
import { ZoomIn, ZoomOut } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { ButtonGroup } from "./components/ui/button-group.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import { Slider } from "./components/ui/slider.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/ui/tooltip.tsx";
import {
  canWork,
  CREW,
  dateOf,
  DEFAULT_SKILLS,
  DRYING,
  endOf,
  extrasOf,
  isWeekend,
  lanesOf,
  ORDERS,
  orderOf,
  PEOPLE_NAMES,
  PLAN_DAYS,
  planFor,
  SHIPPING,
  SKILLS,
  STATIONS,
  stationOf,
  todayDay,
  type Bar,
  type Plan,
  type PlanOrder,
  type Skills,
} from "./productionMock.ts";

const DEFAULT_DAY = 28;
const MIN_DAY = 8;
const MAX_DAY = 48;
const WEEKLY_BELOW = 14;
const LANE = 36;
const BAR = 22;
const THIN_LANE = 14;
const THIN_BAR = 10;
const AVATAR = 16;
const LEFT = 280;
const HEADER = { months: 32, weeks: 28, days: 36 };
const HEADER_HEIGHT = HEADER.months + HEADER.weeks + HEADER.days;
const DAYS = Array.from({ length: PLAN_DAYS }, (_, i) => i + 1);
const WEEKS = DAYS.filter((day) => day % 7 === 1);
const MONTHS = DAYS.reduce<{ day: number; days: number }[]>((months, day) => {
  const last = months.at(-1);
  if (last && dateOf(last.day).getUTCMonth() === dateOf(day).getUTCMonth()) last.days += 1;
  else months.push({ day, days: 1 });
  return months;
}, []);
const HAND_STATIONS = ["form", "cut", "glaze", "paint"];
const PASSIVE_STATIONS = ["kiln", SHIPPING];

const DayWidth = createContext(DEFAULT_DAY);
const useDay = () => useContext(DayWidth);
const PlanContext = createContext<Plan>(planFor(ORDERS, DEFAULT_SKILLS));
const usePlan = () => useContext(PlanContext);

const short = (day: number) =>
  dateOf(day).toLocaleDateString("hr-HR", { day: "numeric", month: "numeric", timeZone: "UTC" });
const full = (day: number) => dateOf(day).toLocaleDateString("hr-HR", { timeZone: "UTC" });
const month = (day: number) =>
  dateOf(day).toLocaleDateString("hr-HR", { month: "long", year: "numeric", timeZone: "UTC" });
const weekday = (day: number) =>
  dateOf(day).toLocaleDateString("hr-HR", { weekday: "narrow", timeZone: "UTC" }).toUpperCase();
const span = (bar: Bar) =>
  bar.days === 1 ? full(bar.start) : `${short(bar.start)} – ${full(endOf(bar))}`;
const duration = (days: number) => `${days} d`;
const gridLine = (day: number, width: number) => width >= WEEKLY_BELOW || day % 7 === 1;
const fits = (label: string, bar: Bar, day: number, avatar: boolean) =>
  bar.days * day - 4 - (avatar ? AVATAR + 4 : 0) >= label.length * 7 + 12;
const nameOf = (stationId: string) =>
  STATIONS.find((station) => station.stationId === stationId)!.name;
const overlaps = (bar: Bar, from: number, to: number) => bar.start <= to && endOf(bar) >= from;
const tint = (share: number) =>
  share > 0
    ? `color-mix(in oklch, var(--primary) ${Math.round(share * 100)}%, transparent)`
    : undefined;

type View = "stations" | "people";
interface ChartRow {
  key: string;
  name: string;
  passive: boolean;
  bars: Bar[];
  lanes: Bar[][];
  laneHeight: number;
  barHeight: number;
  top: number;
  height: number;
}

interface Layout {
  rows: ChartRow[];
  height: number;
  place: Map<Bar, { row: ChartRow; lane: number }>;
}

function layoutOf(view: View, plan: Plan): Layout {
  const rows: ChartRow[] = [];
  const place = new Map<Bar, { row: ChartRow; lane: number }>();
  let top = HEADER_HEIGHT;
  const add = (key: string, name: string, passive: boolean, bars: Bar[], thin = false) => {
    const lanes = lanesOf(bars);
    const laneHeight = thin ? THIN_LANE : LANE;
    const barHeight = thin ? THIN_BAR : BAR;
    const height = Math.max(LANE, lanes.length * laneHeight);
    const row: ChartRow = {
      key,
      name,
      passive,
      bars,
      lanes,
      laneHeight,
      barHeight,
      top,
      height,
    };
    lanes.forEach((lane, index) => lane.forEach((bar) => place.set(bar, { row, lane: index })));
    rows.push(row);
    top += height;
  };
  if (view === "stations") {
    for (const id of HAND_STATIONS) add(id, nameOf(id), false, plan.barsAt(id));
  } else {
    PEOPLE_NAMES.forEach((name, person) =>
      add(`person-${person}`, name, false, plan.barsFor(person)),
    );
  }
  add(DRYING, nameOf(DRYING), true, plan.barsAt(DRYING), true);
  for (const id of PASSIVE_STATIONS) add(id, nameOf(id), true, plan.barsAt(id));
  return { rows, height: top, place };
}

const clamp = (value: number) => Math.min(MAX_DAY, Math.max(MIN_DAY, value));

export function Production() {
  const today = todayDay();
  const [day, setDay] = useState(DEFAULT_DAY);
  const [view, setView] = useState<View>("stations");
  const [highlight, setHighlight] = useState<string | null>(null);
  const [skills, setSkills] = useState<Skills>(DEFAULT_SKILLS);
  const plan = useMemo(() => planFor(ORDERS, skills), [skills]);
  const scroller = useRef<HTMLDivElement>(null);
  const layout = layoutOf(view, plan);
  const weekly = day < WEEKLY_BELOW;
  const todayX = LEFT + (today - 1) * day;
  const onPlan = today >= 1 && today <= PLAN_DAYS;

  const fit = (days: number) => {
    const el = scroller.current;
    if (el) setDay(clamp(Math.floor((el.clientWidth - LEFT) / days)));
  };
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, (today - 1) * day - (el.clientWidth - LEFT) / 3);
  }, [day, today]);

  return (
    <>
      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="border-b py-4">
          <CardTitle>Plan po postajama</CardTitle>
          <CardDescription>
            {view === "stations"
              ? "Gornji redovi su ručni rad dviju osoba, donji police, peć i isporuka."
              : "Što Lorena i Mihael rade po danima; police, peć i isporuka ispod."}
          </CardDescription>
          <ButtonGroup className="mt-2">
            <Button
              size="sm"
              variant={view === "stations" ? "default" : "outline"}
              onClick={() => setView("stations")}
            >
              Postaje
            </Button>
            <Button
              size="sm"
              variant={view === "people" ? "default" : "outline"}
              onClick={() => setView("people")}
            >
              Osobe
            </Button>
          </ButtonGroup>
          <CardAction className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => fit(7)}>
                Tjedan
              </Button>
              <Button size="sm" variant="ghost" onClick={() => fit(31)}>
                Mjesec
              </Button>
              <Button size="sm" variant="ghost" onClick={() => fit(PLAN_DAYS)}>
                Kvartal
              </Button>
            </div>
            <div className="flex w-40 items-center gap-2">
              <ZoomOut className="size-4 shrink-0 text-muted-foreground" />
              <Slider
                aria-label="Širina dana"
                min={MIN_DAY}
                max={MAX_DAY}
                value={[day]}
                onValueChange={(value) => setDay(Array.isArray(value) ? value[0]! : value)}
              />
              <ZoomIn className="size-4 shrink-0 text-muted-foreground" />
            </div>
          </CardAction>
        </CardHeader>
        <PlanContext.Provider value={plan}>
          <DayWidth.Provider value={day}>
            <TooltipProvider>
              <div ref={scroller} className="overflow-x-auto">
                <div className="relative w-max min-w-full" onMouseLeave={() => setHighlight(null)}>
                  <Header today={today} label={view === "stations" ? "Postaja" : "Osoba"} />
                  {layout.rows.map((row) => (
                    <ChartRowView
                      key={row.key}
                      row={row}
                      weekly={weekly}
                      highlight={highlight}
                      onHighlight={setHighlight}
                    />
                  ))}
                  {onPlan && (
                    <>
                      <div
                        className="pointer-events-none absolute inset-y-0 bg-foreground/[0.035]"
                        style={{ left: LEFT, width: todayX - LEFT }}
                      />
                      <div
                        className="pointer-events-none absolute inset-y-0 w-px bg-destructive"
                        style={{ left: todayX }}
                      />
                    </>
                  )}
                  {!weekly && highlight && <Path layout={layout} orderId={highlight} />}
                </div>
              </div>
            </TooltipProvider>
          </DayWidth.Provider>
        </PlanContext.Provider>
      </Card>
      <Crew skills={skills} onChange={setSkills} />
      <PlanContext.Provider value={plan}>
        <Orders highlight={highlight} onHighlight={setHighlight} />
      </PlanContext.Provider>
    </>
  );
}

function Header({ today, label }: { today: number; label: string }) {
  const width = useDay();
  const week = 7 * width;
  return (
    <div className="sticky top-0 z-20 bg-card text-xs text-muted-foreground">
      <Row
        height={HEADER.months}
        left={null}
        right={
          <div className="flex h-full">
            {MONTHS.map(({ day, days }) => (
              <div
                key={day}
                className="grid place-content-center overflow-hidden border-l text-sm font-medium whitespace-nowrap text-foreground capitalize"
                style={{ width: days * width }}
              >
                {days * width >= 80 && month(day)}
              </div>
            ))}
          </div>
        }
      />
      <Row
        height={HEADER.weeks}
        border={false}
        left={null}
        right={
          <div className="flex h-full items-end">
            {WEEKS.map((day) => (
              <div key={day} className="truncate border-l px-2 pb-1" style={{ width: week }}>
                {week >= 110 ? `Tjedan od ${short(day)}` : week >= 44 ? short(day) : ""}
              </div>
            ))}
          </div>
        }
      />
      <Row
        height={HEADER.days}
        left={<div className="flex h-full items-center px-4 font-medium">{label}</div>}
        right={
          <div className="flex h-full">
            {DAYS.map((day) => (
              <div
                key={day}
                className={cn(
                  "grid place-content-center leading-tight",
                  gridLine(day, width) && "border-l",
                  isWeekend(day) && "bg-muted/60",
                  day === today && "font-semibold text-destructive",
                )}
                style={{ width }}
              >
                {width >= 20 && <span className="text-center text-[10px]">{weekday(day)}</span>}
                {width >= WEEKLY_BELOW && (
                  <span className="text-center tabular-nums">{dateOf(day).getUTCDate()}</span>
                )}
              </div>
            ))}
          </div>
        }
      />
    </div>
  );
}

function Row({
  left,
  right,
  height,
  passive = false,
  border = true,
}: {
  left: ReactNode;
  right: ReactNode;
  height: number;
  passive?: boolean;
  border?: boolean;
}) {
  const day = useDay();
  return (
    <div className={cn("flex", border && "border-b")} style={{ height }}>
      <div
        className={cn("sticky left-0 z-10 shrink-0 border-r", passive ? "bg-muted" : "bg-card")}
        style={{ width: LEFT }}
      >
        {left}
      </div>
      <div
        className={cn("relative shrink-0", passive && "bg-muted/40")}
        style={{ width: PLAN_DAYS * day }}
      >
        {right}
      </div>
    </div>
  );
}

interface Highlighting {
  highlight: string | null;
  onHighlight: (orderId: string | null) => void;
}

function ChartRowView({
  row,
  weekly,
  highlight,
  onHighlight,
}: { row: ChartRow; weekly: boolean } & Highlighting) {
  const label = <div className="flex h-full items-center px-4 text-sm font-medium">{row.name}</div>;
  const right = weekly ? (
    <WeekCells row={row} />
  ) : (
    <Lanes row={row} highlight={highlight} onHighlight={onHighlight} />
  );
  return <Row height={row.height} passive={row.passive} left={label} right={right} />;
}

function DayCells({ children }: { children?: ReactNode }) {
  const width = useDay();
  return (
    <div className="flex h-full">
      {DAYS.map((day) => (
        <div
          key={day}
          className={cn(gridLine(day, width) && "border-l", isWeekend(day) && "bg-muted/60")}
          style={{ width }}
        />
      ))}
      {children}
    </div>
  );
}

function WeekCells({ row }: { row: ChartRow }) {
  const width = useDay();
  const weeks = WEEKS.map((start) => row.bars.filter((bar) => overlaps(bar, start, start + 6)));
  const max = Math.max(1, ...weeks.map((bars) => bars.length));
  return (
    <div className="flex h-full">
      {WEEKS.map((start, index) => {
        const bars = weeks[index]!;
        const cell = (
          <div
            key={start}
            className={cn(
              "grid place-content-center border-l text-xs tabular-nums",
              bars.length / max >= 0.5 && "text-primary-foreground",
            )}
            style={{ width: 7 * width, backgroundColor: tint(bars.length / max) }}
          >
            {bars.length > 0 && bars.length}
          </div>
        );
        if (bars.length === 0) return cell;
        return (
          <Tooltip key={start}>
            <TooltipTrigger render={cell} />
            <TooltipContent className="grid gap-0.5">
              <b>
                {row.name} · tjedan od {short(start)}
              </b>
              {bars.map((bar) => {
                const order = orderOf(bar);
                return (
                  <span key={`${bar.orderId}-${bar.stationId}-${bar.start}`}>
                    {order.customer} · {order.tile}
                    {row.key.startsWith("person-") && `, ${stationOf(bar).name.toLowerCase()}`}
                    {bar.firing && `, ${bar.firing}`}
                    {bar.person !== undefined &&
                      !row.key.startsWith("person-") &&
                      `, ${PEOPLE_NAMES[bar.person]}`}
                    : {span(bar)}
                  </span>
                );
              })}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

function Lanes({ row, highlight, onHighlight }: { row: ChartRow } & Highlighting) {
  return (
    <DayCells>
      {row.lanes.map((lane, index) =>
        lane.map((bar) => (
          <Block
            key={`${bar.orderId}-${bar.stationId}-${bar.start}`}
            bar={bar}
            lane={index}
            row={row}
            highlight={highlight}
            onHighlight={onHighlight}
          />
        )),
      )}
      {row.key === SHIPPING &&
        ORDERS.map((order) => <Deadline key={order.orderId} order={order} row={row} />)}
    </DayCells>
  );
}

function Block({
  bar,
  lane,
  row,
  highlight,
  onHighlight,
}: { bar: Bar; lane: number; row: ChartRow } & Highlighting) {
  const day = useDay();
  const plan = usePlan();
  const order = orderOf(bar);
  const previous = plan.previousOf(bar);
  const combinable = plan.combinableWith(bar);
  const late = bar.stationId === SHIPPING ? plan.lateBy(order) : 0;
  const dimmed = highlight !== null && highlight !== bar.orderId;
  const avatar = bar.person !== undefined && row.barHeight >= BAR && bar.days * day >= 24;
  const label =
    row.barHeight >= BAR && fits(order.customer, bar, day, avatar) ? order.customer : null;
  const style: CSSProperties = {
    left: (bar.start - 1) * day + 2,
    width: bar.days * day - 4,
    top: lane * row.laneHeight + (row.laneHeight - row.barHeight) / 2,
    height: row.barHeight,
    color: bar.firing === "biskvit" ? order.colour : "white",
    borderColor: order.colour,
    background:
      bar.firing === "biskvit"
        ? `repeating-linear-gradient(135deg, ${order.colour}55 0 4px, transparent 4px 8px)`
        : order.colour,
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            className={cn(
              "absolute flex items-center gap-1 overflow-hidden rounded-sm border px-0.5 text-xs font-medium whitespace-nowrap transition-opacity",
              combinable.length > 0 && "border-2 border-dotted",
              dimmed && "opacity-25",
            )}
            style={style}
            onMouseEnter={() => onHighlight(bar.orderId)}
          />
        }
      >
        {avatar && <Avatar person={bar.person!} />}
        {label && <span className={avatar ? "" : "pl-1"}>{label}</span>}
      </TooltipTrigger>
      <TooltipContent className="grid gap-0.5">
        <b>
          {order.customer} · {order.tile}
        </b>
        <span>
          {order.pieces} kom · {stationOf(bar).name}
          {bar.firing && `, ${bar.firing}`}
        </span>
        <span>
          {span(bar)} ({duration(bar.days)})
          {bar.person !== undefined && `, ${PEOPLE_NAMES[bar.person]}`}
        </span>
        {previous && <span className="opacity-80">Čeka: {stationOf(previous).name}</span>}
        {combinable.length > 0 && (
          <span className="opacity-80">
            Može u isto punjenje s: {combinable.map((other) => orderOf(other).customer).join(", ")}
          </span>
        )}
        {late > 0 && (
          <span className="text-destructive">Kasni {duration(late)} za rok iz ponude</span>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

function Deadline({ order, row }: { order: PlanOrder; row: ChartRow }) {
  const day = useDay();
  const plan = usePlan();
  const late = plan.lateBy(order);
  const shipping = plan.shippingOf(order);
  const lane = shipping ? row.lanes.findIndex((lane) => lane.includes(shipping)) : -1;
  const from = order.promisedDay * day;
  const to = shipping ? (shipping.start - 1) * day + 2 : from;
  const label = `kasni ${duration(late)}`;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              className={cn("absolute inset-y-0 w-0.5", late > 0 && "bg-destructive")}
              style={{ left: from - 1, backgroundColor: late > 0 ? undefined : order.colour }}
            />
          }
        />
        <TooltipContent className="grid gap-0.5">
          <b>Rok iz ponude · {order.customer}</b>
          <span>{full(order.promisedDay)}</span>
          {late > 0 && <span>Plan kasni {duration(late)}</span>}
        </TooltipContent>
      </Tooltip>
      {late > 0 && lane >= 0 && (
        <div
          className="pointer-events-none absolute flex items-center overflow-hidden border-t-2 border-destructive text-[10px] leading-none font-medium whitespace-nowrap text-destructive"
          style={{
            left: from,
            width: to - from,
            top: lane * row.laneHeight + row.laneHeight / 2 - 1,
            height: 12,
          }}
        >
          {to - from >= label.length * 6 + 8 && <span className="pl-1">{label}</span>}
        </div>
      )}
    </>
  );
}

function Path({ layout, orderId }: { layout: Layout; orderId: string }) {
  const day = useDay();
  const plan = usePlan();
  const order = ORDERS.find((candidate) => candidate.orderId === orderId)!;
  const bars = plan.pathOf(orderId).filter((bar) => layout.place.has(bar));
  const centre = (bar: Bar) => {
    const { row, lane } = layout.place.get(bar)!;
    return row.top + lane * row.laneHeight + row.laneHeight / 2;
  };
  const segments: { key: string; left: number; top: number; width: number; height: number }[] = [];
  for (let i = 0; i < bars.length - 1; i++) {
    const from = bars[i]!;
    const to = bars.slice(i + 1).find((bar) => bar.start > from.start);
    if (!to) break;
    const x1 = LEFT + endOf(from) * day - 2;
    const x2 = Math.max(x1, LEFT + (to.start - 1) * day + 2);
    const y1 = centre(from);
    const y2 = centre(to);
    const key = `${from.stationId}-${from.start}`;
    if (x2 > x1) segments.push({ key: `${key}-h`, left: x1, top: y1, width: x2 - x1, height: 0 });
    segments.push({
      key: `${key}-v`,
      left: x2,
      top: Math.min(y1, y2),
      width: 0,
      height: Math.abs(y2 - y1),
    });
  }
  return (
    <>
      {segments.map(({ key, left, top, width, height }) => (
        <div
          key={key}
          className={cn(
            "pointer-events-none absolute border-dotted",
            height === 0 ? "border-t-2" : "border-l-2",
          )}
          style={{ left, top, width, height, borderColor: order.colour }}
        />
      ))}
    </>
  );
}

function Crew({ skills, onChange }: { skills: Skills; onChange: (skills: Skills) => void }) {
  const toggle = (person: number, stationId: string, checked: boolean) => {
    const skill = SKILLS.find((skill) => skill.stations.includes(stationId))!.skillId;
    onChange(
      skills.map((own, index) =>
        index !== person
          ? own
          : checked
            ? [...own, skill]
            : own.filter((candidate) => candidate !== skill),
      ),
    );
  };
  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>Tko što radi</CardTitle>
        <CardDescription>
          Plan daje posao samo osobi koja ga zna raditi. Posao koji nitko ne zna ostaje bez termina,
          a narudžba stane na njemu.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Osoba</TableHead>
              {SKILLS.map((skill) => (
                <TableHead key={skill.skillId}>{skill.name}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {CREW.map((person, index) => (
              <TableRow key={person.name}>
                <TableCell className="pl-4 font-medium">{person.name}</TableCell>
                {SKILLS.map((skill) => (
                  <TableCell key={skill.skillId}>
                    <Checkbox
                      aria-label={`${person.name}: ${skill.name}`}
                      checked={canWork(skills, index, skill.stations[0]!)}
                      onCheckedChange={(checked) =>
                        toggle(index, skill.stations[0]!, checked === true)
                      }
                    />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Orders({ highlight, onHighlight }: Highlighting) {
  const plan = usePlan();
  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>Narudžbe u planu</CardTitle>
        <CardDescription>
          Oblikovanje, rezanje, sušenje do suhog stanja, biskvitno pečenje, glaziranje ili
          oslikavanje pa glazurno pečenje. Trajanje se računa iz količine i brzine postaje, sušenje
          ovisi o pločici, a rok je šest tjedana od narudžbe.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Klijent</TableHead>
              <TableHead>Pločica</TableHead>
              <TableHead className="text-right">Količina</TableHead>
              <TableHead>Naručeno</TableHead>
              <TableHead>Rok</TableHead>
              <TableHead className="pr-4">Posebnost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody onMouseLeave={() => onHighlight(null)}>
            {ORDERS.map((order) => {
              const late = plan.lateBy(order);
              const stuck = plan.unstaffed.find((entry) => entry.orderId === order.orderId);
              return (
                <TableRow
                  key={order.orderId}
                  data-state={highlight === order.orderId ? "selected" : undefined}
                  onMouseEnter={() => onHighlight(order.orderId)}
                >
                  <TableCell className="pl-4 font-medium">
                    <span className="inline-flex items-center gap-2">
                      <Swatch colour={order.colour} />
                      {order.customer}
                    </span>
                  </TableCell>
                  <TableCell>
                    {order.tile}, {order.areaSqm} m²
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{order.pieces} kom</TableCell>
                  <TableCell className="tabular-nums">{full(order.placedDay)}</TableCell>
                  <TableCell className="tabular-nums">
                    <span className="inline-flex items-center gap-2">
                      {full(order.promisedDay)}
                      {late > 0 && <Badge variant="destructive">kasni {duration(late)}</Badge>}
                      {stuck && (
                        <Badge variant="destructive">
                          nema tko: {nameOf(stuck.stationId).toLowerCase()}
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="pr-4 text-muted-foreground">{extrasOf(order)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Avatar({ person }: { person: number }) {
  return (
    <span
      className="grid shrink-0 place-content-center rounded-full bg-white text-[10px] leading-none font-semibold text-foreground"
      style={{ width: AVATAR, height: AVATAR }}
    >
      {PEOPLE_NAMES[person]?.[0]}
    </span>
  );
}

function Swatch({ colour }: { colour: string }) {
  return (
    <span
      className="inline-block size-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: colour }}
    />
  );
}
