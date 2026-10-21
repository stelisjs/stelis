export const SERVED_UI = "__stelis_served_ui__";

export interface ServedUiSettings {
  url: string;
}

export function servedUi(): ServedUiSettings | undefined {
  return (globalThis as unknown as Record<string, ServedUiSettings | undefined>)[SERVED_UI];
}
