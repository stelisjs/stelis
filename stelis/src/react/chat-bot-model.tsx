import { ChevronDownIcon } from "lucide-react";
import { useId } from "react";
import { Button } from "./ui/button.js";
import { Label } from "./ui/label.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";

export interface ModelChoice {
  title: string;
  choices: unknown[];
  value: unknown;
  error?: string;
  onChange(value: unknown): void;
}

export function ChatBotModelField({
  model,
  effort,
  chooseLabel,
}: {
  model: ModelChoice;
  effort: ModelChoice;
  chooseLabel: string;
}) {
  const id = useId();
  const errors = [...new Set([model.error, effort.error])].filter(
    (error) => error !== undefined,
  );
  return (
    <div className="stelis-chat-config-field">
      <Label htmlFor={id}>{model.title}</Label>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              id={id}
              type="button"
              variant="outline"
              className="st:w-full st:min-w-0 st:justify-start st:px-3 st:font-normal st:capitalize"
              aria-invalid={errors.length > 0}
              aria-describedby={errors.length > 0 ? `${id}-error` : undefined}
            />
          }
        >
          <span className="st:truncate">
            {model.value === undefined ? chooseLabel : String(model.value)}
          </span>
          {effort.value !== undefined && (
            <span className="st:text-muted-foreground">
              {String(effort.value)}
            </span>
          )}
          <ChevronDownIcon className="st:ml-auto st:opacity-50" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="st:min-w-(--anchor-width) st:capitalize"
        >
          <ChoiceItems choice={model} />
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <span className="st:flex-1">{effort.title}</span>
              {effort.value !== undefined && (
                <span className="st:text-muted-foreground">
                  {String(effort.value)}
                </span>
              )}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="st:capitalize">
              <ChoiceItems choice={effort} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
      {errors.length > 0 && (
        <p id={`${id}-error`} className="stelis-chat-config-error">
          {errors.join(" ")}
        </p>
      )}
    </div>
  );
}

function ChoiceItems({ choice }: { choice: ModelChoice }) {
  return (
    <DropdownMenuRadioGroup
      aria-label={choice.title}
      value={choice.value ?? null}
      onValueChange={choice.onChange}
    >
      {choice.choices.map((value) => (
        <DropdownMenuRadioItem key={String(value)} value={value} closeOnClick>
          {String(value)}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}
