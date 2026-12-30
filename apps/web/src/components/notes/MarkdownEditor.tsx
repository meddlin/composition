import type { EditorView } from "@codemirror/view";
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type KeyboardEvent, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { parse } from "@/lib/composition/frontmatter";
import { dragRatio, MAX_EDITOR_RATIO, MIN_EDITOR_RATIO } from "@/lib/composition/layout";
import { cn } from "@/lib/utils";
import { caretCoordinates } from "./caretCoordinates";
import { DrawioDialog, type DrawioSource } from "./DrawioDialog";
import { DrawioEditContext, type DrawioEditing } from "./DrawioEdit";
import { fromReactKey, useTextareaSurface, type EditorKeyEvent } from "./editorSurface";
import { panelId, tabId } from "./EditorTabs";
import { findMatches, type FindOptions, type Match } from "./findMatches";
import { FrontmatterCard } from "./FrontmatterCard";
import { ImagePickerMenu } from "./ImagePickerMenu";
import { LiveEditor, type LiveEditorEvents } from "./LiveEditor";
import { useLiveSurface } from "./liveSurface";
import { HeadingRail, RAIL_GUTTER_PX } from "./HeadingRail";
import { useLiveRail, usePreviewRail, useTextareaRail } from "./headingRails";
import { HighlightMenu, type HighlightChoice } from "./HighlightMenu";
import { highlightRange, removeHighlight, type TextRange } from "./highlightText";
import { rememberHighlightColor } from "./lastHighlightColor";
import { NoteMarkdown } from "./NoteMarkdown";
import { PreviewHighlightMenu } from "./PreviewHighlightMenu";
import { SheetDialog, type SheetEditSource } from "./SheetDialog";
import { SheetImportDialog, type ImportedSheet, type Replacing } from "./SheetImportDialog";
import { SheetEditContext, type SheetEditing } from "./SheetEdit";
import { BOLD_SHORTCUT, emphasisFor, ITALIC_SHORTCUT, toggleEmphasis } from "./emphasis";
import { indentCommandFor, indentLines, INDENT_SHORTCUT, OUTDENT_SHORTCUT, type IndentEdit } from "./indentLines";
import { changedSpan, reflowAtCaret, type ReflowEdit } from "./reflowText";
import { useWriting } from "./WritingProvider";
import { wrapsBeforeColumn } from "./wrapsBeforeColumn";
import { ResizeHandle } from "./ResizeHandle";
import { MarkdownHighlight, MAX_HIGHLIGHT_CHARS, useHighlightSync } from "./MarkdownHighlight";
import { MdxCompletionMenu } from "./MdxCompletionMenu";
import { insideFence } from "./mdx/completions";
import { DRAWIO_SHORTCUT, diagramRange, insertDiagram, isDrawioShortcut, replaceDiagramSrc } from "./mdx/drawioSrc";
import { IMAGE_TO_MDX_SHORTCUT, imagesToMdx, isImageToMdxShortcut } from "./mdx/imageToMdx";
import { rangeFromClipboard, type SheetSource } from "./mdx/sheetDraft";
import { importedHash } from "./mdx/sheetImport";
import { SHEET_SHORTCUT, findOpenedSheet, insertSheet, isSheetShortcut, sheetAt, sheetAttributes, sheetRange, sheetSource, tableAt, writeSheet, type SheetSpan } from "./mdx/sheetSrc";
import { NoteLinkMenu } from "./NoteLinkMenu";
import { NoteLinksProvider, type NoteLinks, type PdfLinks } from "./NoteLink";
import { placeMarkdown, type Insertion } from "./noteInsertions";
import type { PaneView } from "./panes";
import { typeInto } from "./typeInto";
import { useCodeHighlighting } from "./useCodeHighlighting";
import type { Note } from "./types";
import { useEditorFeatures } from "./useEditorFeatures";
import { useImageUpload } from "./useImageUpload";
import { IMAGE_PICKER_SHORTCUT } from "./useImagePicker";
import { usePreviewFind } from "./usePreviewFind";
import { useSplitScrollSync } from "./useSplitScrollSync";
import { NOTE_LINK_SHORTCUT } from "./useNoteLinkPicker";

/** A search within this note: what to look for, which match is being looked at, and where to report how many there are. */
export type FindState = {
  query: string;
  options: FindOptions;
  current: number;
  onCount: (count: number) => void;
};

/** What the pane around the editor can ask of it. */
export type MarkdownEditorControls = {
  /** Opens the draw.io editor to draw a diagram, which goes into the note at the caret. */
  insertDiagram: () => void;
  /** Opens the sheet editor: on the sheet or Markdown table the caret is in, else on a new sheet, which goes in at the caret. */
  editSheet: () => void;
  /** Opens **Import from Excel**: a range of a workbook, which goes into the note at the caret as a sheet. */
  importExcel: () => void;
  /** Puts Markdown into the note at the caret (at the end if the user has not been in the editor yet), as a block or inline. */
  insertMarkdown: (markdown: string, how: Insertion) => void;
};

const NO_MATCHES: Match[] = [];

/** The workbook reader (SheetJS, 300 KB or so) is loaded when something is imported, not with the editor. */
const loadWorkbook = (bytes: Uint8Array) => import("./mdx/sheetWorkbook").then((module) => module.readWorkbook(bytes));

