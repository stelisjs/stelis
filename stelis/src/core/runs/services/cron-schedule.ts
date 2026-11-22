import { CronParseError } from "../errors/run-errors.js";

interface FieldSpec {
  name: string;
  min: number;
  max: number;
}

const FIELDS: readonly FieldSpec[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day-of-month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day-of-week", min: 0, max: 7 },
];

const FIVE_FIELDS = "minute hour day-of-month month day-of-week";

const SCAN_LIMIT_DAYS = 366 * 5;

const SUNDAY = 0;

interface Field {
  values: ReadonlySet<number>;
  restricted: boolean;
}

export function parseCron(expression: string): CronSchedule {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== FIELDS.length) {
    throw new CronParseError(
      `a cron expression has five fields (${FIVE_FIELDS}); ` +
        `"${expression}" has ${parts.length === 1 && parts[0] === "" ? 0 : parts.length}.`,
    );
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = FIELDS.map((spec, i) =>
    parseField(parts[i]!, spec, expression),
  );
  return new CronSchedule(
    expression,
    minute!,
    hour!,
    dayOfMonth!,
    month!,
    dayOfWeek!,
  );
}

export class CronSchedule {
  readonly #expression: string;
  readonly #minutes: readonly number[];
  readonly #hours: readonly number[];
  readonly #dayOfMonth: Field;
  readonly #months: ReadonlySet<number>;
  readonly #dayOfWeek: Field;

  constructor(
    expression: string,
    minute: Field,
    hour: Field,
    dayOfMonth: Field,
    month: Field,
    dayOfWeek: Field,
  ) {
    this.#expression = expression;
    this.#minutes = [...minute.values].sort((a, b) => a - b);
    this.#hours = [...hour.values].sort((a, b) => a - b);
    this.#dayOfMonth = dayOfMonth;
    this.#months = month.values;
    this.#dayOfWeek = dayOfWeek;
  }

  next(after: Date): Date {
    const start = new Date(after.getTime());
    start.setSeconds(0, 0);
    start.setMinutes(start.getMinutes() + 1);

    let day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    for (let scanned = 0; scanned < SCAN_LIMIT_DAYS; scanned++) {
      const match = this.#dayMatches(day)
        ? this.#firstTimeOn(day, start)
        : undefined;
      if (match) {
        return match;
      }
      day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    }
    throw new CronParseError(
      `"${this.#expression}" never matches a date (day-of-month and month name no real day).`,
    );
  }

  #firstTimeOn(day: Date, start: Date): Date | undefined {
    for (const hour of this.#hours) {
      for (const minute of this.#minutes) {
        const candidate = new Date(
          day.getFullYear(),
          day.getMonth(),
          day.getDate(),
          hour,
          minute,
        );
        if (candidate < start) {
          continue;
        }
        const shiftedByDstGap =
          candidate.getHours() !== hour || candidate.getMinutes() !== minute;
        if (shiftedByDstGap) {
          continue;
        }
        return candidate;
      }
    }
    return undefined;
  }

  #dayMatches(day: Date): boolean {
    if (!this.#months.has(day.getMonth() + 1)) {
      return false;
    }
    const inMonth = this.#dayOfMonth.values.has(day.getDate());
    const inWeek = this.#dayOfWeek.values.has(day.getDay());
    return this.#dayOfMonth.restricted && this.#dayOfWeek.restricted
      ? inMonth || inWeek
      : inMonth && inWeek;
  }
}

function parseField(text: string, spec: FieldSpec, expression: string): Field {
  const fail = (why: string): never => {
    throw new CronParseError(
      `bad ${spec.name} "${text}" in "${expression}": ${why}.`,
    );
  };

  const values = new Set<number>();
  for (const part of text.split(",")) {
    if (part === "") {
      fail("empty list entry");
    }

    const [rangeText, stepText, ...extra] = part.split("/");
    if (extra.length > 0 || stepText === "") {
      fail(`"${part}" has a malformed step`);
    }
    const step = stepText === undefined ? 1 : parseNumber(stepText, spec, fail);
    if (step < 1) {
      fail("a step must be 1 or more");
    }

    const [low, high] = parseRange(
      rangeText!,
      stepText !== undefined,
      spec,
      fail,
    );
    for (let value = low; value <= high; value += step) {
      values.add(spec.name === "day-of-week" && value === 7 ? SUNDAY : value);
    }
  }

  return { values, restricted: text !== "*" };
}

function parseRange(
  rangeText: string,
  stepped: boolean,
  spec: FieldSpec,
  fail: (why: string) => never,
): [number, number] {
  if (rangeText === "*") {
    return [spec.min, spec.max];
  }
  if (!rangeText.includes("-")) {
    const low = parseNumber(rangeText, spec, fail);
    return [low, stepped ? spec.max : low];
  }
  const bounds = rangeText.split("-");
  if (bounds.length !== 2) {
    fail(`"${rangeText}" is not a range`);
  }
  const low = parseNumber(bounds[0]!, spec, fail);
  const high = parseNumber(bounds[1]!, spec, fail);
  if (low > high) {
    fail(`the range "${rangeText}" runs backwards`);
  }
  return [low, high];
}

function parseNumber(
  text: string,
  spec: FieldSpec,
  fail: (why: string) => never,
): number {
  if (!/^\d+$/.test(text)) {
    fail(`"${text}" is not a number`);
  }
  const value = Number(text);
  if (value < spec.min || value > spec.max) {
    fail(`${value} is outside ${spec.min}-${spec.max}`);
  }
  return value;
}
