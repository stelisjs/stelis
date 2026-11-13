import { Crepe } from "@milkdown/crepe";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";

function Surface({ markdown }: { markdown: string }) {
  useEditor(
    (root) =>
      new Crepe({
        root,
        defaultValue: markdown,
        features: {
          [Crepe.Feature.BlockEdit]: false,
          [Crepe.Feature.Toolbar]: false,
          [Crepe.Feature.LinkTooltip]: false,
          [Crepe.Feature.Placeholder]: false,
          [Crepe.Feature.Cursor]: false,
          [Crepe.Feature.ImageBlock]: false,
          [Crepe.Feature.Latex]: false,
        },
      }).setReadonly(true),
    [markdown],
  );
  return <Milkdown />;
}

export function MarkdownView({ markdown }: { markdown: string }) {
  return (
    <MilkdownProvider>
      <Surface markdown={markdown} />
    </MilkdownProvider>
  );
}
