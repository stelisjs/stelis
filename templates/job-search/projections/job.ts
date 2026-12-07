import { eventUnion, projection } from "stelisjs/events";
import type { z } from "zod";
import {
  JobAdChecked,
  JobAdFound,
  JobAdStatusSet,
  JobWorktreeAdded,
} from "../events/events.ts";
import type { JobStatus } from "../events/schema.ts";
import type { Job } from "./jobSearch.ts";

export const JobEvent = eventUnion(
  JobAdFound,
  JobAdChecked,
  JobAdStatusSet,
  JobWorktreeAdded,
);
export type JobEvent = z.infer<typeof JobEvent>;

export interface Ad {
  title: string;
  company: string;
  status: JobStatus;
  checked: boolean;
  duplicateOf?: number;
}

export interface JobState {
  ad?: Ad;
  job?: Job;
}

export function reduceJob(state: JobState, event: JobEvent): JobState {
  const { ad } = state;
  switch (event.type) {
    case "JobAdFound": {
      const { title, company } = event.payload;
      return {
        ...state,
        ad: { title, company, status: "new", checked: false },
      };
    }
    case "JobAdChecked": {
      if (ad === undefined) {
        return state;
      }
      const { duplicateOf } = event.payload;
      const { duplicateOf: _, ...unique } = ad;
      return {
        ...state,
        ad: {
          ...unique,
          checked: true,
          ...(duplicateOf === undefined ? {} : { duplicateOf }),
        },
      };
    }
    case "JobAdStatusSet":
      return ad === undefined
        ? state
        : { ...state, ad: { ...ad, status: event.payload.status } };
    case "JobWorktreeAdded":
      return { ...state, job: event.payload };
  }
}

export const jobProjection = projection(JobEvent, {
  initial: (): JobState => ({}),
  reduce: reduceJob,
});
