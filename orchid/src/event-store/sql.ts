// The little that the Postgres-backed stores share: how a schema name coming from
// a config or a test reaches DDL safely.

// Rejects anything that would need quoting beyond the identifier rules we rely on,
// so the schema name can be interpolated into DDL without opening a way to inject.
export function assertSafeIdentifier(name: string): void {
  if (!/^[a-z_][a-z0-9_$]*$/i.test(name)) {
    throw new Error(`Unsafe SQL identifier: "${name}".`);
  }
}
