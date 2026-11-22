import { inspect } from "node:util";

/** `T` with every property optional, all the way down, as an expectation names only what it checks. */
export type DeepPartial<T> = T extends readonly (infer Item)[]
  ? DeepPartial<Item>[]
  : T extends
        | Date
        | Set<unknown>
        | Map<unknown, unknown>
        | ((...args: never[]) => unknown)
    ? T
    : T extends object
      ? { [Key in keyof T]?: DeepPartial<T[Key]> }
      : T;

/** Thrown by an expectation; `actual` and `expected` let a test runner print a diff. */
export class MatchError extends Error {
  readonly actual: unknown;
  readonly expected: unknown;
  readonly showDiff = true;

  constructor(what: string, actual: unknown, expected: unknown) {
    const show = (value: unknown) =>
      inspect(value, { depth: null, sorted: true });
    super(
      `${what} does not match.\n\nExpected:\n${show(expected)}\n\nReceived:\n${show(actual)}`,
    );
    this.name = "MatchError";
    this.actual = actual;
    this.expected = expected;
  }
}

/**
 * Whether `actual` has everything `expected` names: an object matches on the
 * keys given, an array matches item by item at the same length, and anything
 * with an `asymmetricMatch` method, such as `expect.any(String)`, decides for itself.
 */
export function matches(actual: unknown, expected: unknown): boolean {
  if (isAsymmetric(expected)) {
    return expected.asymmetricMatch(actual);
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matches(actual[index], item))
    );
  }
  if (expected instanceof Date) {
    return actual instanceof Date && actual.getTime() === expected.getTime();
  }
  if (isPlainObject(expected)) {
    if (!isPlainObject(actual)) {
      return false;
    }
    return Object.entries(expected).every(([key, value]) =>
      matches(actual[key], value),
    );
  }
  return Object.is(actual, expected);
}

/** Throws a {@link MatchError} showing only the parts of `actual` that `expected` names. */
export function assertMatches(
  what: string,
  actual: unknown,
  expected: unknown,
): void {
  if (!matches(actual, expected)) {
    throw new MatchError(what, prune(actual, expected), expected);
  }
}

function prune(actual: unknown, expected: unknown): unknown {
  if (Array.isArray(expected) && Array.isArray(actual)) {
    return actual.map((item, index) =>
      index < expected.length ? prune(item, expected[index]) : item,
    );
  }
  if (
    isPlainObject(expected) &&
    isPlainObject(actual) &&
    !isAsymmetric(expected)
  ) {
    return Object.fromEntries(
      Object.keys(expected).map((key) => [
        key,
        prune(actual[key], expected[key]),
      ]),
    );
  }
  return actual;
}

function isAsymmetric(
  value: unknown,
): value is { asymmetricMatch(actual: unknown): boolean } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { asymmetricMatch?: unknown }).asymmetricMatch ===
      "function"
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
