// Recorded terminal output as text: what a task log reads like outside a terminal
// emulator — in a file, in a pipe, in a `<pre>`.
//
// Stored chunks are what the PTY produced, which is a stream of instructions as
// much as of characters. Dropping the escapes is only half the job — a log full of
// spinner frames still needs the carriage-return overwrites resolved, or every
// redraw arrives as its own line of nothing.

// Sequences a terminal acts on and a reader has no use for, in the order they have
// to be recognised: OSC (which can contain `[`) before CSI, and the shorter forms
// last so they cannot eat a longer one's prefix.
const ESCAPES: RegExp[] = [
  // OSC: `\x1b]0;a title\x07` — terminated by BEL or ST. Its payload can contain
  // anything, brackets included, so it goes before the CSI rule.
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g,
  // CSI: colours, cursor movement, erases — parameters, intermediates, final byte.
  /\x1b\[[0-9;:?]*[ -/]*[@-~]/g,
  // The other string sequences (DCS, APC, PM), payload and terminator with them.
  /\x1b[P^_][^\x1b]*(?:\x1b\\)?/g,
  // Everything else ESC introduces: optional intermediates, then a final byte —
  // charset designators (`\x1b(B`), keypad modes (`\x1b=`), `\x1bM`, and the rest.
  /\x1b[ -/]*[0-~]/g,
];

// What is left once the sequences are gone: a stray BEL, a backspace. Newline and
// tab are text; a carriage return is handled before this, being neither.
const CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

/**
 * Recorded output as plain lines: escape sequences removed, carriage-return
 * overwrites resolved to what the line ended up saying, and CRLF normalised.
 *
 * Lossy on purpose: it answers what a session said, not what it drew.
 */
export function plainText(output: string): string {
  let text = output;
  for (const escape of ESCAPES) text = text.replace(escape, "");
  return text
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map(resolveOverwrites)
    .join("\n")
    .replace(CONTROLS, "");
}

/**
 * One line's carriage returns applied the way a terminal applies them: each `\r`
 * sends the cursor back to the start, so what follows overwrites from there and
 * whatever it does not reach survives underneath (`abcdef\rxy` ends up `xycdef`).
 */
function resolveOverwrites(line: string): string {
  if (!line.includes("\r")) return line;
  let resolved = "";
  for (const segment of line.split("\r")) {
    resolved = segment + resolved.slice(segment.length);
  }
  return resolved;
}
