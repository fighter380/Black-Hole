"use strict";

window.PythonHelp = (() => {
  // Retain original line numbers for tracebacks from Markdown notes.
  function runnable(text, ext) {
    if (ext !== "md") return text;
    const fence = "\x60\x60\x60";
    const blocks = new RegExp(fence + "(?:python|py)[ \\t]*\\n([\\s\\S]*?)" + fence, "gi");
    let result = "", end = 0;
    for (const match of text.matchAll(blocks)) {
      const start = text.indexOf("\n", match.index) + 1;
      result += text.slice(end, start).replace(/[^\n]/g, "") + match[1];
      end = start + match[1].length;
    }
    return end ? result : text;
  }

  function normalize(path) {
    const value = path.replaceAll("\\", "/").replace(/^\/\/\?\/(UNC\/)?/, (_, unc) => unc ? "//" : "");
    return /^([a-z]:\/|\/\/)/i.test(value) ? value.toLowerCase() : value;
  }

  function traceback(stderr, script, root, files) {
    const text = stderr.replace(/\x1b\[[\d;]*m/g, "").trimEnd();
    const frames = [...text.matchAll(/^[ \t]*File "(.+)", line (\d+)/gm)];
    if (!frames.length) return null;
    const exception = [...text.slice(frames.at(-1).index).matchAll(/^([\w.]+)(?::[ \t]*(.*)|$)/gm)].at(-1);
    if (!exception) return null;
    const problem = { kind: exception[1], message: exception[2] || "" };
    // A missing child of an installed package is not itself a PyPI project.
    const missing = exception[0].match(/^ModuleNotFoundError: No module named ['"]([a-zA-Z]\w*)['"]$/);
    if (missing) problem.module = missing[1];

    // Never open an arbitrary path printed by a script. Only match the script
    // we launched or a Python file already present in the workspace listing.
    const prefix = normalize(root).replace(/\/+$/, "") + "/";
    for (const [, path, line] of frames.reverse()) {
      const key = normalize(path);
      if (key === normalize(script)) return { ...problem, line: Number(line) };
      if (!key.startsWith(prefix)) continue;
      const file = files.find(item => item.ext === "py" && normalize(prefix + item.path) === key);
      if (file) return { ...problem, line: Number(line), file };
    }
    return problem;
  }

  const titles = {
    SyntaxError: "Erreur de syntaxe", IndentationError: "Indentation incorrecte",
    TabError: "Tabulations et espaces mélangés", NameError: "Nom non défini",
    ZeroDivisionError: "Division par zéro", TypeError: "Type incompatible",
    IndexError: "Indice hors limites", KeyError: "Clé introuvable",
    ValueError: "Valeur incorrecte", FileNotFoundError: "Fichier introuvable",
    AttributeError: "Attribut introuvable", ModuleNotFoundError: "Module introuvable",
  };

  function create({ current, root, documents, open, onJump }) {
    const el = id => document.getElementById(id);
    const bar = el("python-help"), message = el("python-message"), location = el("python-location");
    const install = el("python-package-open"), editor = el("code-editor"), host = el("code-editor-host");
    let timer, revision = 0, lineTop = 0;

    function syncScroll() {
      if (host.dataset.diagnostic) host.style.setProperty("--diagnostic-top", (lineTop - editor.scrollTop) + "px");
    }

    function render(doc) {
      const issue = doc?.pythonIssue;
      delete host.dataset.diagnostic;
      bar.hidden = !issue;
      if (!issue) return;
      const { line, file, module, kind } = issue;
      const name = BlackHoleTools.packageFor(module);
      bar.dataset.tone = module ? "package" : kind ? "error" : "info";
      const title = Object.hasOwn(titles, kind) ? titles[kind] : kind;
      message.textContent = module ? "Module « " + module + " » introuvable"
        : [title, issue.message].filter(Boolean).join(" · ");
      message.title = message.textContent;
      install.hidden = !module;
      install.textContent = name ? "Installer " + name : "Installer un paquet…";
      location.hidden = !line;
      if (!line) return;
      const filename = file?.path.split("/").pop();
      location.textContent = (filename ? filename + " · " : "") + "Ligne " + line;
      location.title = "Aller à " + (file?.path || doc.file.external?.name || doc.file.path) + " · ligne " + line;
      if (file) return;
      const style = getComputedStyle(editor);
      lineTop = parseFloat(style.paddingTop) + (line - 1) * parseFloat(style.lineHeight);
      host.dataset.diagnostic = bar.dataset.tone;
      host.style.setProperty("--diagnostic-height", style.lineHeight);
      syncScroll();
    }

    function cancel() {
      clearTimeout(timer);
      revision++;
    }

    function clear(doc) {
      if (doc === current()) cancel();
      doc.pythonIssue = null;
      if (doc === current()) render(doc);
    }

    function show(doc, issue) {
      doc.pythonIssue = issue;
      if (doc === current()) render(doc);
    }

    function goToLine(issue) {
      const lines = editor.value.split("\n");
      const source = lines[issue.line - 1];
      if (source === undefined) return;
      const offset = lines.slice(0, issue.line - 1).reduce((sum, line) => sum + line.length + 1, 0);
      const column = issue.column > 0 ? Math.min(source.length, issue.column - 1) : source.search(/\S|$/);
      onJump();
      editor.focus({ preventScroll: true });
      editor.setSelectionRange(offset + column, offset + column);
      editor.scrollTop = Math.max(0, lineTop - editor.clientHeight / 2);
      editor.scrollLeft = 0;
      syncScroll();
    }

    location.onclick = async () => {
      const issue = current()?.pythonIssue;
      if (!issue?.line) return;
      if (issue.file) {
        await open(issue.file);
        const doc = current();
        if (doc?.file.path !== issue.file.path || doc.page || doc.text !== doc.saved) return;
        cancel();
        show(doc, { ...issue, file: null });
      }
      goToLine(issue);
    };

    function parameters(doc) {
      return {
        code: runnable(doc.text, doc.file.ext),
        relPath: doc.file.ext === "py" ? doc.file.external?.name ?? doc.file.path : null,
        vaultPath: doc.file.external?.parent ?? root(),
        pythonBin: localStorage.getItem("sbbh_python_bin") || null,
      };
    }

    function check(doc) {
      cancel();
      if (!doc || doc.page || doc.runningPython || !["py", "md"].includes(doc.file.ext)
          || doc.text.length > 512 * 1024) return;
      const request = revision;
      timer = setTimeout(async () => {
        if (doc !== current() || !doc.text.trim()) return;
        const params = parameters(doc);
        if (doc.file.ext === "md" && params.code === doc.text) return;
        try {
          const issue = await window.__TAURI__.core.invoke("check_python_source", params);
          if (request !== revision || doc !== current()) return;
          if (!issue || issue.module !== doc.dismissedModule) delete doc.dismissedModule;
          if (issue && !(issue.module && issue.module === doc.dismissedModule)) show(doc, { ...issue, live: true });
          else if (doc.pythonIssue?.live) clear(doc);
        } catch {
          // No interpreter configured. Running the file will show the launch error.
        }
      }, 850);
    }

    el("python-dismiss").onclick = () => {
      const doc = current();
      doc.dismissedModule = doc.pythonIssue?.module;
      clear(doc);
    };
    install.onclick = async () => {
      const module = current()?.pythonIssue?.module;
      if (!module || BlackHoleTools.busy) return;
      install.disabled = true;
      if (BlackHoleTools.packageFor(module)) install.textContent = "Installation…";
      try {
        await BlackHoleTools.offerPackage(module);
      } finally {
        install.disabled = false;
        render(current());
      }
    };
    document.addEventListener("black-hole-python-change", event => {
      for (const doc of documents()) {
        delete doc.dismissedModule;
        const module = doc.pythonIssue?.module;
        if (module) {
          const installed = event.detail && event.detail === (BlackHoleTools.packageFor(module) || module);
          if (installed) show(doc, { message: event.detail + " installé. Relance le script avec Ctrl+Entrée." });
          else if (!event.detail || !BlackHoleTools.packageFor(module)) clear(doc);
        }
      }
      check(current());
    });
    return {
      parameters, syncScroll, clear,
      mount(doc) {
        render(doc);
        if (doc.pythonIssue?.kind && !doc.pythonIssue.live) cancel();
        else check(doc);
      },
      changed(doc) {
        clear(doc);
        check(doc);
      },
      finish(doc, params, result, stderr, files, executedText) {
        doc.runningPython = false;
        if (doc.text !== executedText) {
          if (doc === current()) check(doc);
          return;
        }
        if (!result || result.stopped || result.exit_code === 0) return;
        const issue = traceback(stderr, result.script_path, root(), files);
        if (!issue) return;
        if (params.pythonBin !== (localStorage.getItem("sbbh_python_bin") || null)) delete issue.module;
        show(doc, issue);
        if (issue.line && !issue.file && doc === current() && !host.closest("[hidden], [inert]")
            && !document.querySelector("dialog[open]")) goToLine(issue);
      },
    };
  }
  return { create, runnable, traceback };
})();
