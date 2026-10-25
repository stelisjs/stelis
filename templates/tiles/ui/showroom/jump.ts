import type { MouseEvent } from "react";

export function jump(event: MouseEvent<HTMLAnchorElement>) {
  event.preventDefault();
  document
    .getElementById(event.currentTarget.hash.slice(1))
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}
