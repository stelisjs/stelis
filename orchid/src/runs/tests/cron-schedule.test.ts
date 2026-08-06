// The parser and the one question a schedule answers. Every date is built from
// local components, so the expectations hold in any timezone.

import { describe, expect, test } from "vitest";
import { CronParseError, parseCron } from "../cron-schedule.js";

const at = (
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
): Date => new Date(year, month - 1, day, hour, minute);

const next = (expression: string, after: Date): Date =>
  parseCron(expression).next(after);

describe("parseCron", () => {
  test("rejects the wrong number of fields", () => {
    expect(() => parseCron("* * * *")).toThrow(/five fields/);
    expect(() => parseCron("* * * * * *")).toThrow(/five fields/);
    expect(() => parseCron("")).toThrow(/has 0/);
  });

  test("rejects values outside a field's range", () => {
    expect(() => parseCron("60 * * * *")).toThrow(/minute .* outside 0-59/);
    expect(() => parseCron("* 24 * * *")).toThrow(/hour .* outside 0-23/);
    expect(() => parseCron("* * 0 * *")).toThrow(/day-of-month .* outside 1-31/);
    expect(() => parseCron("* * * 13 *")).toThrow(/month .* outside 1-12/);
    expect(() => parseCron("* * * * 8")).toThrow(/day-of-week .* outside 0-7/);
  });

  test("rejects what is not a number, a backwards range, and a zero step", () => {
    expect(() => parseCron("mon * * * *")).toThrow(/not a number/);
    expect(() => parseCron("5-1 * * * *")).toThrow(/runs backwards/);
    expect(() => parseCron("*/0 * * * *")).toThrow(/step must be 1 or more/);
    expect(() => parseCron("*/ * * * *")).toThrow(/malformed step/);
    expect(() => parseCron("1,,2 * * * *")).toThrow(/empty list entry/);
  });

  test("throws CronParseError, by name", () => {
    try {
      parseCron("bad");
      expect.unreachable();
    } catch (err) {
      expect((err as Error).name).toBe("CronParseError");
      expect(err).toBeInstanceOf(CronParseError);
    }
  });
});

describe("next", () => {
  test("every five minutes, strictly after the given minute", () => {
    expect(next("*/5 * * * *", at(2026, 1, 15, 10, 32))).toEqual(at(2026, 1, 15, 10, 35));
    expect(next("*/5 * * * *", at(2026, 1, 15, 10, 35))).toEqual(at(2026, 1, 15, 10, 40));
  });

  test("a daily time already past today lands tomorrow", () => {
    expect(next("0 3 * * *", at(2026, 1, 15, 4, 0))).toEqual(at(2026, 1, 16, 3, 0));
  });

  test("lists and ranges", () => {
    expect(next("0,30 9-17 * * *", at(2026, 1, 15, 9, 5))).toEqual(at(2026, 1, 15, 9, 30));
    expect(next("0,30 9-17 * * *", at(2026, 1, 15, 17, 31))).toEqual(at(2026, 1, 16, 9, 0));
  });

  test("a stepped range and the open-ended n/step", () => {
    // 10-40/15 is {10, 25, 40}.
    expect(next("10-40/15 * * * *", at(2026, 1, 15, 10, 26))).toEqual(at(2026, 1, 15, 10, 40));
    // 20/10 runs from 20 to the top of the field: {20, 30, 40, 50}.
    expect(next("20/10 * * * *", at(2026, 1, 15, 10, 51))).toEqual(at(2026, 1, 15, 11, 20));
  });

  test("a monthly day rolls into the next month, a yearly one into the next year", () => {
    expect(next("30 14 1 * *", at(2026, 1, 15))).toEqual(at(2026, 2, 1, 14, 30));
    expect(next("0 0 1 1 *", at(2026, 2, 1))).toEqual(at(2027, 1, 1));
  });

  test("day-of-week, with 7 as Sunday like 0", () => {
    // 2026-01-02 is a Friday; the Monday after is the 5th, the Sunday the 4th.
    expect(next("0 0 * * 1", at(2026, 1, 2))).toEqual(at(2026, 1, 5));
    expect(next("0 0 * * 7", at(2026, 1, 2))).toEqual(at(2026, 1, 4));
    expect(next("0 0 * * 0", at(2026, 1, 2))).toEqual(at(2026, 1, 4));
  });

  test("restricted day-of-month and day-of-week match on either, as classic cron does", () => {
    // The 13th or a Friday: from New Year 2026 (a Thursday), Friday the 2nd
    // comes first.
    expect(next("0 0 13 * 5", at(2026, 1, 1, 0, 30))).toEqual(at(2026, 1, 2));
    // With only day-of-month restricted, the 13th alone matches.
    expect(next("0 0 13 * *", at(2026, 1, 1, 0, 30))).toEqual(at(2026, 1, 13));
  });

  test("a leap-day schedule finds the next leap year", () => {
    expect(next("0 0 29 2 *", at(2026, 3, 1))).toEqual(at(2028, 2, 29));
  });

  test("an expression that never names a real day throws", () => {
    expect(() => next("0 0 30 2 *", at(2026, 1, 1))).toThrow(/never matches/);
  });
});
