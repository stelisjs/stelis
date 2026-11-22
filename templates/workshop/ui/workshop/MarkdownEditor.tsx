import { Crepe } from "@milkdown/crepe";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/nord.css";
import type { Editor } from "@milkdown/kit/core";
import { editorViewCtx } from "@milkdown/kit/core";
import { Selection } from "@milkdown/kit/prose/state";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import { useEffect, useRef } from "react";

type MarkdownEditorProps = {
  value: string;
  onChange: (markdown: string) => void;
};

function Surface({ value, onChange }: MarkdownEditorProps) {
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  });
  const { loading, get } = useEditor((root) => {
    const crepe = new Crepe({
      root,
      defaultValue: value,
      features: {
        [Crepe.Feature.ImageBlock]: false,
        [Crepe.Feature.Latex]: false,
      },
      featureConfigs: {
        [Crepe.Feature.Placeholder]: { text: "What to build." },
      },
    });
    crepe.on((api) =>
      api.markdownUpdated((_, markdown) => changed.current(markdown)),
    );
    return crepe;
  });
  const placed = useRef<Editor>(undefined);
  useEffect(() => {
    const editor = get();
    if (loading || !editor || placed.current === editor) {
      return;
    }
    placed.current = editor;
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const { doc, schema, tr } = view.state;
      if (doc.lastChild?.type.name !== "paragraph") {
        tr.insert(doc.content.size, schema.nodes.paragraph!.create());
      }
      view.dispatch(tr.setSelection(Selection.atEnd(tr.doc)));
      view.focus();
    });
  }, [loading, get]);
  return <Milkdown />;
}

export function MarkdownEditor(props: MarkdownEditorProps) {
  return (
    <MilkdownProvider>
      <Surface {...props} />
    </MilkdownProvider>
  );
}
