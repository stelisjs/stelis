import type { ChatStart } from "stelisjs/react";
import {
  JOBS_CHANNEL,
  type Employment,
  type JobAd,
  type JobStatus,
  type Remote,
  type Salary,
  type Seniority,
} from "../../events/schema.ts";
import type { State } from "./state.ts";

export const ANSWERS = "application/answers.md";

export const STATUS_LABEL: Record<JobStatus, string> = {
  new: "New",
  shortlisted: "Shortlisted",
  applied: "Applied",
  dismissed: "Dismissed",
};

export const REMOTE_LABEL: Record<Remote, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
  unknown: "Unknown",
};

export const SENIORITY_LABEL: Record<Seniority, string> = {
  junior: "Junior",
  mid: "Mid",
  senior: "Senior",
  staff: "Staff",
  lead: "Lead",
  unknown: "Unknown",
};

export const EMPLOYMENT_LABEL: Record<Employment, string> = {
  "full-time": "Full-time",
  "part-time": "Part-time",
  contract: "Contract",
  unknown: "Unknown",
};

export const experienceOf = (years: number | undefined) =>
  years === undefined ? "" : `${years}+ ${years === 1 ? "year" : "years"}`;

export const dayOf = (iso: string | undefined) =>
  iso === undefined ? "" : new Date(iso).toLocaleDateString();

const countries = new Intl.DisplayNames(["en"], { type: "region" });

export const countryOf = (code: string | undefined) =>
  code === undefined ? "" : (countries.of(code) ?? code);

const PERIOD_SUFFIX: Record<Salary["period"], string> = {
  year: "",
  month: " a month",
  day: " a day",
  hour: " an hour",
};

function amountOf(amount: number, currency: string) {
  const compact = amount >= 10_000;
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 0,
  })
    .format(amount)
    .replace(/(\d)K/, "$1k");
}

export function salaryOf(salary: Salary | undefined) {
  if (salary === undefined) {
    return "";
  }
  const { min, max, currency, period, estimated } = salary;
  const of = (amount: number) => amountOf(amount, currency);
  const range =
    min !== undefined && max !== undefined && min !== max
      ? `${of(min)} to ${of(max)}`
      : min !== undefined && max !== undefined
        ? of(min)
        : min !== undefined
          ? `from ${of(min)}`
          : `up to ${of(max!)}`;
  return `${estimated ? "~" : ""}${range}${PERIOD_SUFFIX[period]}`;
}

export interface Fact {
  label:
    | "Status"
    | "Company"
    | "Sources"
    | "Location"
    | "Salary"
    | "Role"
    | "Experience"
    | "Posted"
    | "Apply by"
    | "Stack";
  value: string;
  muted?: string;
  detail?: string;
  links?: { text: string; url: string }[];
}

const dateOf = (iso: string) =>
  new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00` : iso);

const DAY_MONTH = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});

const dayMonthOf = (iso: string) => DAY_MONTH.format(dateOf(iso));

const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

const midnightOf = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const daysAgo = (iso: string, now: Date) =>
  RELATIVE.format(
    -Math.round((midnightOf(now) - midnightOf(dateOf(iso))) / 86_400_000),
    "day",
  );

const capitalized = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

function locationOf({ remote, location, country }: JobAd) {
  const place = [location, countryOf(country)].filter(Boolean).join(", ");
  const how = remote === "unknown" ? "" : REMOTE_LABEL[remote];
  return how && place ? `${how} in ${place}` : how || place;
}

function roleOf({ seniority, employment }: JobAd) {
  return capitalized(
    [
      seniority === "unknown" ? "" : SENIORITY_LABEL[seniority],
      employment === "unknown"
        ? ""
        : EMPLOYMENT_LABEL[employment].toLowerCase(),
    ]
      .filter(Boolean)
      .join(", "),
  );
}

const recruiterOf = ({ company, recruiter }: JobAd) =>
  recruiter === undefined
    ? undefined
    : recruiter === company
      ? "recruiter"
      : `via ${recruiter}`;

export function factsOf(ad: JobAd, now = new Date()): Fact[] {
  const muted = recruiterOf(ad);
  const facts: Fact[] = [
    { label: "Status", value: STATUS_LABEL[ad.status] },
    {
      label: "Company",
      value: ad.company,
      ...(muted === undefined ? {} : { muted }),
    },
    {
      label: "Sources",
      value: ad.source,
      links: [ad, ...ad.duplicates].map(({ source, url }) => ({
        text: source,
        url,
      })),
    },
    {
      label: "Location",
      value: locationOf(ad),
      ...(ad.eligibility === undefined ? {} : { detail: ad.eligibility }),
    },
    { label: "Salary", value: salaryOf(ad.salary) },
    { label: "Role", value: roleOf(ad) },
    {
      label: "Experience",
      value:
        ad.experience === undefined
          ? ""
          : `${experienceOf(ad.experience)} of experience`,
    },
    {
      label: "Posted",
      value:
        ad.postedAt === undefined
          ? `Found ${dayMonthOf(ad.foundAt)}`
          : `Posted ${daysAgo(ad.postedAt, now)}`,
    },
    {
      label: "Apply by",
      value:
        ad.applyBy === undefined ? "" : `Apply by ${dayMonthOf(ad.applyBy)}`,
    },
    { label: "Stack", value: ad.stack.join(", ") },
  ];
  return facts.filter(({ value }) => value !== "");
}

export interface Question {
  question: string;
  answer?: string;
}

export const questionsOf = (text: string): Question[] =>
  text
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [heading = "", ...lines] = section.split("\n");
      const answer = lines.join("\n").trim();
      return answer === ""
        ? { question: heading.trim() }
        : { question: heading.trim(), answer };
    });

export const unansweredOf = (text: string | undefined) =>
  text === undefined
    ? 0
    : questionsOf(text).filter(({ answer }) => answer === undefined).length;

export const bytesOf = (base64: string) =>
  Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

export const textOf = (base64: string) =>
  new TextDecoder().decode(bytesOf(base64));

export function unansweredIn(
  state: Pick<State, "files" | "contents">,
  jobNum: number,
) {
  if (!state.files[jobNum]?.some(({ path }) => path === ANSWERS)) {
    return 0;
  }
  const answers = state.contents[jobNum]?.[ANSWERS];
  return unansweredOf(answers && textOf(answers.content));
}

export function startOf(state: State): ChatStart | undefined {
  const jobNum = state.page === "job" ? state.jobNum : undefined;
  const ad = jobNum === undefined ? undefined : state.ads[jobNum];
  if (
    jobNum === undefined ||
    ad === undefined ||
    state.jobs[jobNum]?.thread !== undefined
  ) {
    return undefined;
  }
  return {
    channelId: JOBS_CHANNEL,
    workflow: "open-job",
    input: { jobNum },
    text: `**Job #${jobNum}: ${ad.title}** at ${ad.company}\n\nStart the application to give the job its own thread, where the bots research the company, tailor your CV and answer the application form.`,
    label: "Start application",
  };
}
