import type { Visualisation } from "../../projections/visualisations.ts";

export interface Render {
  id: string;
  before: string;
  after: string;
}

export function rendersOf(
  visualisations: Visualisation[],
  url: (channelId: string, attachmentId: string) => string,
): Render[] {
  return visualisations.flatMap((visualisation) =>
    visualisation.status === "rendered"
      ? [
          {
            id: visualisation.visualisationId,
            before: url(visualisation.channelId, visualisation.photoId),
            after: url(visualisation.channelId, visualisation.imageId),
          },
        ]
      : [],
  );
}
