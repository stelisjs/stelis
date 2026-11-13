import { useEffect, useRef, type CSSProperties } from "react";
import { FileTree, useFileTree } from "@pierre/trees/react";
import type { TreeFile } from "../../../events/schema.ts";

const TREE_CSS = `
  [data-item-section="spacing-item"] { opacity: 1; }
  [data-icon-name="file-tree-icon-dot"] { display: none; }
`;

export function Tree({
  files,
  done = [],
  selected,
  active,
  style,
  onSelect,
}: {
  files: readonly TreeFile[];
  done?: readonly TreeFile[];
  selected?: string;
  active: boolean;
  style: CSSProperties;
  onSelect: (file: TreeFile) => void;
}) {
  const paths = files.map((file) => file.treePath);
  const select = useRef(onSelect);
  const byPath = useRef(new Map<string, TreeFile>());
  const donePaths = useRef(new Set<string>());
  const selectedPath = useRef(selected);
  useEffect(() => {
    select.current = onSelect;
    selectedPath.current = selected;
    byPath.current = new Map(files.map((file) => [file.treePath, file]));
    donePaths.current = new Set(done.map((file) => file.treePath));
  });
  const { model } = useFileTree({
    paths,
    initialExpansion: "open",
    density: "compact",
    unsafeCSS: TREE_CSS,
    renderRowDecoration: ({ item }) =>
      donePaths.current.has(item.path) ? { text: "✓", title: "Done" } : null,
    onSelectionChange: (picked) => {
      const path = picked.at(-1) ?? "";
      const file = byPath.current.get(path);
      if (file && path !== selectedPath.current) {
        select.current(file);
      }
    },
  });
  const key = paths.join("\0");
  useEffect(() => {
    model.resetPaths(key ? key.split("\0") : []);
  }, [model, key]);
  const doneKey = done.map((file) => file.treePath).join("\0");
  useEffect(() => {
    model.setGitStatus(
      doneKey ? doneKey.split("\0").map((path) => ({ path, status: "ignored" })) : [],
    );
  }, [model, doneKey]);
  useEffect(() => {
    if (!selected) {
      return;
    }
    const others = model.getSelectedPaths().filter((path) => path !== selected);
    for (const path of others) {
      model.getItem(path)?.deselect();
    }
    model.getItem(selected)?.select();
    model.scrollToPath(selected, { offset: "nearest" });
  }, [model, selected, key]);
  useEffect(() => {
    if (!active) {
      for (const path of model.getSelectedPaths()) {
        model.getItem(path)?.deselect();
      }
    }
  }, [model, active]);
  return <FileTree model={model} className="file-tree" style={style} />;
}
