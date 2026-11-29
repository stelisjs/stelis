import { eventUnion, projection } from "stelisjs/events";
import {
  VisualisationFailed,
  VisualisationRendered,
  VisualisationRequested,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type { Povrsina } from "../events/schema.ts";
import { patch } from "../utils/patch.ts";

export const VisualisationEvent = eventUnion(
  VisualisationRequested,
  VisualisationRendered,
  VisualisationFailed,
);

interface Requested {
  visualisationId: string;
  enquiryId: string;
  clientId: string;
  channelId: string;
  tileId: string;
  colours: string[];
  finish: Povrsina;
  layout?: string;
  requestedAt: string;
}

export type Visualisation = Requested &
  (
    | { status: "pending" }
    | {
        status: "rendered";
        photoId: string;
        imageId: string;
        renderedAt: string;
      }
    | { status: "failed"; reason: string; failedAt: string }
  );

export type Visualisations = Record<string, Visualisation>;

export const noVisualisations: Visualisations = {};

export function reduceVisualisations(
  state: Visualisations,
  event: DomainEvent,
): Visualisations {
  switch (event.type) {
    case "VisualisationRequested": {
      const { at, ...requested } = event.payload;
      return {
        ...state,
        [requested.visualisationId]: {
          ...requested,
          requestedAt: at,
          status: "pending",
        },
      };
    }
    case "VisualisationRendered": {
      const { visualisationId, photoId, imageId, at } = event.payload;
      return patch(state, visualisationId, {
        status: "rendered",
        photoId,
        imageId,
        renderedAt: at,
      });
    }
    case "VisualisationFailed": {
      const { visualisationId, reason, at } = event.payload;
      return patch(state, visualisationId, {
        status: "failed",
        reason,
        failedAt: at,
      });
    }
    default:
      return state;
  }
}

export const visualisations = projection(VisualisationEvent, {
  initial: () => noVisualisations,
  reduce: reduceVisualisations,
});

export const ofEnquiry = (
  state: Visualisations,
  enquiryId: string,
): Visualisation[] =>
  Object.values(state)
    .filter((visualisation) => visualisation.enquiryId === enquiryId)
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));

export const pendingIn = (
  state: Visualisations,
  channelId: string,
): Visualisation | undefined =>
  Object.values(state).find(
    (visualisation) =>
      visualisation.channelId === channelId &&
      visualisation.status === "pending",
  );
