import { z } from "zod";
import { locateSecrets, replaceAt, secretFields, type LocatedSecret } from "./secret.js";

export interface SecretRef {
  secretRef: string;
  version?: number;
}

export interface Secret {
  get(options: { version?: number }): Promise<string>;
  // May return a version already stored for the same value.
  set?(value: string): Promise<{ version?: number } | void>;
}

export type SecretManager = Record<string, Secret>;

export type SecretMemo = Map<string, Promise<string>>;

export function isSecretRef(value: unknown): value is SecretRef {
  if (value === null || typeof value !== "object") return false;
  const { secretRef, version, ...rest } = value as Record<string, unknown>;
  return (
    typeof secretRef === "string" &&
    Object.keys(rest).length === 0 &&
    (version === undefined || Number.isInteger(version))
  );
}

function secretFor(secrets: SecretManager, key: string): Secret | undefined {
  return Object.hasOwn(secrets, key) ? secrets[key] : undefined;
}

const notInManager = (key: string) => `Secret "${key}" is not in \`secretManager\`.`;
const notStorable = (key: string) =>
  `Secret "${key}" has no \`set\` in \`secretManager\`, so its value cannot be stored.`;

function failure(path: PropertyKey[], message: string, input: unknown) {
  return {
    success: false as const,
    error: new z.ZodError([{ code: "custom", path, message, input }]),
  };
}

export function holdsSecret(schema: z.ZodType, payload: unknown): boolean {
  return locateSecrets(secretFields(schema), payload).length > 0;
}

export function storedSecrets(schema: z.ZodType, payload: unknown): LocatedSecret[] {
  return locateSecrets(secretFields(schema), payload).filter(({ value }) => isSecretRef(value));
}

export function namesStoredSecret(schema: z.ZodType, payload: unknown): boolean {
  return storedSecrets(schema, payload).length > 0;
}

// The keys whose secret fields refuse every value, for want of a manager entry.
export function unmanagedSecrets(schemas: Iterable<z.ZodType>, secrets: SecretManager): string[] {
  const keys = new Set<string>();
  for (const schema of schemas) {
    for (const { key } of secretFields(schema)) if (!secretFor(secrets, key)) keys.add(key);
  }
  return [...keys];
}

// A reference is validated by the value it resolves to, and stays a reference.
export async function parseWithSecrets(
  schema: z.ZodType,
  payload: unknown,
  secrets: SecretManager,
): Promise<z.ZodSafeParseResult<unknown>> {
  const located = locateSecrets(secretFields(schema), payload);
  if (located.length === 0) return schema.safeParse(payload);
  const refs: LocatedSecret[] = [];
  for (const entry of located) {
    const { path, key, value } = entry;
    const secret = secretFor(secrets, key);
    if (isSecretRef(value)) {
      if (value.secretRef !== key) {
        return failure(path, `This field holds secret "${key}", not "${value.secretRef}".`, value);
      }
      if (secret === undefined) return failure(path, notInManager(key), value);
      refs.push(entry);
    } else if (typeof value === "string" && secret?.set === undefined) {
      return failure(path, notStorable(key), "[redacted]");
    }
  }
  let input = payload;
  for (const { path, value } of refs) {
    input = replaceAt(input, path, await read(secrets, value as SecretRef));
  }
  const result = schema.safeParse(input);
  if (!result.success) return result;
  let data = result.data;
  for (const { path, value } of refs) data = replaceAt(data, path, value);
  return { success: true, data };
}

// One `set` at a time, so setters that share a store never race.
export async function storeSecrets(
  schema: z.ZodType,
  payload: unknown,
  secrets: SecretManager,
): Promise<unknown> {
  let stored = payload;
  for (const { path, key, value } of locateSecrets(secretFields(schema), payload)) {
    const secret = secretFor(secrets, key);
    if (typeof value !== "string" || secret?.set === undefined) continue;
    const result = await secret.set(value);
    stored = replaceAt(
      stored,
      path,
      result?.version === undefined
        ? { secretRef: key }
        : { secretRef: key, version: result.version },
    );
  }
  return stored;
}

// Synchronous when the payload names no stored secret.
export function resolveSecrets(
  schema: z.ZodType,
  payload: unknown,
  secrets: SecretManager,
  memo: SecretMemo = new Map(),
): unknown {
  const refs = storedSecrets(schema, payload);
  if (refs.length === 0) return payload;
  return Promise.all(
    refs.map(({ value, schema: field }) => readField(secrets, value, field, memo)),
  ).then((values) => {
    let resolved = payload;
    refs.forEach(({ path }, i) => (resolved = replaceAt(resolved, path, values[i])));
    return resolved;
  });
}

// Fetches only the references `state` still holds, each checked by its field's schema.
export async function resolveHeldSecrets<T>(
  state: T,
  refs: ReadonlyMap<object, z.ZodType>,
  secrets: SecretManager,
): Promise<T> {
  const held = new Set<object>();
  substitute(
    state,
    (node) => {
      if (!refs.has(node)) return undefined;
      held.add(node);
      return node;
    },
    new Set(),
  );
  if (held.size === 0) return state;
  const memo: SecretMemo = new Map();
  const values = new Map<object, string>();
  await Promise.all(
    [...held].map(async (ref) => {
      values.set(ref, await readField(secrets, ref, refs.get(ref)!, memo));
    }),
  );
  return substitute(state, (node) => values.get(node), new Set()) as T;
}

// Rebuilds arrays, plain objects and maps only where `replace` changes something below them.
function substitute(
  value: unknown,
  replace: (node: object) => unknown,
  ancestors: Set<object>,
): unknown {
  if (value === null || typeof value !== "object") return value;
  const replaced = replace(value);
  if (replaced !== undefined) return replaced;
  if (ancestors.has(value)) return value;
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const items = value.map((item) => substitute(item, replace, ancestors));
      return items.some((item, i) => item !== value[i]) ? items : value;
    }
    if (value instanceof Map) {
      const entries = [...value].map(
        ([key, item]) => [key, substitute(item, replace, ancestors)] as const,
      );
      return entries.some(([key, item]) => item !== value.get(key)) ? new Map(entries) : value;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    let copy: Record<string, unknown> | undefined;
    for (const [key, item] of Object.entries(value)) {
      const next = substitute(item, replace, ancestors);
      if (next !== item) (copy ??= { ...value })[key] = next;
    }
    return copy ?? value;
  } finally {
    ancestors.delete(value);
  }
}

// The stored rest of the payload passed its schema when appended, so only the value is checked.
async function readField(
  secrets: SecretManager,
  ref: unknown,
  schema: z.ZodType,
  memo: SecretMemo,
): Promise<string> {
  return schema.parse(await read(secrets, ref as SecretRef, memo)) as string;
}

function read(secrets: SecretManager, { secretRef, version }: SecretRef, memo?: SecretMemo) {
  const id = JSON.stringify([secretRef, version]);
  let value = memo?.get(id);
  if (value === undefined) {
    const secret = secretFor(secrets, secretRef);
    if (secret === undefined) return Promise.reject(new Error(notInManager(secretRef)));
    value = secret.get({ version });
    memo?.set(id, value);
  }
  return value;
}
