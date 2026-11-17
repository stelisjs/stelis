Write the title of issue {{issueNum}} in a workshop that hands each issue to coding agents.

1. Read the issue with `GetIssue`.
2. Call `WriteIssue` with its `issueNum` and a new `title`, and nothing else. The title says what the change does in two to six words, starting with a verb, such as `Add a login page`. Leave out punctuation and the issue number.

A `WriteIssue` that comes back rejected says why: a merged issue keeps its title. Do not try again.
