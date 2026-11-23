const TAG = "$stelis";

type Tagged =
  | { [TAG]: "map"; entries: unknown[] }
  | { [TAG]: "set"; values: unknown[] }
  | { [TAG]: "date"; at: string }
  | { [TAG]: "undefined" }
  | { [TAG]: "bigint"; value: string }
  | { [TAG]: "number"; value: string }
  | { [TAG]: "object"; value: Record<string, unknown> };

export function encodeValue(value: unknown): string {
  return JSON.stringify(encode(value));
}

export function decodeValue(text: string): unknown {
  return decode(JSON.parse(text));
}

function encode(value: unknown): unknown {
  if (value === undefined) {
    return { [TAG]: "undefined" };
  }
  if (typeof value === "bigint") {
    return { [TAG]: "bigint", value: value.toString() };
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    return { [TAG]: "number", value: String(value) };
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(encode);
  }
  if (value instanceof Map) {
    return {
      [TAG]: "map",
      entries: [...value].map(([key, item]) => [encode(key), encode(item)]),
    };
  }
  if (value instanceof Set) {
    return { [TAG]: "set", values: [...value].map(encode) };
  }
  if (value instanceof Date) {
    return { [TAG]: "date", at: value.toISOString() };
  }
  const fields = Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, encode(item)]),
  );
  return Object.hasOwn(value, TAG)
    ? { [TAG]: "object", value: fields }
    : fields;
}

function decode(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(decode);
  }
  const tagged = value as Tagged;
  switch (tagged[TAG]) {
    case "undefined":
      return undefined;
    case "bigint":
      return BigInt(tagged.value);
    case "number":
      return Number(tagged.value);
    case "map":
      return new Map(
        (tagged.entries as [unknown, unknown][]).map(([key, item]) => [
          decode(key),
          decode(item),
        ]),
      );
    case "set":
      return new Set(tagged.values.map(decode));
    case "date":
      return new Date(tagged.at);
    case "object":
      return decodeFields(tagged.value);
    default:
      return decodeFields(value as Record<string, unknown>);
  }
}

function decodeFields(
  fields: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, item]) => [key, decode(item)]),
  );
}
