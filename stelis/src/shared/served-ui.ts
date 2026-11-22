export const SERVED_UI = "__stelis_served_ui__";

export interface StatusBarStyle {
  /** CSS background of the status bar. */
  background?: string;
  /** CSS border along the top edge of the status bar. */
  border?: string;
  /** Opacity of the stelis version, from 0 to 1. */
  versionOpacity?: number;
}

export interface ServedUiSettings {
  url?: string;
  statusBar?: StatusBarStyle;
  snapshot?: string;
}

export function servedUi(): ServedUiSettings | undefined {
  return (
    globalThis as unknown as Record<string, ServedUiSettings | undefined>
  )[SERVED_UI];
}
