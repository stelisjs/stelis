import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { SEARCH_WORKFLOW } from "../../events/schema.ts";
import { searchRunOf, type Search } from "../../projections/jobSearch.ts";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Input } from "./components/ui/input.tsx";
import { cn } from "./lib/utils.ts";
import { useCommands, useStore } from "./store.ts";
import { WorkflowBar } from "./WorkflowBar.tsx";

function SearchForm({ search }: { search?: Search }) {
  const { SaveSearch } = useCommands();
  const [name, setName] = useState(search?.name ?? "");
  const [criteria, setCriteria] = useState(search?.criteria ?? "");
  return (
    <form
      aria-label={search === undefined ? "New search" : "Edit search"}
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        SaveSearch({
          ...(search === undefined ? {} : { searchNum: search.searchNum }),
          name,
          criteria,
          active: search?.active ?? true,
        });
        if (search === undefined) {
          setName("");
          setCriteria("");
        }
      }}
    >
      <Input
        aria-label="Name"
        placeholder="Name, such as Senior TS, remote EU"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <textarea
        aria-label="Criteria"
        placeholder="What to look for, in your own words"
        className="min-h-24 rounded-md border bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        value={criteria}
        onChange={(event) => setCriteria(event.target.value)}
      />
      <Button
        type="submit"
        size="sm"
        className="justify-self-start"
        disabled={!name.trim() || !criteria.trim() || SaveSearch.isInFlight}
      >
        {search === undefined ? <PlusIcon /> : null}
        {search === undefined ? "Save search" : "Save"}
      </Button>
    </form>
  );
}

function SearchRow({
  search,
  selected,
}: {
  search: Search;
  selected: boolean;
}) {
  const { OpenSearches, SaveSearch } = useCommands();
  const { searchNum, name, criteria, active } = search;
  return (
    <li
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2",
        selected ? "bg-foreground/5" : "hover:bg-foreground/5",
      )}
    >
      <Checkbox
        aria-label={`Search #${searchNum} is active`}
        checked={active}
        onCheckedChange={(checked) =>
          SaveSearch({ searchNum, name, criteria, active: checked })
        }
      />
      <button
        type="button"
        className="grid min-w-0 flex-1 text-left"
        onClick={() => OpenSearches({ searchNum })}
      >
        <span className="truncate font-medium">
          {name} <span className="text-muted-foreground">#{searchNum}</span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {criteria}
        </span>
      </button>
    </li>
  );
}

export function SearchesPage() {
  const searches = Object.values(useStore((state) => state.searches));
  const selected = useStore((state) => state.searchNum);
  const run = useStore(searchRunOf);
  const { OpenSearches, RunSearches } = useCommands();
  const search = searches.find(({ searchNum }) => searchNum === selected);
  return (
    <div className="grid h-full min-w-0 content-start gap-5 overflow-y-auto p-5">
      <WorkflowBar
        workflow={SEARCH_WORKFLOW}
        run={run}
        onStart={(only) =>
          RunSearches(only === undefined ? {} : { scenarios: only })
        }
      />
      <header className="flex items-center gap-3">
        <h2 className="flex-1 text-base leading-7 font-semibold">Searches</h2>
        {search !== undefined && (
          <Button size="sm" variant="outline" onClick={() => OpenSearches({})}>
            <PlusIcon />
            New search
          </Button>
        )}
      </header>
      {searches.length === 0 ? (
        <p className="text-sm text-muted-foreground">No searches yet.</p>
      ) : (
        <ul aria-label="Searches" className="grid gap-1">
          {searches.map((each) => (
            <SearchRow
              key={each.searchNum}
              search={each}
              selected={each.searchNum === selected}
            />
          ))}
        </ul>
      )}
      <SearchForm key={search?.searchNum ?? "new"} search={search} />
    </div>
  );
}
