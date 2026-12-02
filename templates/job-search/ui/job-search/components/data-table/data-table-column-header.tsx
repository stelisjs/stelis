import { ArrowDown, ArrowUp, ChevronsUpDown, EyeOff } from "lucide-react";
import { useHeaderContext } from "../../hooks/table.ts";
import { Button } from "../ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { cn } from "../../lib/utils.ts";

export function ColumnHeader({ className }: { className?: string }) {
  const { column } = useHeaderContext();
  const title = column.columnDef.meta?.label ?? column.id;
  const canSort = column.getCanSort();
  const canHide = column.getCanHide();
  if (!canSort && !canHide) {
    return <div className={cn(className)}>{title}</div>;
  }
  const sorted = canSort ? column.getIsSorted() : false;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="group -ml-2 h-7 data-[state=open]:bg-accent"
            />
          }
        >
          <span>{title}</span>
          {sorted === "desc" ? (
            <ArrowDown className="ml-1 size-3.5" aria-label="descending" />
          ) : sorted === "asc" ? (
            <ArrowUp className="ml-1 size-3.5" aria-label="ascending" />
          ) : canSort ? (
            <ChevronsUpDown className="ml-1 size-3.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
          ) : null}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {canSort && (
            <>
              <DropdownMenuItem onClick={() => column.toggleSorting(false)}>
                <ArrowUp className="mr-2 size-3.5 text-muted-foreground/70" />
                Asc
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => column.toggleSorting(true)}>
                <ArrowDown className="mr-2 size-3.5 text-muted-foreground/70" />
                Desc
              </DropdownMenuItem>
            </>
          )}
          {canHide && (
            <>
              {canSort && <DropdownMenuSeparator />}
              <DropdownMenuItem onClick={() => column.toggleVisibility(false)}>
                <EyeOff className="mr-2 size-3.5 text-muted-foreground/70" />
                Hide
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
