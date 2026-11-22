Write an implementation plan for:

<issue>
{{issue}}
</issue>

Read the code first. Do not change any files.
Write the plan in simple English as an implementation guide: short steps in the order to do them, with a code snippet wherever the code is not obvious. Keep it as short as you can and leave out details the implementer would work out on their own.
Save the whole plan with the UpsertPlan tool for issue {{issueNum}}. When you revise it later, call UpsertPlan again with the whole revised plan. The agent that implements it starts without your context.

Draw a sketch when a picture shows a part of the plan better than words, or when the issue asks for one: a page mock-up, the parts of a system and how they talk, a flow. A plan that reads well as text needs no sketch. Pass the sketch in `sketches` under a name, and put it in the plan as a fenced code block with the language `excalidraw` and the name as its only line:

```excalidraw
flow
```

A sketch is a list of Excalidraw elements laid out on a canvas about 1200 wide and 675 high:

- `rectangle`, `ellipse` and `diamond` take `x`, `y`, `width`, `height` and an optional `label`. Give a shape an `id` when an arrow binds to it.
- `text` takes `x`, `y` and `text`.
- `arrow` and `line` start at `x`, `y` and run through `points`, relative to that start. An arrow's `start` and `end` name the ids of the shapes it connects.

Draw with boxes, arrows and short labels, never with code. A page mock-up uses rectangles for panels, buttons and inputs, with their labels as the text people would see. When you revise the plan, pass only the sketches that changed; the others keep what you saved before.

The developer who approves the plan sees the sketches. The agent that implements it reads only the text, so write in words everything a sketch shows.
