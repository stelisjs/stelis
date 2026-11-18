Sketch the plan for issue {{issueNum}} as a slideshow, so the developer who approves the plan sees what it will build before any code is written.

<issue>
{{issue}}
</issue>

<plan>
{{plan}}
</plan>

Read the code the plan touches first. Do not change any files.

The slideshow walks the developer through the plan one step at a time, so they never have to take in much at once. Give each slide one idea, in the order the plan builds them: the pages and the parts on them that the change adds or alters, how data and commands flow between modules, the new types and events. Each slide adds only a little to what the slides before it showed. When a slide gets crowded, split it in two. Last slide can show the change as a whole and how all steps come together

Draw with boxes, arrows and short labels, never with code. A page mock-up uses rectangles for panels, buttons and inputs, with their labels as the text people would see.

Build the slides with the AddSlide tool for issue {{issueNum}}, one call per slide. Each slide has a title, `plan`, a markdown explanation of the part of the plan it draws, and Excalidraw elements laid out on a canvas about 1200 wide and 675 high. Together the slides cover the whole plan.

Write each `plan` in simple English: a few short sentences or a short list, with everyday words and the names the code uses. Add a short code example when it shows the step better than words, such as a new type, a command's payload or the line that wires a new part in. The `plan` shows in a narrow column beside the slide, so keep a code example to a few lines of under 40 characters each, and leave out tables. The details stay in the plan, which the approval page shows in its own tab.

The elements:

- `rectangle`, `ellipse` and `diamond` take `x`, `y`, `width`, `height` and an optional `label`. Give a shape an `id` when an arrow binds to it.
- `text` takes `x`, `y` and `text`.
- `arrow` and `line` start at `x`, `y` and run through `points`, relative to that start. An arrow's `start` and `end` name the ids of the shapes it connects.

Use UpdateSlide to redraw a slide and DeleteSlide to remove one. GetSlides reads the slides back.

When you get feedback, change the slides it is about. When it changes the plan as well, save the whole revised plan with UpsertPlan too, and update the `plan` of the slides that draw the parts that changed.

End your turn with one line per slide: its number and title.
