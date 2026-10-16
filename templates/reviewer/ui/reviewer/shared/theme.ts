import { useSyncExternalStore } from "react";
import { themeToTreeStyles } from "@pierre/trees";
import type { Prefs } from "../../../events/schema.ts";
import { useStore } from "../store/store.ts";

export type ThemePreference = Prefs["theme"];
export type ResolvedTheme = "light" | "dark";

const darkQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

function subscribeSystem(onChange: () => void): () => void {
  const query = darkQuery();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const TREE_STYLES: Record<ResolvedTheme, Record<string, string>> = {
  light: themeToTreeStyles({
    type: "light",
    colors: {
      "sideBar.background": "#f6f7f9",
      "sideBar.foreground": "#1f2328",
      "sideBar.border": "#dfe2e7",
      "list.hoverBackground": "#eceff3",
      "list.activeSelectionBackground": "#dbe6fb",
      "list.activeSelectionForeground": "#1f2328",
      "list.focusOutline": "#2f6feb",
      "input.background": "#ffffff",
      "input.border": "#dfe2e7",
    },
  }),
  dark: themeToTreeStyles({
    type: "dark",
    colors: {
      "sideBar.background": "#151b23",
      "sideBar.foreground": "#e6edf3",
      "sideBar.border": "#2d353f",
      "list.hoverBackground": "#212a35",
      "list.activeSelectionBackground": "#1f3354",
      "list.activeSelectionForeground": "#e6edf3",
      "list.focusOutline": "#4c8dff",
      "input.background": "#1c232c",
      "input.border": "#2d353f",
    },
  }),
};

export function useTheme() {
  const preference = useStore((state) => state.topbar.prefs.theme);
  const systemDark = useSyncExternalStore(
    subscribeSystem,
    () => darkQuery().matches,
    () => false,
  );
  const resolved: ResolvedTheme =
    preference === "system" ? (systemDark ? "dark" : "light") : preference;
  return { resolved, treeStyles: TREE_STYLES[resolved] };
}