/** What a sheet saved from the editor replaces: nothing (a new one goes in at `start`), a Markdown table, the sheet that was opened, or text that was pasted. */
type SheetTarget =
  | { kind: "new"; start: number; end: number }
  | { kind: "promote"; start: number; text: string }
  | { kind: "edit"; start: number; text: string }
  | { kind: "range"; start: number; text: string };

/** What a saved sheet says on its tag about its totals row: `totals="true"`, or nothing (an empty value takes the attribute off a tag that had it). */
const totalsAttribute = (source: SheetSource): Record<string, string> => ({ totals: source.totals ? "true" : "" });

/** A paste that looks like a range copied from a spreadsheet: where it went and what it was, until the note changes. */
type PasteOffer = { value: string; start: number; text: string; rows: string[][] };

type Props = {
  /** The note being edited; pasted images are filed under its name. */
  noteId: number;
  value: string;
  onChange: (value: string) => void;
  /** The editor's share (0-1) of the editor+preview area. */
  ratio: number;
  onRatioChange: (ratio: number) => void;
  onRatioCommit: () => void;
  /** Which of the editor, preview and live editor to show; the first two side by side, unless told otherwise. */
  view?: PaneView;
  /** Prefix for the panels' ids, so tabs elsewhere (EditorTabs) can point at them. */
  idBase?: string;
  /** Every note, for the picker that links to one and for telling a link to a deleted note from a good one. */
  notes?: readonly Note[];
  /** Opens a note a link points at; `beside` asks for it next to this one rather than in its place. */
  onOpenNote?: (noteId: number, beside: boolean) => void;
  /** What a `pdf:` link needs; without it (the web app has no PDFs) every such link is shown as dead. */
  pdfLinks?: PdfLinks;
  /** Highlights this phrase in whichever of the editor and preview are showing. */
  find?: FindState;
  /** Set to a ref to get the editor's controls (see `MarkdownEditorControls`). */
  controls?: Ref<MarkdownEditorControls>;
  /** The text can be read and copied but not changed (a note that was deleted while it is on screen). */
  readOnly?: boolean;
};

const NO_NOTES: readonly Note[] = [];

/** What the editor announces as its shortcuts: the note-link and image pickers, Image → MDX, the diagram and sheet editors, indenting lines and bold and italic. */
const KEY_SHORTCUTS = `${NOTE_LINK_SHORTCUT} ${IMAGE_PICKER_SHORTCUT} ${IMAGE_TO_MDX_SHORTCUT} ${DRAWIO_SHORTCUT} ${SHEET_SHORTCUT} ${INDENT_SHORTCUT} ${OUTDENT_SHORTCUT} ${BOLD_SHORTCUT} ${ITALIC_SHORTCUT}`;

