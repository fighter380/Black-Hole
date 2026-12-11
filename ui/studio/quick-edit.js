"use strict";

const { invoke } = window.__TAURI__.core;
const quickWindow = window.__TAURI__.window.getCurrentWindow();
const byId = id => document.getElementById(id);
const status = byId("status");
const saveButton = byId("save-file");
const openButton = byId("open-in-ide");
const editButton = byId("edit-here");
const previewText = byId("preview-text");
const languageNames = {
  py: "Python", js: "JavaScript", ts: "TypeScript", json: "JSON", md: "Markdown",
  html: "HTML", css: "CSS", cpp: "C++", rs: "Rust", kt: "Kotlin", java: "Java", xml: "XML", txt: "Texte",
};
let file;
let editor;
let saved;
let lineEnding;
let bom;
let saving = false;
let closing = false;
let opening = false;

function hasChanges() {
  return Boolean(editor && editor.value() !== saved);
}

function confirmAction(id, value) {
  const dialog = byId(id);
  dialog.returnValue = "";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === value), { once: true });
    dialog.showModal();
  });
}

async function requestClose() {
  if (saving || closing || opening) return;
  closing = true;
  try {
    if (!hasChanges() || await confirmAction("confirm-close", "discard")) await quickWindow.destroy();
  } catch (error) {
    status.textContent = String(error);
  } finally {
    closing = false;
  }
}

async function save() {
  if (saving) return false;
  if (!hasChanges()) return true;
  saving = true;
  const text = editor.value();
  updateDirtyState();
  status.textContent = "Enregistrement…";
  try {
    await invoke("save_external_file", {
      path: file.path,
      content: bom + (lineEnding === "\n" ? text : text.replaceAll("\n", lineEnding)),
    });
    saved = text;
    status.textContent = hasChanges() ? "Modifications non enregistrées" : "Enregistré";
    return !hasChanges();
  } catch (error) {
    status.textContent = String(error);
    return false;
  } finally {
    saving = false;
    updateDirtyState();
  }
}

function updateDirtyState() {
  const dirty = hasChanges();
  byId("file-dirty").hidden = !dirty;
  saveButton.disabled = saving || !dirty;
  saveButton.classList.toggle("is-dirty", dirty);
  editButton.disabled = openButton.disabled = saving || opening;
}

async function openInIde() {
  if (saving || opening || closing || !file || openButton.hidden) return;
  opening = true;
  updateDirtyState();
  try {
    if (hasChanges() && (!await confirmAction("confirm-open", "save") || !await save())) return;
    await invoke("open_quick_file_in_ide", { path: file.path });
    if (!hasChanges()) await quickWindow.destroy();
  } catch (error) {
    status.textContent = String(error);
  } finally {
    opening = false;
    updateDirtyState();
  }
}

async function showImage() {
  const image = byId("preview-image");
  const bytes = await invoke("read_external_image", { path: file.path });
  const url = URL.createObjectURL(new Blob([bytes], { type: file.image_mime }));
  try {
    image.src = url;
    image.alt = file.name;
    await image.decode();
    image.hidden = false;
    status.textContent = `${image.naturalWidth} × ${image.naturalHeight} px`;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function init() {
  await quickWindow.onCloseRequested(event => {
    event.preventDefault();
    requestClose();
  });
  file = await invoke("quick_file");
  byId("file-name").textContent = file.name;
  byId("file-name").title = file.display_path;
  const ext = file.name.match(/\.(\w+)$/)?.[1].toLowerCase();
  const badge = byId("file-type");
  badge.textContent = (ext ?? "txt").toUpperCase();
  badge.hidden = false;
  if (file.image_mime) {
    byId("language").textContent = ext?.toUpperCase() ?? "Image";
    await showImage();
    return;
  }

  const language = ["ino", "c", "cc", "cxx", "h", "hpp"].includes(ext) ? "cpp"
    : ext === "htm" ? "html" : ext === "kts" ? "kt" : Object.hasOwn(languageNames, ext) ? ext : "txt";
  const raw = file.text;
  bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  lineEnding = raw.match(/\r\n|\n|\r/)?.[0] ?? "\n";
  saved = raw.slice(bom.length).replace(/\r\n?/g, "\n");
  byId("language").textContent = ext === "ino" ? "Arduino" : languageNames[language];
  openButton.hidden = false;
  if (language === "txt") {
    previewText.textContent = saved;
    previewText.hidden = false;
    editButton.hidden = false;
    editButton.onclick = () => {
      try { startEditing(language); }
      catch (error) { status.textContent = String(error); }
    };
    status.textContent = "Aperçu en lecture seule";
  } else startEditing(language);
}

function startEditing(language) {
  const host = byId("editor");
  editor = StudioEditor.createCodeEditor({
    parent: host,
    language,
    content: saved,
    getPath: () => file.name,
    onChange() {
      updateDirtyState();
      if (!saving) status.textContent = hasChanges() ? "Modifications non enregistrées" : "Prêt";
    },
    onPosition(line, column) {
      byId("cursor-position").textContent = `Ln ${line}, Col ${column}`;
    },
  });
  previewText.hidden = true;
  editButton.hidden = true;
  host.hidden = false;
  saveButton.hidden = false;
  updateDirtyState();
  status.textContent = "Prêt";
  editor.focus();
}

saveButton.onclick = save;
openButton.onclick = openInIde;
window.addEventListener("keydown", event => {
  if (event.defaultPrevented || document.querySelector("dialog[open]") || !(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === "s") {
    event.preventDefault();
    save();
  } else if (key === "w") {
    event.preventDefault();
    requestClose();
  }
});
init().catch(error => {
  status.textContent = error instanceof DOMException ? "Impossible d’afficher ce fichier." : String(error);
});
