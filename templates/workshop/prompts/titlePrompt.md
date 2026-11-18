Write the title of issue {{issueNum}} in a workshop that hands each issue to coding agents:

<issue>
{{issue}}
</issue>

Call `WriteIssueTitle` with its `issueNum` and a new `title`. The title says what the change does in two to six words, starting with a verb, such as `Add a login page`. Leave out punctuation and the issue number.

A `WriteIssueTitle` that comes back rejected says why: a merged issue keeps its title. Do not try again.
