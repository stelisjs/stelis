// Located from the schema, so a payload is only inspected where a secret is declared.

import { z } from "zod";

export function secret(key: string) {
  if (key.length === 0) throw new Error("secret() needs a non-empty key.");
  return z.string().meta({ secret: key, writeOnly: true });
}

export const EACH: unique symbol = Symbol("each");
type Step = string | typeof EACH;

export interface SecretField {
  path: readonly Step[];
  key: string;
  schema: z.ZodType;
}

export interface LocatedSecret {
  path: PropertyKey[];
  key: string;
  schema: z.ZodType;
  value: unknown;
}

interface Def {
  type: string;
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  valueType?: z.ZodType;
  innerType?: z.ZodType;
  catchall?: z.ZodType;
  getter?: () => z.ZodType;
}

const WRAPPERS = new Set([
  "optional",
  "nullable",
  "default",
  "prefault",
  "nonoptional",
  "readonly",
  "catch",
]);

const fieldsBySchema = new WeakMap<z.ZodType, readonly SecretField[]>();

function secretKey(schema: z.ZodType): string | undefined {
  const meta = (schema as { meta?: () => { secret?: unknown } | undefined }).meta?.();
  return typeof meta?.secret === "string" ? meta.secret : undefined;
}

function defOf(schema: z.ZodType): Def {
  return schema._zod.def as unknown as Def;
}

// Throws for a mark the walk cannot place: inside a union, a pipe, a lazy schema, a tuple.
export function secretFields(schema: z.ZodType): readonly SecretField[] {
  let fields = fieldsBySchema.get(schema);
  if (fields === undefined) {
    const found: SecretField[] = [];
    walk(schema, [], found, new Set());
    fields = found;
    fieldsBySchema.set(schema, fields);
  }
  return fields;
}

function walk(
  schema: z.ZodType,
  path: Step[],
  found: SecretField[],
  ancestors: Set<z.ZodType>,
): void {
  const key = secretKey(schema);
  if (key !== undefined) {
    found.push({ path, key, schema });
    return;
  }
  if (ancestors.has(schema)) return refuseNested(schema, path, "recursive schema");
  ancestors.add(schema);
  const def = defOf(schema);
  if (def.type === "object") {
    for (const [name, child] of Object.entries(def.shape!))
      walk(child, [...path, name], found, ancestors);
    if (def.catchall !== undefined) refuseNested(def.catchall, path, "catchall");
  } else if (def.type === "array") {
    walk(def.element!, [...path, EACH], found, ancestors);
  } else if (def.type === "record") {
    walk(def.valueType!, [...path, EACH], found, ancestors);
  } else if (WRAPPERS.has(def.type)) {
    walk(def.innerType!, path, found, ancestors);
  } else {
    refuseNested(schema, path, def.type);
  }
  ancestors.delete(schema);
}

function refuseNested(schema: z.ZodType, path: Step[], within: string): void {
  if (!containsSecret(schema, new Set())) return;
  const at = path.length === 0 ? "the payload" : `"${path.map(describe).join(".")}"`;
  throw new Error(
    `A secret() field sits inside a ${within} at ${at}. Secret fields may be nested in ` +
      `objects, arrays, records, and optional, nullable or default fields only.`,
  );
}

function containsSecret(value: unknown, seen: Set<unknown>): boolean {
  if (value === null || typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((entry) => containsSecret(entry, seen));
  if (!("_zod" in value)) return Object.values(value).some((entry) => containsSecret(entry, seen));
  const schema = value as z.ZodType;
  if (secretKey(schema) !== undefined) return true;
  const def = defOf(schema);
  return (
    (def.getter !== undefined && containsSecret(def.getter(), seen)) ||
    Object.values(def).some((entry) => containsSecret(entry, seen))
  );
}

function describe(step: Step): string {
  return step === EACH ? "*" : step;
}

// Where each field sits in this payload: one entry per array element or record
// value. A value of the wrong shape is skipped, for the schema to refuse.
export function locateSecrets(fields: readonly SecretField[], payload: unknown): LocatedSecret[] {
  const located: LocatedSecret[] = [];
  for (const field of fields) expand(payload, field.path, [], field, located);
  return located;
}

function expand(
  value: unknown,
  rest: readonly Step[],
  at: PropertyKey[],
  field: SecretField,
  located: LocatedSecret[],
): void {
  if (rest.length === 0) {
    if (value !== undefined && value !== null)
      located.push({ path: at, key: field.key, schema: field.schema, value });
    return;
  }
  if (value === null || typeof value !== "object") return;
  const [step, ...tail] = rest;
  if (step !== EACH) {
    if (Object.hasOwn(value, step!))
      expand((value as Record<string, unknown>)[step!], tail, [...at, step!], field, located);
  } else if (Array.isArray(value)) {
    value.forEach((child, i) => expand(child, tail, [...at, i], field, located));
  } else {
    for (const [name, child] of Object.entries(value))
      expand(child, tail, [...at, name], field, located);
  }
}

// Copies along `path` only, leaving the original payload untouched.
export function replaceAt(root: unknown, path: readonly PropertyKey[], value: unknown): unknown {
  if (path.length === 0) return value;
  const [step, ...rest] = path;
  const copy = (Array.isArray(root) ? [...root] : { ...(root as object) }) as Record<
    PropertyKey,
    unknown
  >;
  copy[step!] = replaceAt(copy[step!], rest, value);
  return copy;
}
