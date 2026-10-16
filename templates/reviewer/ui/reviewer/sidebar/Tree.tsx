import { useEffect, useRef, type CSSProperties } from "react";
import { FileTree, useFileTree } from "@pierre/trees/react";
import type { TreeFile } from "../../../events/schema.ts";

const INDENT_GUIDES = `[data-item-section="spacing-item"] { opacity: 1; }`;

export function Tree({
  files,
  active,
  style,
  onSelect,
}: {
  files: readonly TreeFile[];
  active: boolean;
  style: CSSProperties;
  onSelect: (file: TreeFile) => void;
}) {
  const paths = files.map((file) => file.treePath);
  const select = useRef(onSelect);
  const byPath = useRef(new Map<string, TreeFile>());
  useEffect(() => {
    select.current = onSelect;
    byPath.current = new Map(files.map((file) => [file.treePath, file]));
  });
  const { model } = useFileTree({
    paths,
    initialExpansion: "open",
    density: "compact",
    unsafeCSS: INDENT_GUIDES,
    onSelectionChange: (selected) => {
      const file = byPath.current.get(selected.at(-1) ?? "");
      if (file) select.current(file);
    },
  });
  const key = paths.join("\0");
  useEffect(() => {
    model.resetPaths(key ? key.split("\0") : []);
  }, [model, key]);
  useEffect(() => {
    if (!active) for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect();
  }, [model, active]);
  return <FileTree model={model} className="file-tree" style={style} />;
}
