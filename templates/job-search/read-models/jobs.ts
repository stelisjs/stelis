import {
  defineReadModel,
  type SqliteReadModelDb,
  type SqlValue,
} from "stelisjs/read-model/sqlite";
import {
  JobAdChecked,
  JobAdFound,
  JobAdInterestSet,
  JobAdStatusSet,
} from "../events/events.ts";
import {
  Seniority,
  type Employment,
  type Facets,
  type JobAdRow,
  type JobAdsView,
  type JobStatus,
  type Remote,
  type Salary,
  type SortColumn,
} from "../events/schema.ts";

const PERIODS_A_YEAR: Record<Salary["period"], number> = {
  year: 1,
  month: 12,
  day: 220,
  hour: 1760,
};

const yearlyOf = (salary: Salary) =>
  (salary.max ?? salary.min ?? 0) * PERIODS_A_YEAR[salary.period];

export const jobs = defineReadModel({
  file: "data/jobs.db",
  events: [JobAdFound, JobAdChecked, JobAdStatusSet, JobAdInterestSet],
  schema: `
    create table job_ads (
      job_num integer primary key,
      search_num integer,
      url text not null,
      title text not null,
      company text not null,
      recruiter text,
      location text,
      country text,
      remote text not null,
      eligibility text,
      seniority text not null,
      employment text not null,
      experience integer,
      stack text not null,
      salary_min integer,
      salary_max integer,
      salary_currency text,
      salary_period text,
      salary_estimated integer,
      salary_yearly integer,
      source text not null,
      posted_at text,
      apply_by text,
      summary text not null,
      found_at text not null,
      status text not null,
      checked integer not null,
      interested integer not null default 0,
      duplicate_of integer,
      description text not null
    );
    create index job_ads_url on job_ads (url);
    create index job_ads_duplicate_of on job_ads (duplicate_of);
    create virtual table job_ads_fts using fts5 (
      title, company, location, stack, description
    );
  `,
  apply(event, db) {
    if (JobAdFound.is(event)) {
      const ad = event.payload;
      const { salary } = ad;
      db.query(
        `insert into job_ads (job_num, search_num, url, title, company, recruiter, location, country, remote, eligibility, seniority, employment, experience, stack, salary_min, salary_max, salary_currency, salary_period, salary_estimated, salary_yearly, source, posted_at, apply_by, summary, found_at, status, checked, description)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', 0, ?)`,
        [
          ad.jobNum,
          ad.searchNum ?? null,
          ad.url,
          ad.title,
          ad.company,
          ad.recruiter ?? null,
          ad.location ?? null,
          ad.country ?? null,
          ad.remote,
          ad.eligibility ?? null,
          ad.seniority,
          ad.employment,
          ad.experience ?? null,
          JSON.stringify(ad.stack),
          salary?.min ?? null,
          salary?.max ?? null,
          salary?.currency ?? null,
          salary?.period ?? null,
          salary?.estimated === true ? 1 : null,
          salary === undefined ? null : yearlyOf(salary),
          ad.source,
          ad.postedAt ?? null,
          ad.applyBy ?? null,
          ad.summary,
          event.timestamp.toISOString(),
          ad.description,
        ],
      );
      db.query(
        `insert into job_ads_fts (rowid, title, company, location, stack, description) values (?, ?, ?, ?, ?, ?)`,
        [
          ad.jobNum,
          ad.title,
          ad.company,
          ad.location ?? "",
          ad.stack.join(" "),
          ad.description,
        ],
      );
    } else if (JobAdChecked.is(event)) {
      const { jobNum, duplicateOf } = event.payload;
      db.query(
        "update job_ads set checked = 1, duplicate_of = ? where job_num = ?",
        [duplicateOf ?? null, jobNum],
      );
    } else if (JobAdStatusSet.is(event)) {
      const { jobNum, status } = event.payload;
      db.query("update job_ads set status = ? where job_num = ?", [
        status,
        jobNum,
      ]);
    } else if (JobAdInterestSet.is(event)) {
      const { jobNum, interested } = event.payload;
      db.query("update job_ads set interested = ? where job_num = ?", [
        interested ? 1 : 0,
        jobNum,
      ]);
    }
  },
});

export interface JobAdRecord {
  job_num: number;
  search_num: number | null;
  url: string;
  title: string;
  company: string;
  recruiter: string | null;
  location: string | null;
  country: string | null;
  remote: Remote;
  eligibility: string | null;
  seniority: Seniority;
  employment: Employment;
  experience: number | null;
  stack: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: Salary["period"] | null;
  salary_estimated: number | null;
  salary_yearly: number | null;
  source: string;
  posted_at: string | null;
  apply_by: string | null;
  summary: string;
  found_at: string;
  status: JobStatus;
  checked: number;
  interested: number;
  duplicate_of: number | null;
  description: string;
}

const present = <Key extends string, Value>(
  key: Key,
  value: Value | null,
): Partial<Record<Key, Value>> =>
  value === null ? {} : ({ [key]: value } as Record<Key, Value>);

