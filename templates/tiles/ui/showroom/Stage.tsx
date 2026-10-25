import { useEffect, useState, type CSSProperties, type DragEvent } from "react";
import { ImagePlus } from "lucide-react";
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
        if (file) onFile(file);
      },
    },
  };
}

function FileInput({ label, onFile }: { label: string; onFile: (file: File) => void }) {
  return (
    <input
      type="file"
      className="hidden-input"
      aria-label={label}
      accept={ACCEPTED.join(",")}
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onFile(file);
        event.target.value = "";
      }}
    />
  );
}

function Dropzone({ onPhoto }: { onPhoto: (file: File) => void }) {
  const { over, handlers } = useDrop(onPhoto);
  return (
    <label className={over ? "dropzone over" : "dropzone"} {...handlers}>
      <FileInput label="Fotografija prostora" onFile={onPhoto} />
      <ImagePlus className="drop-icon" aria-hidden />
      <strong>Povucite fotografiju kuhinje ovdje</strong>
      <span>
        ili <u>odaberite je s uređaja</u>
      </span>
      <small>JPG, PNG ili WebP · snimljeno ravno prema zidu, uz dnevno svjetlo</small>
    </label>
  );
}

function Working({ swatches }: { swatches: string[] }) {
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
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
        <span>Obično traje do minute · {Math.floor((now - started) / 1000)} s</span>
      </div>
    </div>
  );
}

function Compare({ render }: { render: Render }) {
  const [split, setSplit] = useState(50);
  return (
    <div className="compare" style={{ "--split": `${split}%` } as CSSProperties}>
      <img src={render.after} alt="Vaš prostor s pločicama" />
      {render.before && (
        <>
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
        </>
      )}
    </div>
  );
}

export function Stage({
  photo,
  render,
  renders,
  busy,
  swatches,
  notice,
  onPhoto,
  onSelect,
}: {
  photo?: Photo;
  render?: Render;
  renders: Render[];
  busy: boolean;
  swatches: string[];
  notice?: string;
  onPhoto: (file: File) => void;
  onSelect: (renderId: string) => void;
}) {
  const { over, handlers } = useDrop(onPhoto);
  if (!photo) return <Dropzone onPhoto={onPhoto} />;
  const caption = notice ?? (busy ? undefined : render?.caption);
  return (
    <section className="stage" aria-label="Vaš prostor">
      <div className={over ? "frame over" : "frame"} {...handlers}>
        {render ? (
          <Compare key={render.id} render={render} />
        ) : (
          <img className="photo" src={photo.url} alt="Vaša fotografija" />
        )}
        {busy && <Working swatches={swatches} />}
        {!busy && (
          <label className="replace glass">
            <FileInput label="Nova fotografija" onFile={onPhoto} />
            Nova fotografija
          </label>
        )}
      </div>
      {caption && <p className="caption">{caption}</p>}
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
