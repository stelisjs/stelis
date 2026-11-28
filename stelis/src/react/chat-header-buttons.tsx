import { ChevronLeftIcon } from "lucide-react";
import { Button } from "./ui/button.js";

export function ChatBackButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <Button
      variant="ghost"
      type="button"
      className="stelis-chat-back"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <ChevronLeftIcon aria-hidden="true" />
    </Button>
  );
}

export function ChatCloseButton({
  label,
  onClick,
}: {
  label: string;
  onClick(): void;
}) {
  return (
    <Button
      variant="ghost"
      type="button"
      className="stelis-chat-close"
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      ×
    </Button>
  );
}
