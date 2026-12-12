"use strict";

window.BlackHoleTools = (({ invoke }) => {
  const el = id => document.getElementById(id);
  const dialog = el("tools-dialog");
  const status = el("tools-status");
  const log = el("tools-log");
  const pythonBin = el("tools-python-bin");
  const packageName = el("tools-pip-name");
  const installerButtons = [...dialog.querySelectorAll("[data-tool-install]")];
  const languageButtons = [...dialog.querySelectorAll("[data-language]")];
  const packages = new Map([
    ["requests", "requests"], ["PIL", "Pillow"], ["numpy", "numpy"], ["pandas", "pandas"],
    ["cv2", "opencv-python"], ["serial", "pyserial"], ["yaml", "PyYAML"], ["bs4", "beautifulsoup4"],
    ["matplotlib", "matplotlib"], ["flask", "Flask"], ["pygame", "pygame"], ["sklearn", "scikit-learn"],
    ["fastapi", "fastapi"], ["pytest", "pytest"], ["openpyxl", "openpyxl"], ["ollama", "ollama"],
    ["dotenv", "python-dotenv"], ["discord", "discord.py"], ["websocket", "websocket-client"],
    ["customtkinter", "customtkinter"], ["rich", "rich"], ["httpx", "httpx"], ["tqdm", "tqdm"],
    ["sounddevice", "sounddevice"], ["speech_recognition", "SpeechRecognition"], ["pyttsx3", "pyttsx3"],
  ]);
  const supported = new Set(languageButtons.map(button => button.dataset.language));
  const disabledLanguages = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem("sbbh_disabled_languages") || "[]");
    if (Array.isArray(saved)) for (const language of saved) if (supported.has(language)) disabledLanguages.add(language);
  } catch {}
  let versions;
  let busy = false;
  let request = 0;
  let probing = false;

  const settings = () => ({
    cliPath: localStorage.getItem("sbbh_arduino_cli") || null,
    pythonBin: localStorage.getItem("sbbh_python_bin") || null,
  });

  function paint() {
    for (const output of dialog.querySelectorAll("[data-tool-version]")) {
      const key = output.dataset.toolVersion;
      output.textContent = versions?.[key] || (probing ? "Vérification…" : "Non détecté");
    }
    for (const button of installerButtons) {
      const tool = button.dataset.toolInstall;
      const core = tool === "arduino_avr" || tool === "esp32";
      button.hidden = versions?.windows === false && !core && tool !== "qemu";
      button.disabled = busy || probing || Boolean(versions?.[tool]) ||
        (core ? !versions?.arduino_cli : tool !== "qemu" && !versions?.winget);
      button.textContent = versions?.[tool] ? "Détecté" : "Installer";
    }
    for (const button of languageButtons) {
      const active = !disabledLanguages.has(button.dataset.language);
      button.setAttribute("aria-pressed", String(active));
      button.textContent = active ? "Désactiver" : "Activer";
    }
    el("tools-winget").textContent = versions?.windows === false
      ? "Installe Arduino CLI via ta distribution. Les cœurs Arduino et QEMU pour Linux x64 peuvent être installés ici."
      : versions?.winget === false ? "WinGet n’est pas détecté. Les outils installés restent utilisables." : "";
    el("tools-refresh").disabled = busy || probing;
    el("tools-python-save").disabled = busy;
    el("tools-pip-install").disabled = busy || probing || !versions?.pip;
  }

  async function inspect() {
    const id = ++request;
    probing = true;
    paint();
    try {
      const next = await invoke("inspect_tools", settings());
      if (id === request) versions = next;
    } catch (error) {
      if (id === request) status.textContent = String(error);
    } finally {
      if (id === request) {
        probing = false;
        paint();
      }
    }
  }

  function select(tab) {
    for (const button of dialog.querySelectorAll("[data-tool-tab]")) {
      button.setAttribute("aria-pressed", String(button.dataset.toolTab === tab));
    }
    for (const section of dialog.querySelectorAll("[data-tool-section]")) section.hidden = section.dataset.toolSection !== tab;
  }

  function open(tab = "runtimes") {
    select(tab);
    pythonBin.value = settings().pythonBin || "";
    if (!dialog.open) dialog.showModal();
    inspect();
  }

  async function install(command, params, label) {
    if (busy) return;
    busy = true;
    status.textContent = `Installation de ${label}…`;
    log.hidden = true;
    paint();
    try {
      const details = await invoke(command, params);
      status.textContent = command === "install_python_package"
        ? `${label} installé. Tu peux relancer ton script.`
        : `${label} installé. Redémarre Black Hole si le nouvel outil reste non détecté.`;
      log.textContent = details || "";
      log.hidden = !details;
      if (command === "install_python_package") {
        el("tools-python-hint").hidden = true;
        document.dispatchEvent(new CustomEvent("black-hole-python-change", { detail: label }));
      }
      return true;
    } catch (error) {
      status.textContent = `Installation de ${label} impossible.`;
      log.textContent = String(error);
      log.hidden = false;
      return false;
    } finally {
      busy = false;
      if (dialog.open) await inspect();
    }
  }

  for (const tab of dialog.querySelectorAll("[data-tool-tab]")) tab.onclick = () => select(tab.dataset.toolTab);
  for (const button of installerButtons) button.onclick = () => {
    const label = button.closest(".lab-tool-row").querySelector("strong").textContent;
    install("install_tool", { tool: button.dataset.toolInstall, cliPath: settings().cliPath }, label);
  };
  for (const button of languageButtons) button.onclick = () => {
    const language = button.dataset.language;
    if (!disabledLanguages.delete(language)) disabledLanguages.add(language);
    localStorage.setItem("sbbh_disabled_languages", JSON.stringify([...disabledLanguages]));
    document.dispatchEvent(new Event("black-hole-language-change"));
    paint();
  };
  el("open-tools").onclick = () => open();
  el("close-tools").onclick = () => dialog.close();
  el("tools-refresh").onclick = inspect;
  el("tools-python-save").onclick = () => {
    const path = pythonBin.value.trim().replace(/^"|"$/g, "");
    if (path) localStorage.setItem("sbbh_python_bin", path);
    else localStorage.removeItem("sbbh_python_bin");
    document.dispatchEvent(new Event("black-hole-python-change"));
    inspect();
  };
  const installPackage = name => install("install_python_package", { package: name, pythonBin: settings().pythonBin }, name);
  el("tools-pip-form").onsubmit = event => {
    event.preventDefault();
    const name = packageName.value.trim();
    if (name && versions?.pip) installPackage(name);
  };

  return {
    open,
    get busy() { return busy; },
    get isOpen() { return dialog.open; },
    language(extension) {
      if (extension === "kts") extension = "kt";
      if (extension === "java") return extension;
      return supported.has(extension) && !disabledLanguages.has(extension) ? extension : null;
    },
    packageFor: module => packages.get(module),
    async offerPackage(module) {
      if (busy) return;
      const name = packages.get(module);
      if (name && await installPackage(name)) return;
      const hint = el("tools-python-hint");
      hint.textContent = name
        ? `Vérifie l’interpréteur Python et le journal d’installation de ${name}.`
        : `Python ne trouve pas « ${module} ». Vérifie le nom du paquet sur PyPI avant de l’installer. Il peut aussi s’agir d’un fichier local.`;
      hint.hidden = false;
      packageName.value = name || "";
      open("python");
      packageName.focus();
    },
  };
})(window.__TAURI__.core);
