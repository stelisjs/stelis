export function assertSafeIdentifier(name: string): void {
  if (!/^[a-z_][a-z0-9_$]*$/i.test(name)) {
    throw new Error(`Unsafe SQL identifier: "${name}".`);
  }
}

const UNREACHABLE_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EHOSTUNREACH",
]);

export class PostgresUnreachable extends Error {
  readonly url: string;

  constructor(url: string, options?: { cause?: unknown }) {
    super("Cannot connect to Postgres.", options);
    this.name = "PostgresUnreachable";
    this.url = url;
  }
}

export async function reachingPostgres<T>(
  url: string,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (err) {
    const code = (err as { code?: string } | undefined)?.code;
    if (code !== undefined && UNREACHABLE_CODES.has(code)) {
      throw new PostgresUnreachable(url, { cause: err });
    }
    throw err;
  }
}
