import { ListFilterIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Chat } from "stelisjs/react";
import { Button } from "./components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu.tsx";
import { toast } from "./components/ui/toast.tsx";
import { IssueView } from "./IssueView.tsx";
import { pathOf, routeOf } from "./route.ts";
import type { Notice } from "./state.ts";
import { useCommands, useStore } from "./store.ts";
import { Timeline } from "./Timeline.tsx";
import "./workshop.css";

function useLocationSync() {
  const selected = useStore((state) => state.selected);
  const step = useStore((state) => state.step);
  const sessionNum = useStore((state) => state.sessionNum);
  const { SelectIssue, CloseIssueView } = useCommands();
  const shown = useRef(selected);
  useEffect(() => {
    const path = pathOf({ selected, step, sessionNum });
    if (path !== location.pathname) {
      const unpinned = shown.current === selected && step === undefined && sessionNum === undefined;
      if (unpinned) history.replaceState(null, "", path);
      else history.pushState(null, "", path);
    }
    shown.current = selected;
  }, [selected, step, sessionNum]);
  useEffect(() => {
    const follow = () => {
      const { selected, ...route } = routeOf(location.pathname);
      if (selected === undefined) CloseIssueView();
      else SelectIssue({ issueNum: selected, ...route });
    };
    addEventListener("popstate", follow);
    return () => removeEventListener("popstate", follow);
  }, [SelectIssue, CloseIssueView]);
}

function useNoticeToasts() {
  const notices = useStore((state) => state.notices);
  const { DismissNotice } = useCommands();
  const shown = useRef(new WeakSet<Notice>());
  useEffect(() => {
    for (const notice of notices) {
      if (shown.current.has(notice)) continue;
      shown.current.add(notice);
      const { id, type, message } = notice;
      toast.add({
        id,
        type,
        description: message,
        priority: type === "error" ? "high" : "low",
        timeout: type === "error" ? 0 : undefined,
        onClose: () => DismissNotice({ id }),
      });
    }
  }, [notices, DismissNotice]);
}

function SidebarOptionsMenu() {
  const sidebar = useStore((state) => state.sidebar);
  const { SetSidebarOptions } = useCommands();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Sidebar options"
            title="Sidebar options"
          />
        }
      >
        <ListFilterIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuCheckboxItem
          checked={sidebar.commits}
          onCheckedChange={(commits) => SetSidebarOptions({ commits })}
        >
          Show commits
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={sidebar.graph}
          onCheckedChange={(graph) => SetSidebarOptions({ graph })}
        >
          Show commit graph
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={sidebar.grouped}
          onCheckedChange={(grouped) => SetSidebarOptions({ grouped })}
        >
          Group by status
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const SIDEBAR = { initial: 320, min: 200, max: 720 };

function useSidebarWidth() {
  const [width, setWidth] = useState(SIDEBAR.initial);
  const resize = (event: PointerEvent<HTMLDivElement>) => {
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    document.body.style.userSelect = "none";
    const left = handle.previousElementSibling?.getBoundingClientRect().left ?? 0;
    const move = (at: globalThis.PointerEvent) =>
      setWidth(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, at.clientX - left)));
    const stop = () => {
      document.body.style.userSelect = "";
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
  };
  return { width, resize };
}

export function App() {
  const repository = useStore((state) => state.repository);
  const selected = useStore((state) => state.selected);
  const merged = useStore((state) =>
    Object.values(state.issues)
      .map((issue) => issue.merge?.sha)
      .filter(Boolean)
      .join(","),
  );
  const { LoadRepository, NewIssue } = useCommands();
  const { width, resize } = useSidebarWidth();
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, merged]);
  useLocationSync();
  useNoticeToasts();
  return (
    <div className="flex h-screen overflow-hidden p-4">
      <aside
        className="flex shrink-0 flex-col overflow-hidden rounded-xl border bg-card font-system"
        style={{ width }}
      >
        <div className="flex items-center justify-between border-b py-2 pr-2 pl-4">
          <span className="font-bold">Workshop</span>
          <div className="flex items-center gap-1">
            <SidebarOptionsMenu />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="New issue"
              title="New issue"
              onClick={() => NewIssue()}
            >
              <PlusIcon />
            </Button>
          </div>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
          <Timeline selected={selected} />
        </div>
        {repository && (
          <div
            className="truncate border-t px-4 py-2 text-xs text-muted-foreground"
            title="Target repository"
          >
            {repository.path} <code className="font-mono">{repository.mainBranch}</code>
          </div>
        )}
      </aside>
      <div
        className="flex w-4 shrink-0 cursor-col-resize touch-none justify-center after:w-px after:bg-transparent after:transition-colors hover:after:bg-ring"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        onPointerDown={resize}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        {selected !== undefined && (
          <main className="min-h-0 flex-1 overflow-y-auto rounded-xl border bg-card">
            <IssueView issueNum={selected} />
          </main>
        )}
      </div>
      <Chat dynamicBots emptyMessage="Describe a change and the bot writes it up as an issue." />
    </div>
  );
}
