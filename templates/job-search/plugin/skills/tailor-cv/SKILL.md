---
name: tailor-cv
description: Write a CV for one job in Typst and check that it compiles. Use when asked to write or change the CV of a job.
---

Read `about.md`, the CV (`cv.typ`, `cv.pdf`, `cv.md` or `cv.txt`) and the job's `research` files when they are there.

Write `cv/cv.typ` in the job's `directory`, starting from `cv.typ` when it is there. Use only facts that `about.md` or the CV hold.

Check that it compiles with `typst compile --root . <directory>/cv/cv.typ <directory>/cv/cv.pdf`.

When the message quotes a failed stage, fix what it says.
