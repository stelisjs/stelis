---
name: plan-searches
description: Read the CV and save the searches for the job ads that fit it. Use when asked to read the CV or turn it into searches.
---

Read the CV, the `cv.pdf`, `cv.typ`, `cv.md` or `cv.txt` in the directory you are in, and `about.md` when it is there.

Work out from them the roles the person can apply for, their seniority, the technologies they know best, the languages they speak, and the places they can work from: where they live, where they worked, and remote.

Read the searches there are with `ListSearches`. Save one search per kind of role with `SaveSearch`, usually two or three. Change a search that covers the same role by its `searchNum` rather than add another, and save a search the CV no longer fits with `active` false.

The message that ends the run names the searches you saved.
