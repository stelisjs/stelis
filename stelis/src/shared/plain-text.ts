/* oxlint-disable no-control-regex */
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
const CSI = /\x1b\[[0-9;:?]*[ -/]*[@-~]/g;
const DCS_APC_PM = /\x1b[P^_][^\x1b]*(?:\x1b\\)?/g;
const OTHER_ESCAPE = /\x1b[ -/]*[0-~]/g;
const ESCAPES_MOST_SPECIFIC_FIRST = [OSC, CSI, DCS_APC_PM, OTHER_ESCAPE];

const CONTROLS_EXCEPT_TAB_LF_CR = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

/**
 * Recorded output as plain lines: escape sequences removed, carriage-return
 * overwrites resolved to what the line ended up saying, and CRLF normalised.
 *
 * Lossy on purpose: it answers what a session said, not what it drew.
 */
export function plainText(output: string): string {
  let text = output;
  for (const escape of ESCAPES_MOST_SPECIFIC_FIRST) {
    text = text.replace(escape, "");
  }
  return text
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map(resolveOverwrites)
    .join("\n")
    .replace(CONTROLS_EXCEPT_TAB_LF_CR, "");
}

function resolveOverwrites(line: string): string {
  if (!line.includes("\r")) {
    return line;
  }
  let resolved = "";
  for (const segment of line.split("\r")) {
    resolved = segment + resolved.slice(segment.length);
  }
  return resolved;
}
