import { ChevronDownIcon } from "lucide-react";
import { Button } from "./ui/button.js";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.js";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";

/** Keep schema values typed; the select's string value is only a choice index. */
export function ChatBotSelect({
  id,
  choices,
  value,
  onChange,
  required,
  multiple = false,
  moreLabel = "",
  ...aria
}: {
  id: string;
  choices: unknown[];
  value: unknown;
  onChange(value: unknown): void;
  required: boolean;
  multiple?: boolean;
  moreLabel?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  if (!multiple) {
    const selected = choices.indexOf(value);
    return (
      <Select
        required={required}
        value={selected < 0 ? "" : String(selected)}
        onValueChange={(index) => onChange(choices[Number(index)])}
      >
        <SelectTrigger id={id} className="st:w-full" {...aria}>
          <SelectValue>{selected < 0 ? "—" : String(choices[selected])}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {choices.map((choice, index) => (
            <SelectItem key={index} value={String(index)}>
              {String(choice)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  const values = Array.isArray(value) ? value : [];
  const chosen = choices.filter((choice) => values.includes(choice)).map(String);
  const label =
    chosen.length > 2 && moreLabel
      ? `${chosen.slice(0, 2).join(", ")} ${moreLabel.replace("{count}", String(chosen.length - 2))}`
      : chosen.join(", ");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            className="st:w-full st:justify-between st:min-w-0"
            {...aria}
          />
        }
      >
        <span className="st:truncate">{label || "—"}</span>
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {choices.map((choice, index) => (
          <DropdownMenuCheckboxItem
            key={index}
            checked={values.includes(choice)}
            closeOnClick={false}
            onCheckedChange={(checked) =>
              onChange(
                choices.filter((item) => (item === choice ? checked : values.includes(item))),
              )
            }
          >
            {String(choice)}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
