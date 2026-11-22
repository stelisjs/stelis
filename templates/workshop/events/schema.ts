import {
  SessionEffort,
  SessionModel,
  SessionOptions,
  SessionPermissionMode,
} from "stelisjs/events";
import { z } from "zod";

export const Model = SessionModel;
export type Model = z.infer<typeof Model>;

export const Effort = SessionEffort;
export type Effort = z.infer<typeof Effort>;

export const PermissionMode = SessionPermissionMode;
export type PermissionMode = z.infer<typeof PermissionMode>;

export const ClaudeOptions = SessionOptions;
export type ClaudeOptions = z.infer<typeof ClaudeOptions>;

export const StepKind = z.enum([
  "agent",
  "command",
  "commit",
  "screenshots",
  "approval",
]);
export type StepKind = z.infer<typeof StepKind>;

export const StageName = z.string().regex(/^\w+$/);

export const SessionTypeName = z.string().regex(/^\w+$/);

export const StageFailure = z.object({ stage: StageName, output: z.string() });
export type StageFailure = z.infer<typeof StageFailure>;

export const ApprovalType = z.enum([
  "default",
  "plan",
  "sketch",
  "markdown",
  "review",
]);
export type ApprovalType = z.infer<typeof ApprovalType>;

export const StageRuns = z.enum([
  "RunProjectCommand",
  "RunIssueSession",
  "CommitIssue",
  "RecordScreenshots",
  "RequestApproval",
  "MergeIssue",
]);
export type StageRuns = z.infer<typeof StageRuns>;

export const WorkflowStage = z.object({
  name: StageName,
  runs: StageRuns,
  approval: ApprovalType.optional(),
  preview: z.string().min(1).optional(),
  claude: ClaudeOptions.optional(),
  retryable: z.boolean().optional(),
  onSuccess: StageName.optional(),
  onFail: StageName.optional(),
});
export type WorkflowStage = z.infer<typeof WorkflowStage>;

export const isRetryable = (stage: WorkflowStage) => stage.retryable !== false;

export const isAgentStage = (stage: WorkflowStage) =>
  stage.runs === "RunIssueSession";

export const isCommandStage = (stage: WorkflowStage) =>
  stage.runs === "RunProjectCommand";

export const isCommitStage = (stage: WorkflowStage) =>
  stage.runs === "CommitIssue";

export const isScreenshotsStage = (stage: WorkflowStage) =>
  stage.runs === "RecordScreenshots";

export const isMergeStage = (stage: WorkflowStage) =>
  stage.runs === "MergeIssue";

export const isApproval = (stage: WorkflowStage) =>
  stage.runs === "RequestApproval";

export const isAgentOrApproval = (stage: WorkflowStage) =>
  isAgentStage(stage) || isApproval(stage);

export const Workflow = z.object({
  id: z.string().min(1),
  name: z.string(),
  worktree: z.literal(false).optional(),
  stages: z.array(WorkflowStage),
});
export type Workflow = z.infer<typeof Workflow>;

export const Repository = z.object({
  path: z.string(),
  mainBranch: z.string(),
  workflows: z.array(Workflow),
  worktrees: z.array(z.string()),
});
export type Repository = z.infer<typeof Repository>;

export const DiffStat = z.object({
  added: z.number().int(),
  removed: z.number().int(),
});
export type DiffStat = z.infer<typeof DiffStat>;

export const ScenarioScreenshots = z.object({
  directory: z.string(),
  name: z.string(),
  screenshots: z.array(z.object({ command: z.string(), file: z.string() })),
});
export type ScenarioScreenshots = z.infer<typeof ScenarioScreenshots>;

export const Screenshots = z.object({
  scenarios: z.array(ScenarioScreenshots),
});

export const ScreenshotImage = z.object({ url: z.string() });

export const IssueNum = z.number().int().positive();

export const IssueRef = z.object({ issueNum: IssueNum });

export const StepId = z.string().min(1);

export const StepResult = z.object({
  outcome: z.enum(["done", "failed", "skipped"]),
  output: z.string().optional(),
  sha: z.string().optional(),
  message: z.string().optional(),
});
export type StepResult = z.infer<typeof StepResult>;

export const Page = z.enum(["issue", "stage"]);
export type Page = z.infer<typeof Page>;

export const IssueLocation = z.object({
  issueNum: IssueNum,
  page: Page.optional(),
  stage: StageName.optional(),
  stepId: StepId.optional(),
});
export type IssueLocation = z.infer<typeof IssueLocation>;

export const SidebarOptions = z.object({
  grouped: z.boolean(),
  hideDone: z.boolean(),
});
export type SidebarOptions = z.infer<typeof SidebarOptions>;

export const IssueUpdate = z.object({
  time: z.string(),
  status: z.enum([
    "issue created",
    "issue updated",
    "issue started",
    "plan created",
    "plan updated",
    "document created",
    "document updated",
  ]),
});
export type IssueUpdate = z.infer<typeof IssueUpdate>;

