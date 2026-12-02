import { eventUnion, projection } from "stelisjs/events";
import type { z } from "zod";
import { JobAdChecked, JobAdFound, JobAdStatusSet } from "../events/events.ts";
import type { JobStatus } from "../events/schema.ts";

export const JobAdEvent = eventUnion(JobAdFound, JobAdChecked, JobAdStatusSet);
export type JobAdEvent = z.infer<typeof JobAdEvent>;

export interface Ad {
  title: string;
  company: string;
  status: JobStatus;
  checked: boolean;
  duplicateOf?: number;
}

export interface JobAds {
  ads: Record<number, Ad>;
  last: number;
}

export function reduceJobAds(state: JobAds, event: JobAdEvent): JobAds {
  switch (event.type) {
    case "JobAdFound": {
      const { jobNum, title, company } = event.payload;
      return {
        ads: {
          ...state.ads,
          [jobNum]: { title, company, status: "new", checked: false },
        },
        last: Math.max(state.last, jobNum),
      };
    }
    case "JobAdChecked": {
      const { jobNum, duplicateOf } = event.payload;
      const ad = state.ads[jobNum];
      if (ad === undefined) {
        return state;
      }
      const { duplicateOf: _, ...unique } = ad;
      return {
        ...state,
        ads: {
          ...state.ads,
          [jobNum]: {
            ...unique,
            checked: true,
            ...(duplicateOf === undefined ? {} : { duplicateOf }),
          },
        },
      };
    }
    case "JobAdStatusSet": {
      const { jobNum, status } = event.payload;
      const ad = state.ads[jobNum];
      return ad === undefined
        ? state
        : { ...state, ads: { ...state.ads, [jobNum]: { ...ad, status } } };
    }
  }
}

export const jobAds = projection(JobAdEvent, {
  initial: (): JobAds => ({ ads: {}, last: 0 }),
  reduce: reduceJobAds,
});
