import { z } from "zod";

export const SEARCHES_CHANNEL = "searches";
export const JOBS_CHANNEL = "jobs";

export const RESEARCHER = "researcher";
export const DEDUPLICATOR = "deduplicator";
export const JOB_RESEARCHER = "job-researcher";
export const CV_TAILOR = "cv-tailor";
export const APPLICATION_WRITER = "application-writer";

export const JobNum = z.number().int().positive();
export const SearchNum = z.number().int().positive();

export const JobRef = z.object({ jobNum: JobNum });
export type JobRef = z.infer<typeof JobRef>;

export const Thread = z.object({
  channelId: z.string(),
  threadId: z.string(),
});
export type Thread = z.infer<typeof Thread>;

export const Remote = z.enum(["remote", "hybrid", "onsite", "unknown"]);
export type Remote = z.infer<typeof Remote>;

export const Seniority = z.enum([
  "junior",
  "mid",
  "senior",
  "staff",
  "lead",
  "unknown",
]);
export type Seniority = z.infer<typeof Seniority>;

export const Employment = z.enum([
  "full-time",
  "part-time",
  "contract",
  "unknown",
]);
export type Employment = z.infer<typeof Employment>;

const Amount = z.number().int().positive();

export const Salary = z
  .object({
    min: Amount.optional(),
    max: Amount.optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .describe("ISO 4217 code, such as `EUR`."),
    period: z.enum(["year", "month", "day", "hour"]),
    estimated: z
      .literal(true)
      .optional()
      .describe(
        "Set when the figure is another site's estimate and the ad states none.",
      ),
  })
  .refine(({ min, max }) => min !== undefined || max !== undefined, {
    message: "Give a min, a max or both.",
  })
  .describe("The pay in whole units of the currency.");
export type Salary = z.infer<typeof Salary>;

export const JobStatus = z.enum(["new", "shortlisted", "applied", "dismissed"]);
export type JobStatus = z.infer<typeof JobStatus>;

export const JobAdFoundPayload = z.object({
  jobNum: JobNum,
  searchNum: SearchNum.optional().describe(
    "The search that found the ad, from the thread it was found in.",
  ),
  url: z.url().describe("Where the ad is posted."),
  title: z
    .string()
    .trim()
    .min(1)
    .describe(
      "The role as the ad names it, such as `Senior Backend Engineer`, without the stack, the location or the remote policy.",
    ),
  company: z
    .string()
    .trim()
    .min(1)
    .describe(
      "The employer. A recruiter's ad that does not name the employer has the recruiter here.",
    ),
  recruiter: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("The agency that posted the ad."),
  location: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "The city of the office, such as `Zagreb`. Leave it out for a job with no office.",
    ),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional()
    .describe(
      "ISO 3166-1 code of the office's country, or of the one country a remote job is limited to. Leave it out when the job is open to several countries and say which in `eligibility`.",
    ),
  remote: Remote.describe("Whether the job is remote, hybrid or on-site."),
  eligibility: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Who may apply and when they must work, such as `EU residents, CET hours` or `US work authorization`.",
    ),
  seniority: Seniority.describe(
    "The level the ad asks for. `staff` covers principal, `lead` covers team lead and manager.",
  ),
  employment: Employment.describe("The kind of contract."),
  experience: z
    .number()
    .int()
    .min(0)
    .max(30)
    .optional()
    .describe(
      "The fewest years of experience the ad asks for, such as 5 for `5+ years` or 3 for `3 to 5 years`. Leave it out when the ad states no number.",
    ),
  stack: z
    .array(z.string().trim().min(1))
    .max(6)
    .describe(
      "The main technologies the ad asks for, the most important first, each in its usual spelling such as `TypeScript`.",
    ),
  salary: Salary.optional(),
  source: z
    .string()
    .trim()
    .min(1)
    .describe(
      "The site the ad is on, such as `LinkedIn` or the company's own.",
    ),
  postedAt: z.iso
    .date()
    .optional()
    .describe("The date the ad was posted, whenever the ad shows one."),
  applyBy: z.iso.date().optional().describe("The last day to apply."),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .describe(
      "What the job is in two or three sentences: the product, the team and what they ask for.",
    ),
  description: z.string().trim().min(1).describe("The whole ad in markdown."),
});
export const JobAdFields = JobAdFoundPayload.omit({ jobNum: true });
export type JobAdFields = z.infer<typeof JobAdFields>;

export const CliStageName = z.enum(["Compile", "Commit"]);
export type CliStageName = z.infer<typeof CliStageName>;

export const isCliStage = (stage: string): stage is CliStageName =>
  CliStageName.safeParse(stage).success;

export const StepStatus = z.enum(["running", "done", "failed"]);
export type StepStatus = z.infer<typeof StepStatus>;

export const StageOutcome = z.enum(["succeeded", "failed"]);
export type StageOutcome = z.infer<typeof StageOutcome>;

