import { FileTextIcon, UploadIcon } from "lucide-react";
import { useRef, useState } from "react";
import { reason, useStelisClient, type Attachment } from "stelisjs/react";
import { CV_WORKFLOW, SEARCH_WORKFLOW } from "../../events/schema.ts";
import {
  cvRunOf,
  searchRunOf,
  type Search,
} from "../../projections/jobSearch.ts";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Input } from "./components/ui/input.tsx";
import { cn } from "./lib/utils.ts";
import { useCommands, useStore } from "./store.ts";
import { WorkflowBar } from "./WorkflowBar.tsx";

const CV_TYPES = ".pdf,.typ,.md,.txt";

function CvUpload() {
  const cv = useStore((state) => state.cv);
  const client = useStelisClient();
  const { UploadCv } = useCommands();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string>();
  const upload = async (file: File) => {
    setUploading(true);
    setError(undefined);
    try {
      const form = new FormData();
      form.append("files", file);
      const {
        attachments: [{ attachmentId, filename }],
      } = (await client.postForm("/api/attachments", form)) as {
        attachments: [Attachment];
      };
      UploadCv({ attachmentId, filename });
    } catch (err) {
      setError(reason(err));
    } finally {
      setUploading(false);
    }
  };
  return (
    <section
      aria-label="CV"
      className="grid gap-1 rounded-lg border px-3 py-2 text-sm"
    >
      <div className="flex items-center gap-3">
        <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            cv === undefined && "text-muted-foreground",
          )}
        >
          {cv?.filename ??
            "Upload your CV and the assistant saves the searches that fit it."}
        </span>
        <input
          ref={input}
          type="file"
          accept={CV_TYPES}
          aria-label="CV file"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file !== undefined) {
              void upload(file);
            }
          }}
        />
        <Button
          size="sm"
          variant={cv === undefined ? "default" : "outline"}
          disabled={uploading || UploadCv.isInFlight}
          onClick={() => input.current?.click()}
        >
          <UploadIcon />
          {cv === undefined ? "Upload CV" : "Upload another CV"}
        </Button>
      </div>
      {error === undefined ? null : (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

function SearchForm({ search }: { search: Search }) {
  const { OpenSearches, SaveSearch } = useCommands();
  const [name, setName] = useState(search.name);
  const [criteria, setCriteria] = useState(search.criteria);
  return (
    <form
      aria-label="Edit search"
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        SaveSearch({
          searchNum: search.searchNum,
          name,
          criteria,
          active: search.active,
        });
      }}
    >
      <Input
        aria-label="Name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <textarea
        aria-label="Criteria"
        className="min-h-24 rounded-md border bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        value={criteria}
        onChange={(event) => setCriteria(event.target.value)}
      />
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={!name.trim() || !criteria.trim() || SaveSearch.isInFlight}
        >
          Save
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => OpenSearches({})}
        >
          Close
        </Button>
      </div>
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
  const hasCv = useStore((state) => state.cv !== undefined);
  const cvRun = useStore(cvRunOf);
  const run = useStore(searchRunOf);
  const { ReadCv, RunSearches } = useCommands();
  const search = searches.find(({ searchNum }) => searchNum === selected);
  return (
    <div className="grid h-full min-w-0 content-start gap-5 overflow-y-auto p-5">
      <div className="grid gap-2">
        <CvUpload />
        {hasCv ? (
          <WorkflowBar
            workflow={CV_WORKFLOW}
            run={cvRun}
            onStart={() => ReadCv()}
          />
        ) : null}
        <WorkflowBar
          workflow={SEARCH_WORKFLOW}
          run={run}
          onStart={() => RunSearches()}
        />
      </div>
      <h2 className="text-base leading-7 font-semibold">Searches</h2>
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
      {search === undefined ? null : (
        <SearchForm key={search.searchNum} search={search} />
      )}
    </div>
  );
}
