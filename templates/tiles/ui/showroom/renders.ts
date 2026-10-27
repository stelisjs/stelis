import type { Visualisation } from "../../projections/visualisations.ts";

export interface Render {
  id: string;
  before: string;
  after: string;
}

export function rendersOf(
  visualisations: Visualisation[],
  url: (chatId: string, attachmentId: string) => string,
): Render[] {
  return visualisations.flatMap((visualisation) =>
    visualisation.status === "rendered"
      ? [
          {
            id: visualisation.visualisationId,
            before: url(visualisation.chatId, visualisation.photoId),
            after: url(visualisation.chatId, visualisation.imageId),
          },
        ]
      : [],
  );
}