export const StageEntry = z.object({
  jobNum: JobNum,
  stepId: z.string(),
  stage: CliStageName,
  status: z.enum(["started", ...StageOutcome.options]),
});
export type StageEntry = z.infer<typeof StageEntry>;

export const BotStageStart = z.strictObject({
  jobNum: JobNum,
  stage: z.string(),
  status: z.literal("started"),
});
export type BotStageStart = z.infer<typeof BotStageStart>;

export const ScenarioInfo = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  stages: z.array(z.string()),
  file: z.string(),
  doing: z.record(z.string(), z.string()),
});
export type ScenarioInfo = z.infer<typeof ScenarioInfo>;

export const SortColumn = z.enum([
  "title",
  "company",
  "location",
  "country",
  "remote",
  "seniority",
  "employment",
  "experience",
  "salary",
  "source",
  "postedAt",
  "applyBy",
  "foundAt",
  "searchNum",
  "status",
]);
export type SortColumn = z.infer<typeof SortColumn>;

export const JobAdsView = z.object({
  text: z.string().optional(),
  status: z.array(JobStatus).optional(),
  remote: z.array(Remote).optional(),
  country: z.array(z.string()).optional(),
  seniority: z.array(Seniority).optional(),
  experience: z.array(z.number().int().min(0)).optional(),
  source: z.array(z.string()).optional(),
  searchNum: SearchNum.optional(),
  duplicates: z.boolean(),
  sort: z.object({ column: SortColumn, desc: z.boolean() }),
  page: z.number().int().min(0),
  pageSize: z.number().int().min(1).max(200),
});
export type JobAdsView = z.infer<typeof JobAdsView>;

export const JobAdRow = z.object({
  jobNum: JobNum,
  searchNum: SearchNum.optional(),
  url: z.string(),
  title: z.string(),
  company: z.string(),
  recruiter: z.string().optional(),
  location: z.string().optional(),
  country: z.string().optional(),
  remote: Remote,
  eligibility: z.string().optional(),
  seniority: Seniority,
  employment: Employment,
  experience: z.number().optional(),
  stack: z.array(z.string()),
  salary: Salary.optional(),
  source: z.string(),
  postedAt: z.string().optional(),
  applyBy: z.string().optional(),
  summary: z.string(),
  foundAt: z.string(),
  status: JobStatus,
  duplicateOf: JobNum.optional(),
});
export type JobAdRow = z.infer<typeof JobAdRow>;

export const Facets = z.object({
  status: z.record(z.string(), z.number()),
  remote: z.record(z.string(), z.number()),
  country: z.record(z.string(), z.number()),
  seniority: z.record(z.string(), z.number()),
  experience: z.record(z.string(), z.number()),
  source: z.record(z.string(), z.number()),
});
export type Facets = z.infer<typeof Facets>;

export const JobAdsPage = z.object({
  rows: z.array(JobAdRow),
  total: z.number(),
  facets: Facets,
});
export type JobAdsPage = z.infer<typeof JobAdsPage>;

export const FoundAd = z.object({
  jobNum: JobNum,
  title: z.string(),
  company: z.string(),
  location: z.string().optional(),
  country: z.string().optional(),
  url: z.string(),
  postedAt: z.string().optional(),
  duplicateOf: JobNum.optional(),
});

export const JobAd = z.object({
  jobNum: JobNum,
  searchNum: SearchNum.optional(),
  url: z.string(),
  title: z.string(),
  company: z.string(),
  recruiter: z.string().optional(),
  location: z.string().optional(),
  country: z.string().optional(),
  remote: Remote,
  eligibility: z.string().optional(),
  seniority: Seniority,
  employment: Employment,
  experience: z.number().optional(),
  stack: z.array(z.string()),
  salary: Salary.optional(),
  source: z.string(),
  postedAt: z.string().optional(),
  applyBy: z.string().optional(),
  summary: z.string(),
  foundAt: z.string(),
  status: JobStatus,
  duplicateOf: JobNum.optional(),
  description: z.string(),
  checked: z.boolean(),
  directory: z
    .string()
    .optional()
    .describe(
      "The job's directory in the worktree you run in, where every file of the job goes.",
    ),
  duplicates: z.array(
    JobAdRow.pick({
      jobNum: true,
      url: true,
      source: true,
      title: true,
      company: true,
    }),
  ),
});
export type JobAd = z.infer<typeof JobAd>;

export const JobFile = z.object({
  path: z.string(),
  size: z.number(),
  modifiedAt: z.string(),
});
export type JobFile = z.infer<typeof JobFile>;

export const JobFileContent = z.object({
  path: z.string(),
  mediaType: z.string(),
  modifiedAt: z.string(),
  content: z.string().describe("The bytes of the file in base64."),
});
export type JobFileContent = z.infer<typeof JobFileContent>;

export const JobTab = z.enum(["overview", "files"]);
export type JobTab = z.infer<typeof JobTab>;

export const TREE_WIDTH = { min: 160, max: 480, step: 16, initial: 224 };
