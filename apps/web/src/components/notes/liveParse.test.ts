// @vitest-environment jsdom
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsed, parseView } from "./liveParse.test.helper";

const NOTE = "Title\n=====\n\n- one\n- two\n\nSome text.\n\n1. first\n2. second\n\nEnd.";

const stateOf = (doc: string) => EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] });
const parsedTo = (state: EditorState) => syntaxTree(state).length;

describe("a note whose parse runs out of time, as on a busy machine", () => {
  beforeEach(() => {
    // Each look at the clock finds 21 ms gone, so the 20 ms a state is given to parse end after the parser's first step.
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (now += 21));
  });
  afterEach(() => void vi.restoreAllMocks());

  it("leaves the state a tree of the note's start, which `ensureSyntaxTree` does not change", () => {
    const state = stateOf(NOTE);
    expect(parsedTo(state)).toBeLessThan(NOTE.length);
    expect(ensureSyntaxTree(state, NOTE.length, 5000)!.length).toBe(NOTE.length);
    expect(parsedTo(state)).toBeLessThan(NOTE.length);
  });

  it("is parsed to the end in the state `parsed` returns, made new or by an edit", () => {
    const state = parsed(stateOf(NOTE));
    expect(parsedTo(state)).toBe(NOTE.length);

    const edited = state.update({ changes: { from: 0, insert: "- new\n\n" } }).state;
    expect(parsedTo(edited)).toBeLessThan(edited.doc.length);
    expect(parsedTo(parsed(edited))).toBe(edited.doc.length);
  });

  it("is parsed to the end in the editor's own state after `parseView`", () => {
    const view = new EditorView({ state: stateOf(NOTE) });
    expect(parsedTo(view.state)).toBeLessThan(NOTE.length);
    parseView(view);
    expect(parsedTo(view.state)).toBe(NOTE.length);
    view.destroy();
  });

  it("throws when the note can't be parsed in time, rather than hand back part of it", () => {
    expect(() => parsed(stateOf(NOTE), 0)).toThrow("not parsed within 0 ms");
  });
});
