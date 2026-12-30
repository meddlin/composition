import { ensureSyntaxTree, forceParsing } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

/**
 * For tests that read what Live draws from a note's syntax tree. CodeMirror gives a new or changed state 20 ms to parse,
 * and the state keeps the tree it has by then: on a busy machine, one that stops partway through even a short note. The
 * editor catches up in the background; a test reading the state at once does not. `ensureSyntaxTree` alone is no cure: it
 * finishes the parse on the side, and only the next transaction takes the finished tree into a state.
 *
 * (Named like `fakeOllama.test.helper.ts`, so that Vitest does not run it.)
 */

/** `state` with its own syntax tree complete, to the end of the note. */
export function parsed(state: EditorState, timeout = 5000): EditorState {
  if (!ensureSyntaxTree(state, state.doc.length, timeout)) throw new Error(`The note was not parsed within ${timeout} ms`);
  return state.update({}).state;
}

/** The same for an editor: gives `view` a state whose syntax tree is complete, so it draws the whole note. */
export function parseView(view: EditorView, timeout = 5000): void {
  if (!forceParsing(view, view.state.doc.length, timeout)) throw new Error(`The note was not parsed within ${timeout} ms`);
}