function salaryOf(record: JobAdRecord): Salary | null {
  if (record.salary_currency === null || record.salary_period === null) {
    return null;
  }
  return {
    ...present("min", record.salary_min),
    ...present("max", record.salary_max),
    currency: record.salary_currency,
    period: record.salary_period,
    ...(record.salary_estimated === 1 ? { estimated: true } : {}),
  };
}

export const rowOf = (record: JobAdRecord): JobAdRow => ({
  jobNum: record.job_num,
  ...present("searchNum", record.search_num),
  url: record.url,
  title: record.title,
  company: record.company,
  ...present("recruiter", record.recruiter),
  ...present("location", record.location),
  ...present("country", record.country),
  remote: record.remote,
  ...present("eligibility", record.eligibility),
  seniority: record.seniority,
  employment: record.employment,
  ...present("experience", record.experience),
  stack: JSON.parse(record.stack) as string[],
  ...present("salary", salaryOf(record)),
  source: record.source,
  ...present("postedAt", record.posted_at),
  ...present("applyBy", record.apply_by),
  summary: record.summary,
  foundAt: record.found_at,
  status: record.status,
  ...present("duplicateOf", record.duplicate_of),
});

export const ftsQuery = (text: string): string =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `"${word.replaceAll('"', '""')}"*`)
    .join(" ");

const MATCHES =
  "job_num in (select rowid from job_ads_fts where job_ads_fts match ?)";

export function findJobAds(
  db: SqliteReadModelDb,
  { text, url, limit }: { text?: string; url?: string; limit: number },
): JobAdRecord[] {
  const where: string[] = [];
  const params: SqlValue[] = [];
  if (text !== undefined && ftsQuery(text) !== "") {
    where.push(MATCHES);
    params.push(ftsQuery(text));
  }
  if (url !== undefined) {
    where.push("url = ?");
    params.push(url);
  }
  if (where.length === 0) {
    return [];
  }
  return db.query<JobAdRecord>(
    `select * from job_ads where ${where.join(" or ")} order by job_num desc limit ?`,
    [...params, limit],
  );
}

const RANKED = Seniority.exclude(["unknown"]).options;
const SENIORITY_RANK = `case seniority ${RANKED.map(
  (level, rank) => `when '${level}' then ${rank}`,
).join(" ")} end`;

const COLUMNS: Record<SortColumn, string> = {
  title: "title",
  company: "company",
  location: "location",
  country: "country",
  remote: "remote",
  seniority: SENIORITY_RANK,
  employment: "employment",
  experience: "experience",
  salary: "salary_yearly",
  source: "source",
  postedAt: "posted_at",
  applyBy: "apply_by",
  foundAt: "found_at",
  searchNum: "search_num",
  status: "status",
};

type Facet = keyof Facets;

const FACETS = [
  "status",
  "remote",
  "country",
  "seniority",
  "experience",
  "source",
] as const;

function filtersOf(view: JobAdsView, except?: Facet) {
  const where: string[] = except === undefined ? [] : [`${except} is not null`];
  const params: SqlValue[] = [];
  const text = view.text === undefined ? "" : ftsQuery(view.text);
  if (text !== "") {
    where.push(MATCHES);
    params.push(text);
  }
  for (const facet of FACETS) {
    const values = view[facet] ?? [];
    if (facet !== except && values.length > 0) {
      where.push(`${facet} in (${values.map(() => "?").join(", ")})`);
      params.push(...values);
    }
  }
  if (view.searchNum !== undefined) {
    where.push("search_num = ?");
    params.push(view.searchNum);
  }
  if (!view.duplicates) {
    where.push("duplicate_of is null");
  }
  return {
    clause: where.length === 0 ? "" : `where ${where.join(" and ")}`,
    params,
  };
}

function facetCounts(
  db: SqliteReadModelDb,
  view: JobAdsView,
  facet: Facet,
): Record<string, number> {
  const { clause, params } = filtersOf(view, facet);
  const counts = db.query<{ value: string; count: number }>(
    `select ${facet} as value, count(*) as count from job_ads ${clause} group by ${facet}`,
    params,
  );
  return Object.fromEntries(
    counts.map(({ value, count }) => [value, Number(count)]),
  );
}

export function listJobAds(db: SqliteReadModelDb, view: JobAdsView) {
  const { clause, params } = filtersOf(view);
  const column = COLUMNS[view.sort.column];
  const direction = view.sort.desc ? "desc" : "asc";
  const records = db.query<JobAdRecord>(
    `select * from job_ads ${clause}
     order by ${column} is null, ${column} ${direction}, job_num desc
     limit ? offset ?`,
    [...params, view.pageSize, view.page * view.pageSize],
  );
  const [{ total = 0 } = {}] = db.query<{ total: number }>(
    `select count(*) as total from job_ads ${clause}`,
    params,
  );
  return {
    rows: records.map(rowOf),
    total: Number(total),
    facets: Object.fromEntries(
      FACETS.map((facet) => [facet, facetCounts(db, view, facet)]),
    ) as Facets,
  };
}
