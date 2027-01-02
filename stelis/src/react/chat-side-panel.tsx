import { PanelRightIcon } from "lucide-react";
import {
  useLayoutEffect,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { Button } from "./ui/button.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs.js";

const HIDDEN_KEY = "stelis.chat.sidePanel.hidden";
const WIDTH_KEY = "stelis.chat.sidePanel.width";
const WIDTH_VARIABLE = "--stelis-chat-sidepanel-width";
const NARROW_WIDTH = 760;

export type SidePanelPlace = "beside" | "over" | "hidden";

export interface SidePanelLabels {
  sidePanel: string;
  showPanel: string;
  hidePanel: string;
  resizePanel: string;
}

export const sidePanelLabels: SidePanelLabels = {
  sidePanel: "Side panel",
  showPanel: "Show panel",
  hidePanel: "Hide panel",
  resizePanel: "Resize panel",
};

export interface SidePanelTab {
  id: string;
  label: string;
  icon: ReactNode;
  content: ReactNode;
}

function useNarrow(container: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = container.current!;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
      setNarrow(width > 0 && width <= NARROW_WIDTH);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [container]);
  return narrow;
}

export function useSidePanel(container: RefObject<HTMLElement | null>) {
  const narrow = useNarrow(container);
  const [hidden, setHidden] = useState(
    () => localStorage.getItem(HIDDEN_KEY) === "true",
  );
  const [over, setOver] = useState(false);
  const [width, setWidth] = useState(() => {
    const kept = Number(localStorage.getItem(WIDTH_KEY));
    return kept > 0 ? kept : undefined;
  });
  const [focus, setFocus] = useState(false);
  const shown = narrow ? over : !hidden;
  const place: SidePanelPlace = narrow ? "over" : "beside";
  const setShown = (show: boolean, byButton: boolean) => {
    setFocus(byButton);
    if (narrow) {
      setOver(show);
      return;
    }
    setHidden(!show);
    if (show) {
      localStorage.removeItem(HIDDEN_KEY);
    } else {
      localStorage.setItem(HIDDEN_KEY, "true");
    }
  };
  return {
    place: shown ? place : ("hidden" as SidePanelPlace),
    style:
      width === undefined
        ? undefined
        : ({ [WIDTH_VARIABLE]: `${width}px` } as CSSProperties),
    focus,
    show: () => setShown(true, false),
    toggle: (show: boolean) => setShown(show, true),
    resized(size: number) {
      setWidth(size);
      localStorage.setItem(WIDTH_KEY, String(size));
    },
  };
}

export function SidePanelShowButton({
  label,
  focus,
  onClick,
}: {
  label: string;
  focus: boolean;
  onClick(): void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      type="button"
      className="stelis-chat-sidepanel-show"
      autoFocus={focus}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <PanelRightIcon aria-hidden="true" />
    </Button>
  );
}

export function ChatSidePanel({
  tabs,
  resizable,
  focus,
  labels,
  onHide,
  onResized,
}: {
  tabs: readonly [SidePanelTab, ...SidePanelTab[]];
  resizable: boolean;
  focus: boolean;
  labels: SidePanelLabels;
  onHide(): void;
  onResized(size: number): void;
}) {
  return (
    <aside className="stelis-chat-sidepanel" aria-label={labels.sidePanel}>
      {resizable ? (
        <ChatResizeHandle
          label={labels.resizePanel}
          className="stelis-chat-resize-sidepanel"
          variable={WIDTH_VARIABLE}
          minWidth={280}
          minRest={360}
          growsLeft
          onResized={onResized}
        />
      ) : null}
      <Tabs defaultValue={tabs[0].id} className="stelis-chat-sidepanel-tabs">
        <header className="stelis-chat-sidepanel-header">
          <TabsList>
            {tabs.map(({ id, label, icon }) => (
              <TabsTrigger key={id} value={id}>
                {icon}
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            autoFocus={focus}
            title={labels.hidePanel}
            aria-label={labels.hidePanel}
            onClick={onHide}
          >
            <PanelRightIcon aria-hidden="true" />
          </Button>
        </header>
        {tabs.map(({ id, content }) => (
          <TabsContent
            key={id}
            value={id}
            className="stelis-chat-sidepanel-content"
          >
            {content}
          </TabsContent>
        ))}
      </Tabs>
    </aside>
  );
}
