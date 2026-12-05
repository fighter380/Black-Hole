import {
  acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap,
  completeFromList, completionKeymap, ifNotIn, insertCompletionText, startCompletion,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { cpp } from "@codemirror/lang-cpp";
import { html } from "@codemirror/lang-html";
import { javascript, localCompletionSource } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { xml } from "@codemirror/lang-xml";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, StreamLanguage } from "@codemirror/language";
import { java, kotlin } from "@codemirror/legacy-modes/mode/clike";
import { EditorState } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { colorSwatches, editWebColor } from "../web/color-swatches.js";
import { arduinoCompletion } from "../arduino/arduino-completion.js";
import { jsonCompletion } from "./json-completion.js";

const rustCompletion = ifNotIn(["LineComment", "BlockComment", "String", "RawString", "Char"],
  completeFromList("as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while"
    .split(" ").map(label => ({ label, type: "keyword" }))));
const kotlinLanguage = StreamLanguage.define(kotlin);
const javaLanguage = StreamLanguage.define(java);
const kotlinCompletion = completeFromList(Object.entries({
  keyword: "class data enum fun import interface object override package private return sealed suspend val var when",
  function: "Button Column Image LazyColumn Log Row Spacer Surface Text mutableStateOf remember setContent",
  type: "Composable Modifier Preview",
}).flatMap(([type, words]) => words.split(" ").map(label => ({ label, type }))));

const workerURL = new URL("javascript-worker.js", document.currentScript.src);
let worker;
let workerProject;
let nextId = 0;
const pending = new Map();

function resetWorker() {
  worker?.terminate();
  worker = null;
  workerProject = null;
  for (const { reject } of pending.values()) reject(new Error("Moteur JavaScript indisponible."));
  pending.clear();
}

function askWorker(query, project) {
  if (!worker) {
    worker = new Worker(workerURL);
    worker.onmessage = ({ data }) => {
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id);
      if (data.error) {
        workerProject = null;
        request.reject(new Error(data.error));
      } else {
        request.resolve(data);
      }
    };
    worker.onerror = resetWorker;
  }
  const files = workerProject === project ? undefined : project;
  workerProject = project;
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...query, project: files });
  });
}

const editorTheme = EditorView.theme({
  "&": { fontSize: "13px", backgroundColor: "#101116" },
  ".cm-scroller": { fontFamily: "var(--font-monospace)", lineHeight: "1.6" },
  ".cm-content, .cm-gutter": { padding: "10px 0" },
  ".cm-gutters": { backgroundColor: "#14151d", color: "#82869b" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#222331" },
});

const completionTypes = {
  "alias": "variable", "class": "class", "const": "constant", "function": "function",
  "getter": "property", "keyword": "keyword", "let": "variable", "method": "method",
  "module": "namespace", "property": "property", "var": "variable",
};

function createCodeEditor({ parent, language, content, position, onChange, onPosition, getPath,
  readProjectJavaScript, openColorPicker, getArduinoHeaders = () => [] }) {
  let project;
  let disposed = false;

  async function completeJavaScript(context) {
    const token = context.matchBefore(/[\w$]+/);
    if (!context.explicit && !token && context.state.sliceDoc(Math.max(0, context.pos - 1), context.pos) !== ".") {
      return null;
    }

    const path = getPath();
    context.addEventListener("abort", () => {}, { onDocChange: true });
    try {
      project ??= readProjectJavaScript();
      const files = await project;
      if (context.aborted || disposed || path !== getPath()) return null;
      const result = await askWorker({ path, text: context.state.doc.toString(), pos: context.pos }, files);
      if (context.aborted || disposed || path !== getPath()) return null;
      const from = result.span?.start ?? token?.from ?? context.pos;
      const to = result.span ? from + result.span.length : context.pos;
      return {
        from, to,
        options: result.entries.map(entry => ({
          label: entry.name,
          type: completionTypes[entry.kind] ?? "variable",
          apply: entry.replacementSpan ? (view) => {
            const { start, length } = entry.replacementSpan;
            view.dispatch(insertCompletionText(view.state, entry.insertText ?? entry.name, start, start + length));
          } : entry.insertText ?? entry.name,
        })),
      };
    } catch {
      project = null;
      return !disposed && !context.aborted ? localCompletionSource(context) : null;
    }
  }

  const isCpp = language === "cpp";
  const support = { js: javascript, ts: () => javascript({ typescript: true }), css, html, htm: html,
    cpp, json, py: python, rs: rust, xml, kt: () => kotlinLanguage, java: () => javaLanguage }[language]?.() ?? [];
  const source = { js: readProjectJavaScript && completeJavaScript, cpp: isCpp && arduinoCompletion(getArduinoHeaders),
    json: language === "json" && jsonCompletion(getPath), rs: rustCompletion, kt: kotlinCompletion }[language];
  const completion = autocompletion(source ? { override: [source] } : {});
  function reportPosition(state) {
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    onPosition(line.number, head - line.from + 1);
  }
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: content,
      selection: position && {
        anchor: Math.min(position.anchor, content.length),
        head: Math.min(position.head, content.length),
      },
      extensions: [
        lineNumbers(), foldGutter(), history(), highlightActiveLine(), highlightActiveLineGutter(),
        indentOnInput(), bracketMatching(), closeBrackets(), support, completion, oneDark, editorTheme,
        !isCpp && openColorPicker ? colorSwatches(openColorPicker) : [],
        EditorState.tabSize.of(language === "py" ? 4 : 2),
        indentUnit.of(language === "py" ? "    " : "  "),
        EditorView.contentAttributes.of({ "aria-label": `Éditeur ${language.toUpperCase()} (Ctrl+Espace pour les suggestions)` }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) onChange(update.state.doc.toString());
          if (onPosition && (update.selectionSet || update.docChanged)) reportPosition(update.state);
        }),
        keymap.of([
          ...completionKeymap, ...closeBracketsKeymap,
          { key: "Ctrl-Space", run: startCompletion },
          { key: "Enter", run: acceptCompletion },
          { key: "Tab", run: acceptCompletion },
          ...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab,
        ]),
      ],
    }),
  });
  if (onPosition) reportPosition(view.state);
  if (position) {
    view.scrollDOM.scrollTop = position.top;
    view.scrollDOM.scrollLeft = position.left;
  }
  return {
    value: () => view.state.doc.toString(),
    focus: () => view.focus(),
    position: () => ({
      anchor: view.state.selection.main.anchor,
      head: view.state.selection.main.head,
      top: view.scrollDOM.scrollTop,
      left: view.scrollDOM.scrollLeft,
    }),
    pickColor: () => editWebColor(view, openColorPicker),
    invalidateProject: () => { project = null; },
    destroy: () => {
      disposed = true;
      view.destroy();
    },
  };
}

window.StudioEditor = { createCodeEditor };
