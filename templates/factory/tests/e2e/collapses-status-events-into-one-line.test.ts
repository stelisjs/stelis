import { ChatSystemMessagePosted } from "stelisjs/events";
import { page, play } from "stelisjs/testing";
import { expect, test } from "vitest";
import { stelisBot } from "../../bots/stelis.ts";
import { OpenIssue } from "../../commands/commands.ts";
import { threadOf, writtenWithThread } from "../given.ts";

const issueNum = 1;
const EVENTS = [
  "Format succeeded",
  "Lint succeeded",
  "Test succeeded",
  "Commit succeeded",
];

const thread = () => page().getByRole("region", { name: "Issue thread" });

const shown = (text: string) => thread().getByText(text, { exact: true });

test("status events in a row show as one line, and a click on it shows all of them", async () => {
  await play({
    description: "opens an issue with four status events in a row",
    given: [
      ...writtenWithThread(issueNum),
      ...EVENTS.map((content, index) =>
        ChatSystemMessagePosted.create({
          ...threadOf(issueNum),
          bot: stelisBot.id,
          messageId: `status-${index}`,
          content,
        }),
      ),
    ],
    when: [OpenIssue.create({ issueNum })],
  });

  const line = thread().getByRole("button", {
    name: "Format succeeded, Lint succeeded + 2 more",
  });
  await line.waitFor();
  expect(await line.getAttribute("aria-expanded")).toBe("false");
  expect(await shown("Test succeeded").count()).toBe(0);

  await line.click();
  for (const text of EVENTS) {
    await shown(text).waitFor();
  }
  expect(await thread().getByRole("button", { expanded: true }).count()).toBe(
    1,
  );
});
