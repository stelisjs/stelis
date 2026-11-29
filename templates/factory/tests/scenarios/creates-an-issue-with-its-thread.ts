import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { CreateIssue } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";

export default {
  description: "creates an issue with the thread of its first chat message",
  when: [CreateIssue.create({})],
  expectProjection: [
    issues,
    {
      issues: {
        1: {
          thread: {
            channelId: expect.any(String),
            threadId: expect.any(String),
          },
        },
      },
    },
  ],
} satisfies Scenario;