const Coordinate = z
  .number()
  .describe("Pixels on the slide's canvas; y grows downwards.");

const Label = z
  .object({
    text: z.string().min(1),
    fontSize: z.number().positive().optional(),
  })
  .describe("Text centred inside the shape or along the arrow.");

const Style = {
  id: z
    .string()
    .min(1)
    .optional()
    .describe("Names the element so an arrow's start or end can bind to it."),
  strokeColor: z
    .string()
    .optional()
    .describe('A CSS colour, such as "#1e1e1e".'),
  backgroundColor: z
    .string()
    .optional()
    .describe('A CSS colour, or "transparent".'),
  fillStyle: z.enum(["solid", "hachure", "cross-hatch"]).optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
  strokeWidth: z.number().positive().optional(),
  roughness: z
    .number()
    .min(0)
    .max(2)
    .optional()
    .describe("0 is crisp, 2 is sketchy."),
  opacity: z.number().min(0).max(100).optional(),
};

const ShapeType = z.enum(["rectangle", "ellipse", "diamond"]);

const Shape = z.object({
  type: ShapeType,
  x: Coordinate,
  y: Coordinate,
  width: z.number().positive(),
  height: z.number().positive(),
  label: Label.optional(),
  ...Style,
});

const Text = z.object({
  type: z.literal("text"),
  x: Coordinate,
  y: Coordinate,
  text: z.string().min(1).describe("Free text; new lines break it."),
  fontSize: z.number().positive().optional().describe("20 when left out."),
  textAlign: z.enum(["left", "center", "right"]).optional(),
  ...Style,
});

const Binding = z.object({
  id: z.string().min(1).describe("The id of a shape on the same slide."),
});

const Linear = z.object({
  type: z.enum(["arrow", "line"]),
  x: Coordinate.describe("Where it starts."),
  y: Coordinate.describe("Where it starts."),
  points: z
    .array(z.tuple([z.number(), z.number()]))
    .min(2)
    .optional()
    .describe(
      "Points relative to x and y, the first one [0, 0]. Defaults to a straight 100px line.",
    ),
  start: Binding.optional().describe("The shape the arrow leaves from."),
  end: Binding.optional().describe("The shape the arrow points to."),
  startArrowhead: z
    .enum(["arrow", "triangle", "dot", "bar"])
    .nullable()
    .optional(),
  endArrowhead: z
    .enum(["arrow", "triangle", "dot", "bar"])
    .nullable()
    .optional()
    .describe("An arrow ends in an arrowhead unless this is null."),
  label: Label.optional(),
  ...Style,
});

export const SlideElement = z.union([Shape, Text, Linear]);
export type SlideElement = z.infer<typeof SlideElement>;

export const SlideElements = z
  .array(SlideElement)
  .min(1)
  .superRefine((elements, ctx) => {
    const ids = elements.flatMap(({ id }) => (id === undefined ? [] : [id]));
    const duplicate = ids.find((id, at) => ids.indexOf(id) !== at);
    if (duplicate !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: `Two elements have the id "${duplicate}".`,
      });
    }
    const shapes = new Set(
      elements.flatMap(({ type, id }) =>
        ShapeType.safeParse(type).success && id !== undefined ? [id] : [],
      ),
    );
    for (const element of elements) {
      if (element.type !== "arrow" && element.type !== "line") {
        continue;
      }
      for (const bound of [element.start, element.end]) {
        if (bound && !shapes.has(bound.id)) {
          ctx.addIssue({
            code: "custom",
            message: `An arrow binds to "${bound.id}", which is no shape on this slide.`,
          });
        }
      }
    }
  })
  .describe(
    "Excalidraw elements drawn on the slide. Lay them out on a canvas about 1200 wide and 675 high; the slide is zoomed to fit them.",
  );

export const SlideTitle = z.string().trim().min(1);

export const SlidePlan = z
  .string()
  .trim()
  .min(1)
  .describe(
    "A short markdown explanation, in simple English, of the part of the plan this slide draws. It shows in a narrow column: code examples of a few lines under 40 characters each, and no tables.",
  );

export const Slide = z.object({
  title: SlideTitle,
  plan: SlidePlan,
  elements: SlideElements,
});
export type Slide = z.infer<typeof Slide>;

export const SlideNum = z
  .number()
  .int()
  .positive()
  .describe("The slide's place, from 1.");

export const SketchName = z
  .string()
  .regex(/^[\w-]+$/)
  .describe("Letters, digits, _ and -.");

export const Sketches = z.record(SketchName, SlideElements);
export type Sketches = z.infer<typeof Sketches>;

export const IssueBrief = z.object({
  title: z.string(),
  issue: z.string(),
  plan: z.string().optional(),
  updates: z.array(IssueUpdate),
});
