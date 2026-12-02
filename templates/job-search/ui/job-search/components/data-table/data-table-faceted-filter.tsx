import { PlusCircle, XCircle } from "lucide-react";
import { Badge } from "../ui/badge.tsx";
import { Button } from "../ui/button.tsx";
import {
  Faceted,
  FacetedContent,
  FacetedEmpty,
  FacetedGroup,
  FacetedInput,
  FacetedItem,
  FacetedList,
  FacetedSeparator,
  FacetedTrigger,
} from "../ui/faceted.tsx";

export interface FacetOption {
  label: string;
  value: string;
  count?: number;
}

export function DataTableFacetedFilter({
  title,
  options,
  value,
  onValueChange,
}: {
  title: string;
  options: FacetOption[];
  value: string[];
  onValueChange: (value: string[]) => void;
}) {
  return (
    <Faceted
      multiple
      value={value}
      onValueChange={(next) => onValueChange(next ?? [])}
    >
      <FacetedTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="h-8 border-dashed"
            aria-label={`${title} filter`}
          />
        }
      >
        {value.length > 0 ? (
          <XCircle
            role="button"
            aria-label={`Clear ${title} filter`}
            onClick={(event) => {
              event.stopPropagation();
              onValueChange([]);
            }}
          />
        ) : (
          <PlusCircle />
        )}
        {title}
        {value.length > 0 && (
          <Badge variant="secondary" className="rounded-sm px-1 font-normal">
            {value.length}
          </Badge>
        )}
      </FacetedTrigger>
      <FacetedContent className="w-56">
        <FacetedInput placeholder={title} />
        <FacetedList>
          <FacetedEmpty>No results found.</FacetedEmpty>
          <FacetedGroup>
            {options.map((option) => (
              <FacetedItem key={option.value} value={option.value}>
                <span className="truncate">{option.label}</span>
                {option.count !== undefined && (
                  <span
                    className="ml-auto font-mono text-xs"
                    aria-label={`${option.count} ${option.label}`}
                  >
                    {option.count}
                  </span>
                )}
              </FacetedItem>
            ))}
          </FacetedGroup>
          {value.length > 0 && (
            <>
              <FacetedSeparator />
              <FacetedGroup>
                <FacetedItem
                  value="__clear"
                  onSelect={() => onValueChange([])}
                  className="justify-center text-center"
                >
                  Clear filters
                </FacetedItem>
              </FacetedGroup>
            </>
          )}
        </FacetedList>
      </FacetedContent>
    </Faceted>
  );
}
