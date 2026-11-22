import {
  useEffect,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from "react";
import { ImagePlus, Sparkles } from "lucide-react";
import { ACCEPTED, type Photo } from "./photo.ts";
import type { Render } from "./renders.ts";

function useDrop(onFile: (file: File) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (event: DragEvent) => {
        event.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setOver(false);
        const file = event.dataTransfer.files[0];
        if (file) {
          onFile(file);
        }
      },
    },
  };
}

function FileInput({
  label,
  disabled,
  onFile,
}: {
  label: string;
  disabled: boolean;
  onFile: (file: File) => void;
}) {
  return (
    <input
      type="file"
      className="hidden-input"
      aria-label={label}
      disabled={disabled}
      accept={ACCEPTED.join(",")}
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) {
          onFile(file);
        }
        event.target.value = "";
      }}
    />
  );
}

function Working({ swatches, since }: { swatches: string[]; since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="working" role="status">
      <div className="sweep" aria-hidden />
      <div className="loader glass">
        <div className="laying" aria-hidden>
          {Array.from({ length: 9 }, (_, i) => (
            <span
              key={i}
              style={{
                background: swatches[i % swatches.length],
                animationDelay: `${((i % 3) + Math.floor(i / 3)) * 140}ms`,
              }}
            />
          ))}
        </div>
        <strong>Slažemo pločice na vaš zid</strong>
        <span>
          Obično traje do minute ·{" "}
          {Math.max(0, Math.floor((now - since) / 1000))} s
        </span>
      </div>
    </div>
  );
}

function Compare({ render }: { render: Render }) {
  const [split, setSplit] = useState(50);
  return (
    <div
      className="compare"
      style={{ "--split": `${split}%` } as CSSProperties}
    >
      <img src={render.after} alt="Vaš prostor s pločicama" />
      <img className="before" src={render.before} alt="Vaš prostor prije" />
      <span className="tag" aria-hidden>
        Prije
      </span>
      <span className="tag after" aria-hidden>
        Poslije
      </span>
      <span className="handle" aria-hidden />
      <input
        type="range"
        min={0}
        max={100}
        value={split}
        aria-label="Usporedba prije i poslije"
        onChange={(event) => setSplit(Number(event.target.value))}
      />
    </div>
  );
}

function ActionIcon({ icon }: { icon?: ReactNode }) {
  return icon ? (
    <span className="chosen" aria-hidden>
      {icon}
    </span>
  ) : (
    <Sparkles aria-hidden />
  );
}

function Pending({
  photo,
  action,
  icon,
  canVisualise,
  onVisualise,
}: {
  photo: Photo;
  action: string;
  icon?: ReactNode;
  canVisualise: boolean;
  onVisualise: () => void;
}) {
  return (
    <div className="compare pending">
      <img className="photo" src={photo.url} alt="Vaša fotografija" />
      <div className="after-slot">
        <img src={photo.url} alt="" aria-hidden />
        <div className="slot-body">
          <button type="button" disabled={!canVisualise} onClick={onVisualise}>
            <ActionIcon icon={icon} />
            {action}
          </button>
        </div>
      </div>
      <span className="tag" aria-hidden>
        Prije
      </span>
      <span className="tag after" aria-hidden>
        Poslije
      </span>
    </div>
  );
}

export function Stage({
  photo,
  render,
  renders,
  busy,
  since,
  swatches,
  notice,
  action,
  icon,
  canVisualise,
  onPhoto,
  onSelect,
  onVisualise,
}: {
  photo: Photo;
  render?: Render;
  renders: Render[];
  busy: boolean;
  since?: number;
  swatches: string[];
  notice?: string;
  action: string;
  icon?: ReactNode;
  canVisualise: boolean;
  onPhoto: (file: File) => void;
  onSelect: (renderId: string) => void;
  onVisualise: () => void;
}) {
  const { over, handlers } = useDrop(onPhoto);
  return (
    <section className="stage" aria-label="Vaš prostor">
      <div className={over ? "frame over" : "frame"} {...handlers}>
        {render ? (
          <Compare key={render.id} render={render} />
        ) : (
          <Pending
            photo={photo}
            action={action}
            icon={icon}
            canVisualise={canVisualise && !busy}
            onVisualise={onVisualise}
          />
        )}
        {busy && since !== undefined && (
          <Working swatches={swatches} since={since} />
        )}
      </div>
      <p className="upload-row">
        {render && (
          <button
            type="button"
            disabled={!canVisualise || busy}
            onClick={onVisualise}
          >
            <ActionIcon icon={icon} />
            {action}
          </button>
        )}
        <label className={busy ? "upload disabled" : "upload"}>
          <FileInput
            label="Učitajte svoju fotografiju"
            disabled={busy}
            onFile={onPhoto}
          />
          <ImagePlus aria-hidden />
          Učitajte svoju fotografiju
        </label>
      </p>
      {render && (
        <p className="disclaimer">
          Prikaz je izrađen pomoću umjetne inteligencije i može sadržavati
          pogreške.
        </p>
      )}
      {notice && <p className="caption">{notice}</p>}
      {renders.length > 1 && (
        <ul className="renders" aria-label="Vaše vizualizacije">
          {renders.map((option, index) => (
            <li key={option.id}>
              <button
                type="button"
                aria-pressed={option.id === render?.id}
                aria-label={`Vizualizacija ${index + 1}`}
                onClick={() => onSelect(option.id)}
              >
                <img src={option.after} alt="" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
