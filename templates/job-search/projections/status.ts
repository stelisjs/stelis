import type { StageEntry } from "../events/schema.ts";

export const labelOf = (stage: string): string =>
  stage.replace(
    /([a-z])([A-Z])/g,
    (_, end: string, start: string) => `${end} ${start.toLowerCase()}`,
  );

export const entryText = ({ stage, status }: StageEntry): string =>
  `${labelOf(stage)} ${status}`;
