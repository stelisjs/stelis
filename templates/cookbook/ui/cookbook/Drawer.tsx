import { useEffect, useRef, type ReactNode } from "react";
import type { Copy } from "./i18n.ts";

export function Drawer({
  title,
  copy,
  onClose,
  children,
}: {
  title: string;
  copy: Copy;
  onClose(): void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="pantry-drawer"
      aria-labelledby="drawer-title"
      onCancel={onClose}
    >
      <header>
        <h2 id="drawer-title">{title}</h2>
        <button className="close" aria-label={copy.close} onClick={onClose}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
