// @vitest-environment jsdom
import { forceParsing, syntaxTree } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveEditor } from "./LiveEditor";
import { REDRAW_DELAY } from "./liveBlocks";
import { liveSettledNote } from "./liveSettled";

// jsdom lays nothing out and has no Range rects (see liveBlocks.view.test.tsx).
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Live, as the app opens it, on a note longer than the 3,000 characters CodeMirror parses at once. */
function open(doc: string) {
  const { container } = render(<LiveEditor value={doc} onChange={() => {}} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  // What these tests are about: the note starts with the end of it not parsed.
  expect(syntaxTree(view.state).length).toBeLessThan(doc.length);
  return view;
}

const LONG = "Some words here.\n\n".repeat(230);
/** `b` is cited only inside a code block, past where the first parse stops. */
const FOOTNOTES = `Text[^a].\n\n<Footnotes />\n\n${LONG}\`\`\`\n[^b]\n\`\`\`\n\n[^a]: Aye.\n[^b]: Bee.\n\nEnd`;
/** The same for a heading: `# not one` is code. */
const TOC = `Text.\n\n<Toc />\n\n# First\n\n${LONG}\`\`\`\n# not one\n\`\`\`\n\n# Last\n\nEnd`;

const texts = (view: EditorView, selector: string) => [...view.dom.querySelectorAll(selector)].map((element) => element.textContent?.trim());

describe("a block drawn from the whole note, opened before the note is parsed to its end", () => {
  it("lists the footnotes again once the background parse finds that one is cited only in code", async () => {
    const view = open(FOOTNOTES);
    await waitFor(() => expect(texts(view, "section[aria-label='Footnotes'] li")).toEqual(["Aye. ↩"]), { timeout: 4000 });
  });

  it("lists the headings of the whole note, and the same ones after the parse", async () => {
    const view = open(TOC);
    const entries = () => texts(view, "nav[aria-label='Table of contents'] a");
    await waitFor(() => expect(entries()).toEqual(["First", "Last"]));
    const list = view.dom.querySelector("nav[aria-label='Table of contents'] a");
    await waitFor(() => expect(syntaxTree(view.state).length).toBe(TOC.length), { timeout: 4000 });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, REDRAW_DELAY + 50)));
    expect(entries()).toEqual(["First", "Last"]);
    // The reading came out the same, so nothing was drawn again.
    expect(view.dom.querySelector("nav[aria-label='Table of contents'] a")).toBe(list);
  });
});

describe("when the note is read again", () => {
  /** An editor on fake time, and how often its note has been read again since. */
  function counted() {
    vi.useFakeTimers();
    const view = open(FOOTNOTES);
    const listener = vi.fn();
    view.plugin(liveSettledNote)!.subscribe(listener);
    return { view, listener };
  }
  const type = (view: EditorView) => act(() => view.dispatch({ changes: { from: 0, insert: "x" } }));
  const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

  it("is once, a pause after the tree has changed under an unchanged text", async () => {
    const { view, listener } = counted();
    act(() => void forceParsing(view, view.state.doc.length, 5000));
    expect(listener).not.toHaveBeenCalled();
    await wait(REDRAW_DELAY);
    expect(listener).toHaveBeenCalledTimes(1);
    await wait(5000);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("is not on every key: once, a pause after the last", async () => {
    const { view, listener } = counted();
    for (let key = 0; key < 20; key++) {
      type(view);
      await wait(REDRAW_DELAY - 50);
    }
    expect(listener).not.toHaveBeenCalled();
    await wait(50);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("is not put off by the parse ending while a pause in typing is waited out", async () => {
    const { view, listener } = counted();
    type(view);
    await wait(REDRAW_DELAY - 50);
    act(() => void forceParsing(view, view.state.doc.length, 5000));
    await wait(50);
    expect(listener).toHaveBeenCalledTimes(1);
    await wait(5000);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