export function MarkdownEditor({
  noteId,
  value,
  onChange,
  ratio,
  onRatioChange,
  onRatioCommit,
  view = "split",
  idBase,
  notes = NO_NOTES,
  onOpenNote,
  pdfLinks,
  find,
  controls,
  readOnly = false,
}: Props) {
  const writing = useWriting();
  const ownIdBase = useId();
  const ids = idBase ?? ownIdBase;
  const showEditor = view === "markdown" || view === "split";
  const showPreview = view === "preview" || view === "split";
  const showLive = view === "live";
  // Live is mounted the first time it shows for a note, then kept, hidden, while another tab shows, so that its undo
  // history survives a look at Preview. It is a second copy of the editor, so a note never shown in Live has none.
  const [liveKeptFor, setLiveKeptFor] = useState<number | null>(showLive ? noteId : null);
  if (showLive && liveKeptFor !== noteId) setLiveKeptFor(noteId);
  const liveMounted = liveKeptFor === noteId;
  // The raw text (frontmatter included) stays in the editor; the preview shows
  // the frontmatter as a metadata card rather than as Markdown content.
  const [fm, body] = useMemo(() => parse(value), [value]);
  const rehypePlugins = useCodeHighlighting(body);

  const grid = useRef<HTMLDivElement>(null);
  const dragStart = useRef({ ratio, width: 0 });

  const textarea = useRef<HTMLTextAreaElement>(null);
  // Uploads finish after the render that started them, so they edit the latest text, not a captured copy.
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  const pendingCaret = useRef<number | null>(null);
  const pendingSelection = useRef<TextRange | null>(null);
  // Why a highlight or an image conversion didn't happen, and the text it was refused for: editing the note clears it.
  const [editNotice, setEditNotice] = useState<{ reason: string; value: string } | null>(null);

  // A controlled textarea jumps its caret to the end when the text changes underneath it.
  useLayoutEffect(() => {
    if (pendingSelection.current) {
      textarea.current?.setSelectionRange(pendingSelection.current.start, pendingSelection.current.end);
      pendingSelection.current = null;
    }
    if (pendingCaret.current === null) return;
    textarea.current?.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  }, [value]);

  function replaceText(start: number, end: number, text: string) {
    const next = latest.current.slice(0, start) + text + latest.current.slice(end);
    latest.current = next;
    onChange(next);
  }

  // The writing menus (completion, the pickers, the highlight menu) and pasted images ask whichever editor is showing
  // through a surface, rather than the textarea or the live editor themselves, so that both share them.
  const liveView = useRef<EditorView | null>(null);
  const liveBox = useRef<HTMLDivElement>(null);
  const textareaSurface = useTextareaSurface(textarea, (start, end, text, caret) => {
    if (caret !== null) pendingCaret.current = start + caret;
    replaceText(start, end, text);
  });
  const liveSurface = useLiveSurface(liveView, liveBox);
  const surface = showLive ? liveSurface : textareaSurface;

  const imageUpload = useImageUpload({
    noteId,
    surface,
    readText: showLive ? () => liveSurface.text() : () => latest.current,
  });

  // The draw.io editor: opened for a new diagram (where in the note it goes) or on one already stored.
  const [diagram, setDiagram] = useState<{ source: DrawioSource; at: { start: number; end: number } } | null>(null);

  function startDiagram() {
    const text = latest.current;
    const bodyStart = text.length - parse(text)[1].length;
    const end = text.length;
    const { start, end: stop } = surface.selection();
    setDiagram({ source: { kind: "new" }, at: diagramRange(text, Math.min(start, end), Math.min(stop, end), bodyStart) });
  }
  // The caret is only the user's once they have been in the editor: before that the text is added at the end.
  const caretTouched = useRef(false);
  useEffect(() => {
    const host = grid.current;
    const touch = () => void (caretTouched.current = true);
    host?.addEventListener("focusin", touch);
    return () => host?.removeEventListener("focusin", touch);
  }, []);

  function insertMarkdown(markdown: string, how: Insertion) {
    const text = latest.current;
    const bodyStart = text.length - parse(text)[1].length;
    const placed = placeMarkdown(text, caretTouched.current ? surface.selection() : { start: text.length, end: text.length }, bodyStart, markdown, how);
    pendingCaret.current = placed.start + placed.caret;
    replaceText(placed.start, placed.end, placed.text);
  }
  useImperativeHandle(controls, () => ({ insertDiagram: startDiagram, editSheet: startSheet, importExcel: startImport, insertMarkdown }));

  const drawioEditing = useMemo<DrawioEditing>(
    () => ({ edit: (name) => setDiagram({ source: { kind: "edit", name }, at: { start: 0, end: 0 } }) }),
    [],
  );

  /** The diagram was saved as stored image `name`: a new one goes in at the caret, an edited one replaces the old in every tag that showed it. */
  function diagramSaved(name: string) {
    const saved = diagram;
    setDiagram(null);
    if (!saved) return;
    const text = latest.current;
    if (saved.source.kind === "new") {
      const start = Math.min(saved.at.start, text.length);
      const edit = insertDiagram(text, start, Math.min(Math.max(saved.at.end, start), text.length), name);
      pendingCaret.current = edit.start + edit.caret;
      replaceText(edit.start, edit.end, edit.text);
      return;
    }
    const next = replaceDiagramSrc(text, saved.source.name, name);
    if (next === text) return;
    latest.current = next;
    onChange(next);
  }

  // The sheet editor: opened on a sheet, on a Markdown table to promote, or on a new sheet; `target` is what its result replaces.
  const [sheet, setSheet] = useState<{ source: SheetEditSource; target: SheetTarget } | null>(null);
  const [pasteOffer, setPasteOffer] = useState<PasteOffer | null>(null);
  // Import from Excel, with where in the note the sheet will go (the caret when it was opened).
  const [importAt, setImportAt] = useState<{ start: number; end: number } | null>(null);

  function startImport() {
    const text = surface.text();
    const bodyStart = text.length - parse(text)[1].length;
    setImportAt(sheetRange(text, Math.min(surface.selection().start, text.length), bodyStart));
  }

  /** A range was imported: its sheet goes in where the caret was, with where it came from on its tag. */
  function sheetImported(imported: ImportedSheet) {
    const place = importAt;
    setImportAt(null);
    if (!place) return;
    // After the dialog has gone, as for a saved sheet (see sheetSaved).
    setTimeout(() => {
      const text = surface.text();
      const start = Math.min(place.start, text.length);
      const attributes = { source: imported.file, sheet: imported.sheet, range: imported.range, imported: imported.imported };
      const edit = insertSheet(text, start, start, imported.source, attributes);
      applyAsTyping({ start: edit.start, end: edit.end, text: edit.text, caret: edit.caret });
    }, 0);
  }

  /**
   * A paste. Pictures are taken over (see useImageUpload); a range copied from a spreadsheet stays the text it is, as it always
   * was, and is offered as a sheet: the offer stays until the note is changed again.
   */
  function pasted(event: { clipboardData: DataTransfer | null; defaultPrevented: boolean; preventDefault(): void }) {
    imageUpload.paste(event);
    if (event.defaultPrevented || !event.clipboardData) return;
    // The editors take a line break as one character, however the clipboard wrote it.
    const text = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    const rows = rangeFromClipboard(text, event.clipboardData.getData("text/html"));
    if (!rows) return;
    const before = surface.text();
    const start = Math.min(surface.selection().start, before.length);
    if (insideFence(before, before.lastIndexOf("\n", start - 1) + 1)) return;
    // The browser puts the text in after this handler, so look for it there a moment later.
    setTimeout(() => {
      const now = surface.text();
      if (now.slice(start, start + text.length) === text) setPasteOffer({ value: now, start, text, rows });
    }, 0);
  }

  function makeSheetOfPaste() {
    const offer = pasteOffer;
    setPasteOffer(null);
    if (offer) setSheet({ source: { kind: "promote", rows: offer.rows }, target: { kind: "range", start: offer.start, text: offer.text } });
  }

  const pasteBanner = pasteOffer && pasteOffer.value === value && (
    <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-4 py-2 text-xs">
      <span className="min-w-[12rem] flex-1">
        That looks like a range copied from a spreadsheet ({pasteOffer.rows.length} {pasteOffer.rows.length === 1 ? "row" : "rows"} by {pasteOffer.rows[0].length}{" "}
        {pasteOffer.rows[0].length === 1 ? "column" : "columns"}).
      </span>
      <Button variant="outline" size="xs" onClick={makeSheetOfPaste}>
        Make it a sheet
      </Button>
      <Button variant="ghost" size="xs" onClick={() => setPasteOffer(null)}>
        Keep as text
      </Button>
    </div>
  );

  function openSheet(span: SheetSpan, text: string) {
    setSheet({ source: { kind: "edit", ...sheetSource(span) }, target: { kind: "edit", start: span.start, text: text.slice(span.start, span.end) } });
  }

  /** The sheet editor on what the caret is in: a sheet (to change it), a Markdown table (to promote it), else a new sheet at the caret. */
  function startSheet() {
    const text = surface.text();
    const bodyStart = text.length - parse(text)[1].length;
    const at = Math.min(surface.selection().start, text.length);
    // The frontmatter is metadata, never a sheet or a table, and what is selected there is not a choice of place.
    const span = at >= bodyStart ? sheetAt(text, at) : null;
    if (span) return openSheet(span, text);
    const table = at >= bodyStart ? tableAt(text, at) : null;
    if (table) return setSheet({ source: { kind: "promote", rows: table.rows }, target: { kind: "promote", start: table.start, text: text.slice(table.start, table.end) } });
    const place = sheetRange(text, at, bodyStart);
    setSheet({ source: { kind: "new" }, target: { kind: "new", ...place } });
  }

  // Re-import from Excel into a sheet that is in the note: which one, and what it came from.
  const [reimport, setReimport] = useState<{ target: { start: number; text: string }; replacing: Replacing } | null>(null);

  /** Opens **Re-import** on the sheet at `offset` into the body: it says where the sheet came from, and whether it has been changed since (its fingerprint no longer matches, or it has none). */
  async function startReimport(offset: number) {
    const text = latest.current;
    const span = sheetAt(text, text.length - parse(text)[1].length + offset);
    if (!span) return;
    const attributes = sheetAttributes(text.slice(span.start, span.openEnd));
    const changed = !attributes.imported || (await importedHash(sheetSource(span))) !== attributes.imported;
    setReimport({
      target: { start: span.start, text: text.slice(span.start, span.end) },
      replacing: { file: attributes.source, sheet: attributes.sheet, range: attributes.range, changed },
    });
  }

  /** A re-import was made: the sheet's blocks are replaced, and its tag says where they came from now, and fingerprints what was written. */
  function sheetReimported(imported: ImportedSheet) {
    const target = reimport?.target;
    setReimport(null);
    if (!target) return;
    // After the dialog has gone, as for a saved sheet (see sheetSaved).
    setTimeout(() => {
      const text = surface.text();
      const span = findOpenedSheet(text, target);
      if (!span) return changedUnderneath(text);
      const next = writeSheet(text, span, imported.source, { source: imported.file, sheet: imported.sheet, range: imported.range, imported: imported.imported });
      const end = span.end + (next.length - text.length);
      applyAsTyping({ start: span.start, end: span.end, text: next.slice(span.start, end), caret: end - span.start });
    }, 0);
  }

  const sheetEditing = useMemo<SheetEditing>(
    () => ({
      edit: (offset) => {
        const text = latest.current;
        const span = sheetAt(text, text.length - parse(text)[1].length + offset);
        if (span) openSheet(span, text);
      },
      reimport: (offset) => void startReimport(offset),
    }),
    [],
  );

  /**
   * Puts `edit` in the note as typing would (so undo takes it back in one step), with the caret `edit.caret` after
   * its start. Where typing isn't possible (a hidden textarea) the text is replaced and undo starts over, as it
   * does for a pasted image.
   */
  function applyAsTyping(edit: { start: number; end: number; text: string; caret: number }) {
    if (showLive) {
      // The live editor keeps its own undo history, in which this is one step.
      surface.replace(edit.start, edit.end, edit.text, edit.caret);
      return;
    }
    const el = textarea.current;
    if (!el) return;
    const after = el.value.slice(0, edit.start) + edit.text + el.value.slice(edit.end);
    const caret = edit.start + edit.caret;
    el.focus();
    const typed = document.activeElement === el ? typeInto(el, edit.start, edit.end, edit.text) : "refused";
    if (typed === "typed") {
      el.setSelectionRange(caret, caret);
      return;
    }
    pendingCaret.current = caret;
    if (typed === "altered") {
      // What went in has been reported as the note already, so the whole text is put right, not the span.
      latest.current = after;
      onChange(after);
      return;
    }
    replaceText(edit.start, edit.end, edit.text);
  }

  /** The sheet was saved: a new one goes in at the caret, a promoted table is replaced by its sheet, and a changed one has its blocks rewritten. */
  function sheetSaved(source: SheetSource) {
    const saved = sheet;
    setSheet(null);
    if (!saved) return;
    // After the dialog has gone: while it is open it holds the focus, and typing into the editor then isn't possible.
    setTimeout(() => {
      const text = surface.text();
      const { target } = saved;
      if (target.kind === "new") {
        const start = Math.min(target.start, text.length);
        const edit = insertSheet(text, start, Math.min(Math.max(target.end, start), text.length), source, totalsAttribute(source));
        return applyAsTyping({ start: edit.start, end: edit.end, text: edit.text, caret: edit.caret });
      }
      if (target.kind === "range") {
        if (text.slice(target.start, target.start + target.text.length) !== target.text) return changedUnderneath(text);
        const edit = insertSheet(text, target.start, target.start + target.text.length, source, totalsAttribute(source));
        return applyAsTyping({ start: edit.start, end: edit.end, text: edit.text, caret: edit.caret });
      }
      if (target.kind === "promote") {
        const table = tableAt(text, target.start);
        if (!table || text.slice(table.start, table.end) !== target.text) return changedUnderneath(text);
        const edit = insertSheet(text, table.start, table.end, source, totalsAttribute(source));
        return applyAsTyping({ start: edit.start, end: edit.end, text: edit.text, caret: edit.caret });
      }
      const span = findOpenedSheet(text, { start: target.start, text: target.text });
      if (!span) return changedUnderneath(text);
      const next = writeSheet(text, span, source, totalsAttribute(source));
      const end = span.end + (next.length - text.length);
      applyAsTyping({ start: span.start, end: span.end, text: next.slice(span.start, end), caret: end - span.start });
    }, 0);
  }

  function changedUnderneath(text: string) {
    setEditNotice({ reason: "The note changed while the sheet was open, so the sheet was not saved.", value: text });
  }

  /**
   * Highlights (or un-highlights) `range`. The change goes in as typing would, so the browser's undo
   * history keeps it as one step; where that isn't possible (no `execCommand`, a hidden textarea)
   * the text is replaced and undo starts over, as it does for a pasted image.
   */
  function applyHighlight(choice: HighlightChoice, range: TextRange) {
    const el = textarea.current;
    if (!showLive && !el) return;
    const before = showLive ? liveSurface.text() : el!.value;
    const result = choice === "remove" ? removeHighlight(before, range) : highlightRange(before, range, choice);
    if (!result.ok) {
      setEditNotice({ reason: result.reason, value: before });
      return;
    }
    if (choice !== "remove") rememberHighlightColor(choice);
    setEditNotice(null);

    // Only the stretch that differs is replaced, so the scroll position and the rest of the undo stack are left alone.
    const after = result.text;
    let from = 0;
    while (from < before.length && from < after.length && before[from] === after[from]) from++;
    let tail = 0;
    while (tail < before.length - from && tail < after.length - from && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
    const replacement = after.slice(from, after.length - tail);

    if (showLive) {
      // The live editor keeps its own undo history, in which this is one step.
      if (before !== after) liveSurface.replace(from, before.length - tail, replacement, null);
      liveSurface.setSelection(result.selection.start, result.selection.end);
      liveView.current?.focus();
      return;
    }
    if (!el) return;

    if (before !== after) {
      el.focus();
      // A hidden editor (the preview alone is showing) can't take focus, and execCommand would then
      // type into whatever else has it.
      if (document.activeElement === el) {
        el.setSelectionRange(from, before.length - tail);
        document.execCommand?.("insertText", false, replacement);
      }
      if (el.value !== after) {
        pendingSelection.current = result.selection;
        replaceText(from, before.length - tail, replacement);
        return;
      }
    }
    el.setSelectionRange(result.selection.start, result.selection.end);
  }
  const features = useEditorFeatures({ surface, value, notes, noteId, applyHighlight });
  const { completion, imagePicker, noteLinkPicker, highlightMenu } = features;

  /**
   * Turns the Markdown image at the caret (or every one the selection touches) into an `<Image />`
   * tag, which can say how wide to be. Goes in as typing would, so undo takes it back in one step,
   * and leaves the caret ready for another prop.
   */
  function convertImagesToMdx() {
    const before = surface.text();
    const { start, end } = surface.selection();
    const edit = imagesToMdx(before, start, end);
    if (!edit) {
      setEditNotice({ reason: "Put the caret in a Markdown image, ![alt](src), or select some, to turn them into <Image /> tags.", value: before });
      return;
    }
    setEditNotice(null);

    applyAsTyping(edit);
  }

  const noteLinks = useMemo<NoteLinks>(
    () => ({ exists: (id) => notes.some((n) => n.id === id), open: onOpenNote ?? (() => {}), pdf: pdfLinks }),
    [notes, onOpenNote, pdfLinks],
  );

  // What Preview's providers hand its drawing, for the blocks Live draws whole (tables).
  const liveBlocks = useMemo(
    () => ({ noteLinks, drawio: drawioEditing, sheet: readOnly ? null : sheetEditing }),
    [noteLinks, drawioEditing, sheetEditing, readOnly],
  );

  const highlight = value.length <= MAX_HIGHLIGHT_CHARS;
  const highlightLayer = useHighlightSync(textarea, highlight, value);

  const previewBox = useRef<HTMLDivElement>(null);
  const railOn = writing.headingRailEnabled;
  const railSide = writing.headingRailSide;
  const editorRail = useTextareaRail(textarea, value, railOn && showEditor);
  const liveRail = useLiveRail(liveView, value, railOn && showLive);
  const previewRail = usePreviewRail(previewBox, railOn && showPreview);
  // Split's two halves stay at the same place in the note: scrolling either scrolls the other.
  useSplitScrollSync(view === "split", textarea, previewBox, value, body);
  const findQuery = find?.query ?? "";
  const findCurrent = find?.current ?? 0;
  const matchCase = find?.options.matchCase ?? false;
  const wholeWord = find?.options.wholeWord ?? false;
  const onFindCount = find?.onCount;
  const findOptions = useMemo(() => ({ matchCase, wholeWord }), [matchCase, wholeWord]);
  // The editor is searched as source text, frontmatter and Markdown syntax included; the preview as it renders.
  const editorMatches = useMemo(
    () => (showEditor ? findMatches(value, findQuery, findOptions) : NO_MATCHES),
    [showEditor, value, findQuery, findOptions],
  );
  const previewMatchCount = usePreviewFind(previewBox, showPreview && findQuery !== "", findQuery, findOptions, findCurrent);
  const [liveMatchCount, setLiveMatchCount] = useState(0);
  // Both showing is the usual case, and they agree except where Markdown syntax gets in the way; the editor leads.
  // The live editor searches the source text, as the plain editor does.
  const findCount = showLive ? liveMatchCount : showEditor ? editorMatches.length : previewMatchCount;
  useEffect(() => onFindCount?.(findCount), [onFindCount, findCount]);

  const currentMatch = editorMatches.length === 0 ? -1 : Math.min(findCurrent, editorMatches.length - 1);
  const scrolledTo = useRef("");
  useEffect(() => {
    const el = textarea.current;
    if (currentMatch === -1 || !el) {
      scrolledTo.current = "";
      return;
    }
    // Only a different match or query moves the view; the same match shifting under typing must not.
    const key = `${findQuery}\u0000${matchCase}\u0000${wholeWord}\u0000${currentMatch}`;
    if (scrolledTo.current === key) return;
    scrolledTo.current = key;
    const { top, height } = caretCoordinates(el, editorMatches[currentMatch].start);
    if (top < el.scrollTop || top + height > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top - el.clientHeight / 3);
    }
  }, [editorMatches, currentMatch, findQuery, matchCase, wholeWord]);

  /**
   * Reflow: a line that typing has pushed past the column is broken there. The break goes in as
   * typing would, so undo takes it back as a step of its own; where that isn't possible the text is
   * replaced and undo starts over, as it does for a pasted image.
   */
  function reflowTyping(event: ChangeEvent<HTMLTextAreaElement>) {
    if (!writing.reflowEnabled) return;
    // Only typing reflows: pasting, dropping, deleting and undoing leave the text as it is.
    if ((event.nativeEvent as InputEvent).inputType !== "insertText") return;
    const el = event.target;
    const edit = reflowAtCaret(el.value, el.selectionStart, {
      column: writing.reflowColumn,
      keepTables: writing.reflowKeepsTables,
    });
    // A pane narrower than the column has already wrapped the line on screen; a break at the column would land mid-row.
    if (edit && !wrapsBeforeColumn(el, el.selectionStart, writing.reflowColumn)) applyReflow(el, edit);
  }

  function applyReflow(el: HTMLTextAreaElement, edit: ReflowEdit) {
    const { start, end, insert } = changedSpan(el.value, edit.text);
    if (document.activeElement === el) {
      el.setSelectionRange(start, end);
      document.execCommand?.("insertText", false, insert);
    }
    if (el.value === edit.text) {
      el.setSelectionRange(edit.caret, edit.caret);
      return;
    }
    pendingCaret.current = edit.caret;
    latest.current = edit.text;
    onChange(edit.text);
  }

  /** The shortcuts and menus that work in either editor; they come ahead of the editor's own keys. */
  function handleKey(event: EditorKeyEvent) {
    if (isDrawioShortcut(event) && !event.isComposing) {
      event.preventDefault(); // Keep the browser from claiming it too (it bookmarks all tabs).
      startDiagram();
      return;
    }
    if (isSheetShortcut(event) && !event.isComposing && !readOnly) {
      event.preventDefault(); // Keep the browser from claiming it too (it finds the previous match).
      startSheet();
      return;
    }
    if (isImageToMdxShortcut(event) && !event.isComposing) {
      event.preventDefault(); // Keep the browser from claiming it too.
      convertImagesToMdx();
      return;
    }
    features.onKeyDown(event);
    if (event.defaultPrevented || event.isComposing || readOnly) return;
    // Cmd/Ctrl+B and Cmd/Ctrl+I over a selection: the browsers' own uses of them (bookmarks, page info) are not wanted here.
    const emphasis = emphasisFor(event);
    if (emphasis) {
      const { start, end } = surface.selection();
      const edit = toggleEmphasis(surface.text(), start, end, emphasis);
      // With nothing selected there is nothing to mark, and the key is left for the browser.
      if (!edit) return;
      event.preventDefault();
      applyEdit(edit, "input.emphasis");
      return;
    }
    // Tab over several lines, Shift+Tab over several, and Ctrl+] / Ctrl+[ anywhere: the lines move, not the selection's text.
    const { start, end } = surface.selection();
    const text = surface.text();
    const command = indentCommandFor(event, text, { start, end });
    if (!command) return;
    event.preventDefault();
    const edit = indentLines(text, start, end, command);
    if (edit) applyEdit(edit, "input.indent");
  }

  /** Swaps the span for its edited copy (indented lines, a bold selection) and reselects as the edit says. */
  function applyEdit(edit: IndentEdit, userEvent: string) {
    const view = showLive ? liveView.current : null;
    if (view) {
      view.dispatch({
        changes: { from: edit.start, to: edit.end, insert: edit.text },
        selection: { anchor: edit.selection.start, head: edit.selection.end },
        scrollIntoView: true,
        userEvent,
      });
      return;
    }
    const el = textarea.current;
    if (!el) return;
    const { start, end, insert } = changedSpan(el.value.slice(edit.start, edit.end), edit.text);
    // execCommand keeps the browser's undo history; it is missing or refused in some environments.
    el.setSelectionRange(edit.start + start, edit.start + end);
    if (document.execCommand?.("insertText", false, insert)) {
      el.setSelectionRange(edit.selection.start, edit.selection.end);
      return;
    }
    pendingSelection.current = edit.selection;
    replaceText(edit.start, edit.end, edit.text);
  }

  /** A textarea moves focus on Tab; in a writing surface it should type a tab (for nested list items, say). */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    handleKey(fromReactKey(event));
    if (event.defaultPrevented || event.key !== "Tab" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const el = event.currentTarget;
    // execCommand keeps the browser's undo history; it is missing or refused in some environments.
    if (document.execCommand?.("insertText", false, "\t")) return;
    pendingCaret.current = el.selectionStart + 1;
    replaceText(el.selectionStart, el.selectionEnd, "\t");
  }

  /** What the live editor tells the same features the textarea's own events do. */
  const liveEvents: LiveEditorEvents = {
    onKeyDown: handleKey,
    onPaste: (event) => {
      if (!readOnly) pasted(event);
    },
    onChange: features.onChange,
    onSelect: features.onSelect,
    onScroll: features.onScroll,
    onFocus: features.onFocus,
    onBlur: features.onBlur,
  };

  const menus = (
    <>
      {imagePicker.open && <ImagePickerMenu {...imagePicker.menu} />}
      {completion.open && <MdxCompletionMenu {...completion.menu} />}
      {noteLinkPicker.open && <NoteLinkMenu {...noteLinkPicker.menu} />}
      {highlightMenu.open && <HighlightMenu {...highlightMenu.menu} />}
    </>
  );

  return (
    // Column sizes go through CSS variables. The editor stays mounted while the preview is
    // shown alone, so its caret, undo history and any image still uploading are not lost.
    <div
      ref={grid}
      style={{ "--editor-col": `${ratio}fr`, "--preview-col": `${1 - ratio}fr`, "--note-pad-left": railOn && railSide === "left" ? `${RAIL_GUTTER_PX}px` : "1rem", "--note-pad-right": railOn && railSide === "right" ? `${RAIL_GUTTER_PX}px` : "1rem" } as CSSProperties}
      className={cn(
        "grid min-h-0 min-w-0 flex-1 grid-rows-1",
        view === "split" ? "grid-cols-[minmax(0,var(--editor-col))_auto_minmax(0,var(--preview-col))]" : "grid-cols-1",
      )}
    >
      <section
        role="tabpanel"
        id={panelId(ids, "markdown")}
        aria-labelledby={tabId(ids, "markdown")}
        hidden={!showEditor}
        className="flex min-h-0 flex-col"
      >
        {imageUpload.error && (
          <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
            {imageUpload.error}
          </p>
        )}
        {showEditor && editNotice?.value === value && (
          <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
            {editNotice.reason}
          </p>
        )}
        {showEditor && pasteBanner}
        {/* The pane is the field: no border, fill the pane (not the text), and no focus ring clipped by it. */}
        <div className="note-pane relative flex min-h-0 flex-1 flex-col">
          {highlight && (
            <MarkdownHighlight text={value} layer={highlightLayer.layer} matches={editorMatches} current={currentMatch} />
          )}
          <Textarea
            ref={textarea}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              reflowTyping(e);
              features.onChange();
            }}
            readOnly={readOnly}
            onPaste={readOnly ? undefined : pasted}
            // The text is drawn by the highlight layer, but the browser's squiggles still land on the textarea's own text.
            spellCheck
            aria-label="Markdown editor"
            placeholder="Start writing in Markdown…"
            {...features.aria}
            aria-keyshortcuts={KEY_SHORTCUTS}
            onKeyDown={onKeyDown}
            onSelect={features.onSelect}
            onFocus={features.onFocus}
            onBlur={features.onBlur}
            onScroll={() => {
              features.onScroll();
              highlightLayer.sync();
            }}
            className={cn(
              "min-h-0 flex-1 resize-none rounded-none border-0 p-4 pl-(--note-pad-left) pr-(--note-pad-right) editor-text note-surface text-sm leading-6 field-sizing-fixed focus-visible:ring-0 md:text-sm dark:bg-transparent",
              // The colours come from the layer underneath; the textarea only draws the caret and selection over it.
              highlight && "relative text-transparent caret-foreground selection:bg-brand/30 selection:text-transparent",
            )}
          />
          {writing.rulerEnabled && (
            // Clipped to the editor, so a ruler past its right edge doesn't widen the page.
            <div aria-hidden data-testid="editor-ruler" className="pointer-events-none absolute inset-0 overflow-hidden">
              {/* Measured in the editor's own characters (`ch`), after its left padding; the font and size match the textarea's. */}
              <div
                className="editor-text absolute inset-y-0 w-px bg-foreground/20 text-sm"
                style={{ left: `calc(var(--note-pad-left) + ${writing.rulerColumn}ch)` }}
              />
            </div>
          )}
          {showEditor && <HeadingRail {...editorRail} side={railSide} />}
          {!showLive && menus}
        </div>
      </section>
      {view === "split" && (
        <ResizeHandle
          label="Resize editor and preview"
          valueNow={Math.round(ratio * 100)}
          valueMin={MIN_EDITOR_RATIO * 100}
          valueMax={MAX_EDITOR_RATIO * 100}
          onResizeStart={() => {
            dragStart.current = { ratio, width: grid.current?.getBoundingClientRect().width ?? 0 };
          }}
          onResize={(dx) => onRatioChange(dragRatio(dragStart.current.ratio, dx, dragStart.current.width))}
          onResizeEnd={onRatioCommit}
        />
      )}
      <section
        role="tabpanel"
        id={panelId(ids, "preview")}
        aria-labelledby={tabId(ids, "preview")}
        hidden={!showPreview}
        className="relative flex min-h-0 flex-col"
      >
        {/* Not rendered while hidden: re-rendering Markdown on every keystroke would be wasted work. */}
        {showPreview && !showEditor && editNotice?.value === value && (
          <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
            {editNotice.reason}
          </p>
        )}
        {showPreview && (
          <PreviewHighlightMenu
            boxRef={previewBox}
            className="prose preview-text note-pane note-surface max-w-none flex-1 overflow-y-auto p-4 pl-(--note-pad-left) pr-(--note-pad-right)"
            text={value}
            body={body}
            onApply={applyHighlight}
          >
            {fm && <FrontmatterCard fm={fm} />}
            <NoteLinksProvider value={noteLinks}>
              <DrawioEditContext.Provider value={drawioEditing}>
                {/* A note that can't be changed has no Edit button on its sheets. */}
                <SheetEditContext.Provider value={readOnly ? null : sheetEditing}>
                  <NoteMarkdown body={body} rehypePlugins={rehypePlugins} />
                </SheetEditContext.Provider>
              </DrawioEditContext.Provider>
            </NoteLinksProvider>
          </PreviewHighlightMenu>
        )}
        {showPreview && <HeadingRail {...previewRail} side={railSide} />}
      </section>
      <section
        role="tabpanel"
        id={panelId(ids, "live")}
        aria-labelledby={tabId(ids, "live")}
        hidden={!showLive}
        className="flex min-h-0 flex-col"
      >
        {showLive && imageUpload.error && (
          <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
            {imageUpload.error}
          </p>
        )}
        {showLive && editNotice?.value === value && (
          <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
            {editNotice.reason}
          </p>
        )}
        {showLive && pasteBanner}
        {liveMounted && (
          // The box the menus are placed in, as the plain editor's wrapper is for its own.
          <div ref={liveBox} className="relative flex min-h-0 flex-1 flex-col">
            <LiveEditor
              // A note of its own gets an editor of its own, so undo never reaches back into the note shown before.
              key={noteId}
              active={showLive}
              value={value}
              onChange={onChange}
              readOnly={readOnly}
              onView={(editor) => {
                liveView.current = editor;
              }}
              events={liveEvents}
              attributes={{ ...features.aria, "aria-keyshortcuts": KEY_SHORTCUTS }}
              reflow={{ enabled: writing.reflowEnabled, column: writing.reflowColumn, keepTables: writing.reflowKeepsTables }}
              findQuery={findQuery}
              findOptions={findOptions}
              findCurrent={findCurrent}
              onFindCount={setLiveMatchCount}
              blocks={liveBlocks}
              links={noteLinks}
            />
            {showLive && writing.rulerEnabled && (
              // Clipped to the editor, so a ruler past its right edge doesn't widen the page.
              <div aria-hidden data-testid="editor-ruler" className="pointer-events-none absolute inset-0 overflow-hidden">
                {/* After the editor's left padding, in the editor's own font: a column here is that many widths of a "0", which in a proportional font is only a guide. */}
                <div
                  className="preview-text absolute inset-y-0 w-px bg-foreground/20"
                  style={{ left: `calc(var(--note-pad-left) + ${writing.rulerColumn}ch)` }}
                />
              </div>
            )}
            {showLive && <HeadingRail {...liveRail} side={railSide} />}
            {showLive && menus}
          </div>
        )}
      </section>
      <DrawioDialog
        open={diagram !== null}
        noteId={noteId}
        source={diagram?.source ?? { kind: "new" }}
        onClose={() => setDiagram(null)}
        onSaved={diagramSaved}
      />
      <SheetDialog open={sheet !== null} source={sheet?.source ?? { kind: "new" }} onClose={() => setSheet(null)} onSaved={sheetSaved} />
      <SheetImportDialog
        open={importAt !== null || reimport !== null}
        replacing={reimport?.replacing}
        loadWorkbook={loadWorkbook}
        onClose={() => {
          setImportAt(null);
          setReimport(null);
        }}
        onImported={reimport ? sheetReimported : sheetImported}
      />
    </div>
  );
}
