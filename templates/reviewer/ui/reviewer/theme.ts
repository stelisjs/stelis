import { useEffect, useState, useSyncExternalStore } from "react";
import { themeToTreeStyles } from "@pierre/trees";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export function useStored<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const stored = localStorage.getItem(`reviewer.${key}`);
    return allowed.find((candidate) => candidate === stored) ?? fallback;
  });
  return [
    value,
    (next) => {
      localStorage.setItem(`reviewer.${key}`, next);
      setValue(next);
    },
  ];
}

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
  const [preference, setPreference] = useStored<ThemePreference>(
    "theme",
    ["system", "light", "dark"],
    "system",
  );
  const systemDark = useSyncExternalStore(subscribeSystem, () => darkQuery().matches);
  const resolved: ResolvedTheme =
    preference === "system" ? (systemDark ? "dark" : "light") : preference;
  useEffect(() => {
    document.documentElement.dataset["theme"] = resolved;
  }, [resolved]);
  return { preference, setPreference, resolved, treeStyles: TREE_STYLES[resolved] };
}
