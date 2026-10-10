export function assertSafeIdentifier(name: string): void {
  if (!/^[a-z_][a-z0-9_$]*$/i.test(name)) {
    throw new Error(`Unsafe SQL identifier: "${name}".`);
  }
}
