import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Button } from "./components/ui/button.tsx";
import { useCommands, useStore } from "./store.ts";

export function Notices() {
  const notices = useStore((state) => state.notices);
  const { DismissNotice } = useCommands();
  return (
    <div className="fixed right-4 bottom-4 z-50 flex w-96 flex-col gap-2">
      {notices.map(({ id, type, message }) => (
        <div
          key={id}
          role={type === "error" ? "alert" : "status"}
          className={cn(
            "flex items-start gap-2 rounded-lg border bg-card p-3 shadow-md",
            type === "error" && "border-destructive/40 text-destructive",
          )}
        >
          <p className="min-w-0 flex-1 whitespace-pre-wrap">{message}</p>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss"
            onClick={() => DismissNotice({ id })}
          >
            <XIcon />
          </Button>
        </div>
      ))}
    </div>
  );
}
