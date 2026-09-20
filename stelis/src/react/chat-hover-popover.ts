import { useId, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from "react";

// A disclosure that opens on hover or focus and closes when both leave it, or
// on Escape. Spread `wrapper` on the element that contains both the button and
// the popover, and `trigger` on the button.
export function useHoverPopover() {
  const id = useId();
  const [open, setOpen] = useState(false);
  return {
    id,
    open,
    wrapper: {
      onMouseEnter: () => setOpen(true),
      onMouseLeave: (event: MouseEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(document.activeElement)) setOpen(false);
      },
      onBlur: (event: FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      },
    },
    trigger: {
      "aria-describedby": open ? id : undefined,
      onFocus: () => setOpen(true),
      onClick: () => setOpen(true),
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      },
    },
  };
}
