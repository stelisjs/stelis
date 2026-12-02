import { expect, test } from "vitest";
import { questionsOf } from "../../ui/job-search/view.ts";

test("questionsOf reads the questions and leaves answer out of one with nothing under its heading", () => {
  const text = [
    "https://acme.example.com/apply",
    "",
    "## Why Acme?",
    "",
    "The editor team.",
    "Its reviews are fast.",
    "",
    "## Salary expectations?",
    "",
    "## Notice period?",
    "One month.",
  ].join("\n");

  expect(questionsOf(text)).toEqual([
    {
      question: "Why Acme?",
      answer: "The editor team.\nIts reviews are fast.",
    },
    { question: "Salary expectations?" },
    { question: "Notice period?", answer: "One month." },
  ]);
});
