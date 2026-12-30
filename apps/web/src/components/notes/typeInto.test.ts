// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MANY_LINES, typeInto } from "./typeInto";

/** What a browser does with each command, as a stand-in: jsdom has no `execCommand`. `null` is a browser that refuses it. */
type Browser = { insertText?: ((text: string) => string) | null; insertHTML?: ((html: string) => string) | null };

let el: HTMLTextAreaElement;
const plain = (html: string) => new DOMParser().parseFromString(`<textarea>\n${html}</textarea>`, "text/html").querySelector("textarea")!.value;

function browser({ insertText = (text) => text, insertHTML = plain }: Browser = {}) {
  const execCommand = vi.fn((command: string, _ui: boolean, value: string) => {
    const read = command === "insertHTML" ? insertHTML : insertText;
    if (!read) return false;
    el.setRangeText(read(value), el.selectionStart, el.selectionEnd, "end");
    return true;
  });
  Object.assign(document, { execCommand });
  return execCommand;
}

const lines = (breaks: number) => Array.from({ length: breaks + 1 }, (_, i) => `${i},a<b,"x&amp;y",  two  spaces </textarea>`).join("\n");

beforeEach(() => {
  el = document.body.appendChild(document.createElement("textarea"));
  el.value = "Before\n\nAfter";
  el.focus();
});
afterEach(() => {
  el.remove();
  delete (document as { execCommand?: unknown }).execCommand;
});

describe("typeInto", () => {
  it("puts a short text in as typing, in place of the span", () => {
    const execCommand = browser();
    expect(typeInto(el, 0, 6, lines(MANY_LINES))).toBe("typed");
    expect(execCommand.mock.calls.map(([command]) => command)).toEqual(["insertText"]);
    expect(el.value).toBe(`${lines(MANY_LINES)}\n\nAfter`);
  });

  it("puts a text of many lines in at once, with what looks like markup in it left as text", () => {
    const execCommand = browser();
    const text = lines(MANY_LINES + 1);
    expect(typeInto(el, 7, 7, text)).toBe("typed");
    expect(execCommand.mock.calls.map(([command]) => command)).toEqual(["insertHTML"]);
    expect(el.value).toBe(`Before\n${text}\nAfter`);
  });

  it("types a text of many lines where the browser refuses insertHTML", () => {
    browser({ insertHTML: null });
    const text = lines(MANY_LINES + 1);
    expect(typeInto(el, 7, 7, text)).toBe("typed");
    expect(el.value).toBe(`Before\n${text}\nAfter`);
  });

  it("says so when nothing went in, or something else did", () => {
    expect(typeInto(el, 7, 7, "text")).toBe("refused");
    expect(el.value).toBe("Before\n\nAfter");
    browser({ insertHTML: (html) => plain(html).replace(/\n/g, " ") });
    expect(typeInto(el, 7, 7, lines(MANY_LINES + 1))).toBe("altered");
  });
});
