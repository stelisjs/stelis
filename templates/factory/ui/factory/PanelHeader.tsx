import type { ReactNode } from "react";
import { TabsList } from "./components/ui/tabs.tsx";

export function PanelHeader({
  children,
  tabs,
}: {
  children: ReactNode;
  tabs?: ReactNode;
}) {
  return (
    <header className="shrink-0">
      <div className="flex h-12 items-center gap-3 pr-3 pl-5">{children}</div>
      {tabs !== undefined && <TabsList className="px-5">{tabs}</TabsList>}
    </header>
  );
}
