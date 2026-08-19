// A five-field cron expression, minute and hour and day of month and month and
// day of week, parsed once, then asked one question: the next local minute it
// matches.
//
// The dialect is the classic one: numbers, `*`, ranges (`1-5`), steps (`*/15`,
// `10-40/5`) and lists (`0,30`), with day-of-week 0–7 where both 0 and 7 are
// Sunday. Names (`mon`, `jan`) are not accepted. As in classic cron, when both
// day fields are restricted a day matches either of them; otherwise it must
// match both.

export class CronParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CronParseError";
  }
}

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

// How far `next` scans before declaring the expression unmatchable. Anything
// that matches at all matches within this window, a leap-day schedule
// included.
const SCAN_LIMIT_DAYS = 366 * 5;

interface Field {
  values: ReadonlySet<number>;
  // Whether the field is anything but a bare `*`. What the two day fields'
  // either-or rule turns on.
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
  return new CronSchedule(expression, minute!, hour!, dayOfMonth!, month!, dayOfWeek!);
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

  // The first matching minute strictly after `after`, in local time.
  next(after: Date): Date {
    const start = new Date(after.getTime());
    start.setSeconds(0, 0);
    start.setMinutes(start.getMinutes() + 1);

    let day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    for (let scanned = 0; scanned < SCAN_LIMIT_DAYS; scanned++) {
      if (this.#dayMatches(day)) {
        for (const hour of this.#hours) {
          for (const minute of this.#minutes) {
            const candidate = new Date(
              day.getFullYear(),
              day.getMonth(),
              day.getDate(),
              hour,
              minute,
            );
            if (candidate < start) continue;
            // A DST gap normalises a nonexistent local time into the next
            // hour; that shifted instant is not what the expression names, so
            // it is skipped like the rest of the gap.
            if (candidate.getHours() !== hour || candidate.getMinutes() !== minute) continue;
            return candidate;
          }
        }
      }
      day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    }
    throw new CronParseError(
      `"${this.#expression}" never matches a date (day-of-month and month name no real day).`,
    );
  }

  #dayMatches(day: Date): boolean {
    if (!this.#months.has(day.getMonth() + 1)) return false;
    const inMonth = this.#dayOfMonth.values.has(day.getDate());
    const inWeek = this.#dayOfWeek.values.has(day.getDay());
    return this.#dayOfMonth.restricted && this.#dayOfWeek.restricted
      ? inMonth || inWeek
      : inMonth && inWeek;
  }
}

function parseField(text: string, spec: FieldSpec, expression: string): Field {
  const fail = (why: string): never => {
    throw new CronParseError(`bad ${spec.name} "${text}" in "${expression}": ${why}.`);
  };

  const values = new Set<number>();
  for (const part of text.split(",")) {
    if (part === "") fail("empty list entry");

    const [rangeText, stepText, ...extra] = part.split("/");
    if (extra.length > 0 || stepText === "") fail(`"${part}" has a malformed step`);
    const step = stepText === undefined ? 1 : parseNumber(stepText, spec, fail);
    if (step < 1) fail("a step must be 1 or more");

    let low: number;
    let high: number;
    if (rangeText === "*") {
      low = spec.min;
      high = spec.max;
    } else if (rangeText!.includes("-")) {
      const bounds = rangeText!.split("-");
      if (bounds.length !== 2) fail(`"${rangeText}" is not a range`);
      low = parseNumber(bounds[0]!, spec, fail);
      high = parseNumber(bounds[1]!, spec, fail);
      if (low > high) fail(`the range "${rangeText}" runs backwards`);
    } else {
      low = parseNumber(rangeText!, spec, fail);
      // As in classic cron, `n/step` means "from n to the top of the field".
      high = stepText === undefined ? low : spec.max;
    }

    for (let value = low; value <= high; value += step) {
      // Both 0 and 7 are Sunday.
      values.add(spec.name === "day-of-week" && value === 7 ? 0 : value);
    }
  }

  return { values, restricted: text !== "*" };
}

function parseNumber(
  text: string,
  spec: FieldSpec,
  fail: (why: string) => never,
): number {
  if (!/^\d+$/.test(text)) fail(`"${text}" is not a number`);
  const value = Number(text);
  if (value < spec.min || value > spec.max) {
    fail(`${value} is outside ${spec.min}-${spec.max}`);
  }
  return value;
}
