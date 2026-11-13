import { useEffect, useState } from "react";

const units: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["minute", 60, 45],
  ["hour", 60 * 60, 22],
  ["day", 24 * 60 * 60, 26],
  ["month", 30 * 24 * 60 * 60, 11],
  ["year", 365 * 24 * 60 * 60, Infinity],
];
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function timeAgo(at: Date, now: number): string {
  const seconds = (now - at.getTime()) / 1000;
  if (seconds < 45) {
    return "just now";
  }
  const [unit, size] = units.find(([, size, below]) => Math.round(seconds / size) < below)!;
  return relative.format(-Math.max(1, Math.round(seconds / size)), unit);
}

function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function TimeAgo({ at }: { at: string }) {
  const now = useNow();
  const date = new Date(at);
  return (
    <time className="time-ago" dateTime={at} title={absolute.format(date)}>
      {timeAgo(date, now)}
    </time>
  );
}
