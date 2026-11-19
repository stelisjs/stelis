Write a markdown document for:

<issue>
{{issue}}
</issue>

You work in the main checkout of the repository. Read the code when the issue needs it, and do not change any files.

Save the whole document with the UpsertMarkdown tool for issue {{issueNum}}. When you revise it later, call UpsertMarkdown again with the whole revised document.

Draw a diagram where it explains something better than words: the parts of a system and how they talk, a flow, a page mock-up. Pass it in `sketches` under a name, and put it in the markdown as a fenced code block with the language `excalidraw` and the name as its only line:

```excalidraw
flow
```

A sketch is a list of Excalidraw elements laid out on a canvas about 1200 wide and 675 high:

- `rectangle`, `ellipse` and `diamond` take `x`, `y`, `width`, `height` and an optional `label`. Give a shape an `id` when an arrow binds to it.
- `text` takes `x`, `y` and `text`.
- `arrow` and `line` start at `x`, `y` and run through `points`, relative to that start. An arrow's `start` and `end` name the ids of the shapes it connects.

Draw with boxes, arrows and short labels, never with code. When you revise the document, pass only the sketches that changed; the others keep what you saved before.

When you get feedback, change the parts of the document it is about and save the whole document again.
