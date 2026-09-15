import { useMemo } from "react";

// React escapes every token as text, including HTML contained in log payloads.
export function JsonView({ value, testId }: { value: unknown; testId?: string }) {
  const tokens = useMemo(() => {
    const json = JSON.stringify(value, null, 2) ?? "null";
    return json
      .split(
        /("(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,
      )
      .map((text, index) => {
        const kind = text.startsWith('"')
          ? text.endsWith(":")
            ? "key"
            : "string"
          : /^(true|false)$/.test(text)
            ? "boolean"
            : text === "null"
              ? "null"
              : /^-?\d/.test(text)
                ? "number"
                : undefined;
        return kind ? (
          <span className={`json-${kind}`} key={index}>
            {text}
          </span>
        ) : (
          text
        );
      });
  }, [value]);
  return (
    <pre className="json-view" data-testid={testId}>
      <code>{tokens}</code>
    </pre>
  );
}
