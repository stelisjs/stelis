import type { Scenario } from "stelisjs/testing";
import { UploadCv } from "../../commands/commands.ts";
import { CV_ATTACHMENT } from "../files.ts";

export default {
  description: "refuses a CV that is no PDF, Typst, Markdown or text file",
  when: [UploadCv.create({ attachmentId: CV_ATTACHMENT, filename: "cv.docx" })],
  rejected: "Upload the CV as a PDF, Typst, Markdown or text file.",
} satisfies Scenario;
