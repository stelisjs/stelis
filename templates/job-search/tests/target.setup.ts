import { targetRepository } from "./project.ts";

process.env["JOB_SEARCH_TARGET"] ??= targetRepository();
