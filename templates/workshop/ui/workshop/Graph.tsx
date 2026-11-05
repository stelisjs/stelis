/* oxlint-disable stelis/no-inline-svg */
import type { Row } from "./graph.ts";

export const ROW = 44;
const LANE = 20;
const RADIUS = 4;
const BEND = 10;

const x = (lane: number) => lane * LANE + LANE / 2;
const y = (row: number) => row * ROW + ROW / 2;

function railPath(row: Row & { kind: "task" }, at: number): string {
  const from = y(at);
  const to = y(row.base);
  const lane = x(row.lane);
  return [
    `M ${lane} ${from}`,
    `L ${lane} ${to - BEND}`,
    `Q ${lane} ${to} ${lane - BEND} ${to}`,
    `L ${x(0)} ${to}`,
  ].join(" ");
}

export function Graph({ rows, lanes }: { rows: readonly Row[]; lanes: number }) {
  const first = rows.findIndex((row) => row.kind === "commit");
  return (
    <svg className="graph-lines" width={lanes * LANE} height={rows.length * ROW} aria-hidden="true">
      {first >= 0 && (
        <line className="trunk" x1={x(0)} y1={y(first)} x2={x(0)} y2={rows.length * ROW} />
      )}
      {rows.map((row, at) =>
        row.kind === "task" ? (
          <path
            key={row.key}
            className={`rail ${row.task.status}${row.planned ? " planned" : ""}`}
            d={railPath(row, at)}
          />
        ) : null,
      )}
      {rows.map((row, at) =>
        row.kind === "task" ? (
          <circle
            key={row.key}
            className={`node ${row.task.status}${row.planned ? " planned" : ""}`}
            cx={x(row.lane)}
            cy={y(at)}
            r={RADIUS}
          />
        ) : (
          <circle key={row.key} className="node commit" cx={x(0)} cy={y(at)} r={RADIUS} />
        ),
      )}
    </svg>
  );
}
