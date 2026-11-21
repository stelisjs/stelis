export function importAtRuntime<T>(specifier: string): Promise<T> {
  return import(specifier) as Promise<T>;
}
