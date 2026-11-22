export function shallow(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (
    typeof a !== "object" ||
    a === null ||
    typeof b !== "object" ||
    b === null
  ) {
    return false;
  }
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) {
    return false;
  }
  if (isIterable(a) && isIterable(b)) {
    if (hasIterableEntries(a) && hasIterableEntries(b)) {
      return compareEntries(a, b);
    }
    return compareIterables(a, b);
  }
  return compareEntries(
    { entries: () => Object.entries(a) },
    { entries: () => Object.entries(b) },
  );
}

function isIterable(value: object): value is Iterable<unknown> {
  return Symbol.iterator in value;
}

function hasIterableEntries(
  value: Iterable<unknown>,
): value is Iterable<unknown> & { entries(): Iterable<[unknown, unknown]> } {
  return "entries" in value;
}

function compareEntries(
  a: { entries(): Iterable<[unknown, unknown]> },
  b: { entries(): Iterable<[unknown, unknown]> },
): boolean {
  const mapA = a instanceof Map ? a : new Map(a.entries());
  const mapB = b instanceof Map ? b : new Map(b.entries());
  if (mapA.size !== mapB.size) {
    return false;
  }
  for (const [key, value] of mapA) {
    if (!mapB.has(key) || !Object.is(value, mapB.get(key))) {
      return false;
    }
  }
  return true;
}

function compareIterables(a: Iterable<unknown>, b: Iterable<unknown>): boolean {
  const iteratorA = a[Symbol.iterator]();
  const iteratorB = b[Symbol.iterator]();
  let nextA = iteratorA.next();
  let nextB = iteratorB.next();
  while (!nextA.done && !nextB.done) {
    if (!Object.is(nextA.value, nextB.value)) {
      return false;
    }
    nextA = iteratorA.next();
    nextB = iteratorB.next();
  }
  return !!nextA.done && !!nextB.done;
}
