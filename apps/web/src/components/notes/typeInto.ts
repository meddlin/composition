/**
 * An insert with more line breaks than this goes in as `insertHTML` (see `typeInto`). Measured in the desktop app's Split view: `insertText`
 * took 28 ms for 100 line breaks, 101 ms for 400 and 275 ms for 800, and `insertHTML` 9, 11 and 16 ms.
 */
export const MANY_LINES = 100;

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Puts `text` in place of `start` to `end` of a focused textarea as typing would, so that undo takes it back in one step. Says whether the
 * textarea now holds what it should (`typed`), was left as it was (`refused`: no `execCommand`), or holds something else (`altered`).
 *
 * Chromium's `insertText` puts in one line at a time, each slower than the one before and each an input event of its own: a sheet of
 * 5,000 rows froze the window for minutes. `insertHTML` puts the same text in at once, as one event and one undo step. A
 * textarea holds only text, and the text is escaped, so nothing in it is ever markup. A browser that refuses it gets `insertText`.
 */
export function typeInto(el: HTMLTextAreaElement, start: number, end: number, text: string): "typed" | "refused" | "altered" {
  const before = el.value;
  const after = before.slice(0, start) + text + before.slice(end);
  if (before === after) return "typed";
  el.setSelectionRange(start, end);
  if (text.split("\n", MANY_LINES + 2).length > MANY_LINES + 1) document.execCommand?.("insertHTML", false, escapeHtml(text));
  if (el.value === before) document.execCommand?.("insertText", false, text);
  return el.value === after ? "typed" : el.value === before ? "refused" : "altered";
}
