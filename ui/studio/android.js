"use strict";

window.createAndroidStudio = ({ invoke, Channel, drawer, getRoot, save, openProject }) => {
  const el = id => document.getElementById(id);
  const button = el("open-android");
  const panel = el("android-panel");
  const status = el("android-status");
  const devices = el("android-device");
  const image = el("android-image");
  const placeholder = el("android-placeholder");
  const run = el("android-run");
  const auto = el("android-auto");
  const refresh = el("android-refresh");
  const dialog = el("android-config");
  const output = el("android-output");
  const buildTab = el("android-build-tab");
  const logTab = el("android-log-tab");
  const sourceTypes = new Set(["kt", "kts", "java", "xml", "gradle", "properties"]);
  const configFields = ["module", "variant", "sdk", "jdk"];
  let project = null;
  let config;
  let shown = false;
  let busy = false;
  let discovering = false;
  let opening = false;
  let savingForBuild = false;
  let successful = false;
  let queued = false;
  let buildTimer;
  let previewTimer;
  let previewPending = false;
  let previewGeneration = 0;
  let frameUrl;
  let outputTab = "build";
  let buildText = "";
  let logText = "";
  let applicationId;
  let touchStart;
  let touching = false;
  let logDue = 0;
  let deviceRequest = 0;

  const sdk = () => config.sdk || null;
  const serial = () => devices.value || null;
  const available = file => Boolean(project && file && !file.external && sourceTypes.has(file.ext));
  const visible = () => shown && !drawer.hidden && !panel.hidden && !document.hidden;
  const key = () => "sbbh_android:" + getRoot();

  function writeOutput(text) {
    if (output.textContent === text) return;
    const scrollTop = output.scrollTop;
    const pinned = output.scrollHeight - scrollTop - output.clientHeight < 28;
    output.textContent = text;
    output.scrollTop = pinned ? output.scrollHeight : scrollTop;
  }

  function selectTab(tab) {
    outputTab = tab;
    buildTab.setAttribute("aria-pressed", String(tab === "build"));
    logTab.setAttribute("aria-pressed", String(tab === "logs"));
    writeOutput(tab === "build" ? buildText : logText);
    output.scrollTop = output.scrollHeight;
    logDue = 0;
    schedulePreview(0);
  }

  function appendLine(line) {
    buildText = (buildText + line + "\n").slice(-120_000);
    if (outputTab === "build") writeOutput(buildText);
  }

  function resetFrame() {
    previewGeneration++;
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    frameUrl = undefined;
    touchStart = undefined;
    image.hidden = true;
    image.removeAttribute("src");
    placeholder.hidden = false;
    placeholder.textContent = "Démarre un émulateur ou connecte ton téléphone avec le débogage USB.";
  }

  function updateButtons() {
    run.textContent = serial() ? "Lancer" : "Compiler";
    run.disabled = busy || discovering || !project?.wrapper;
    auto.disabled = !successful || !serial();
    devices.disabled = refresh.disabled = el("android-settings").disabled = busy || discovering;
    auto.title = successful ? "" : "Lance d’abord l’application sur l’appareil sélectionné.";
    logTab.disabled = !applicationId || !serial();
  }

  function schedulePreview(delay = 900) {
    clearTimeout(previewTimer);
    if (!previewPending && visible() && serial()) previewTimer = setTimeout(preview, delay);
  }

  async function preview() {
    if (!visible() || !serial() || previewPending) return;
    previewPending = true;
    const generation = previewGeneration;
    const args = { serial: serial(), sdk: sdk() };
    try {
      const bytes = await invoke("android_capture", args);
      if (generation !== previewGeneration || !visible()) return;
      const next = URL.createObjectURL(new Blob([bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes)], { type: "image/png" }));
      image.src = next;
      if (frameUrl) URL.revokeObjectURL(frameUrl);
      frameUrl = next;
      image.hidden = false;
      placeholder.hidden = true;
      if (outputTab === "logs" && applicationId && Date.now() >= logDue) {
        logDue = Date.now() + 1800;
        const text = await invoke("android_logs", { ...args, applicationId });
        if (generation === previewGeneration) {
          logText = text;
          if (outputTab === "logs") writeOutput(logText);
        }
      }
    } catch (error) {
      if (generation === previewGeneration) {
        if (image.hidden) placeholder.textContent = String(error);
        else if (outputTab === "logs") writeOutput(String(error));
      }
    } finally {
      previewPending = false;
      schedulePreview();
    }
  }

  function deviceChanged() {
    applicationId = undefined;
    successful = auto.checked = queued = false;
    clearTimeout(buildTimer);
    if (outputTab === "logs") selectTab("build");
    resetFrame();
    updateButtons();
    schedulePreview(0);
  }

  async function refreshDevices() {
    if (!project || busy || discovering) return;
    const request = ++deviceRequest;
    const previous = serial();
    discovering = true;
    updateButtons();
    status.textContent = "Recherche des appareils…";
    try {
      const rows = await invoke("android_devices", { sdk: sdk() });
      if (request !== deviceRequest) return;
      devices.replaceChildren(new Option("Compiler sans appareil", ""));
      for (const device of rows) {
        const option = new Option(device.model + (device.state === "device" ? "" : ` · ${device.state}`), device.serial);
        option.disabled = device.state !== "device";
        devices.add(option);
      }
      const ready = rows.filter(device => device.state === "device");
      devices.value = ready.some(device => device.serial === previous) ? previous : ready[0]?.serial || "";
      status.textContent = !project.wrapper ? "Gradle Wrapper introuvable dans ce projet."
        : ready.length ? `${config.module} · ${config.variant}`
        : rows.some(device => device.state === "unauthorized") ? "Autorise le débogage USB sur le téléphone."
        : "Aucun appareil disponible. Tu peux compiler un APK.";
    } catch (error) {
      if (request !== deviceRequest) return;
      status.textContent = String(error);
      devices.replaceChildren(new Option("Compiler sans appareil", ""));
    } finally {
      if (request === deviceRequest) {
        discovering = false;
        if (previous !== serial()) deviceChanged();
        else { updateButtons(); schedulePreview(0); }
      }
    }
  }

  async function build(manual) {
    if (!project?.wrapper || busy || discovering) return;
    const root = getRoot();
    clearTimeout(buildTimer);
    queued = false;
    busy = true;
    updateButtons();
    try {
      if (manual) {
        savingForBuild = true;
        try {
          if (!await save()) return;
        } finally {
          savingForBuild = false;
        }
      }
      buildText = "";
      selectTab("build");
      status.textContent = "Compilation en cours…";
      const output = new Channel();
      output.onmessage = appendLine;
      const target = serial();
      const { application_id } = await invoke("android_build", {
        projectPath: root, module: config.module, variant: config.variant, serial: target,
        sdk: sdk(), jdk: config.jdk || null, output,
      });
      if (target) {
        applicationId = application_id;
        successful = true;
      }
      status.textContent = target ? `${application_id} démarrée.` : "APK compilé. Son chemin est dans la sortie.";
      schedulePreview(0);
    } catch (error) {
      appendLine(String(error));
      status.textContent = "Échec · voir la sortie de compilation.";
    } finally {
      busy = false;
      updateButtons();
      if (queued && auto.checked && shown) scheduleBuild();
    }
  }

  function scheduleBuild() {
    clearTimeout(buildTimer);
    if (busy) queued = true;
    else buildTimer = setTimeout(() => {
      if (shown && auto.checked && serial()) build(false);
    }, 850);
  }

  function showFile(file) {
    const active = shown && available(file);
    panel.hidden = !active;
    drawer.classList.toggle("is-android", active);
    button.setAttribute("aria-pressed", String(shown));
    schedulePreview(0);
  }

  function workspaceChanged() {
    deviceRequest++;
    discovering = false;
    clearTimeout(buildTimer);
    project = null;
    shown = false;
    buildText = logText = "";
    devices.replaceChildren(new Option("Compiler sans appareil", ""));
    deviceChanged();
    selectTab("build");
    showFile(null);
  }

  button.onclick = async () => {
    if (opening || busy) return;
    if (shown) {
      shown = false;
      clearTimeout(buildTimer);
      showFile(null);
      return;
    }
    opening = true;
    try {
      project = await openProject(
        root => invoke("android_project", { projectPath: root }),
        candidate => {
          project = candidate;
          shown = true;
          config = { module: "app", variant: "debug", sdk: "", jdk: "" };
          try { Object.assign(config, JSON.parse(localStorage.getItem(key()) || "{}")); } catch {}
          updateButtons();
        },
      );
      if (project) refreshDevices();
    } catch (error) {
      shown = false;
      showFile(null);
      alert(String(error));
    } finally {
      opening = false;
    }
  };
  devices.onchange = deviceChanged;
  refresh.onclick = refreshDevices;
  run.onclick = () => build(true);
  buildTab.onclick = () => selectTab("build");
  logTab.onclick = () => selectTab("logs");
  el("android-settings").onclick = () => {
    for (const field of configFields) el(`android-${field}`).value = config[field];
    dialog.returnValue = "";
    dialog.showModal();
  };
  dialog.addEventListener("close", () => {
    if (dialog.returnValue !== "save") return;
    const next = Object.fromEntries(configFields.map(field => [field, el(`android-${field}`).value.trim()]));
    if (!next.module || !next.variant) return;
    config = next;
    localStorage.setItem(key(), JSON.stringify(config));
    deviceChanged();
    refreshDevices();
  });
  document.addEventListener("visibilitychange", () => schedulePreview(0));
  const point = event => {
    const box = image.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top].map((value, axis) => {
      const rendered = axis ? box.height : box.width;
      const pixels = axis ? image.naturalHeight : image.naturalWidth;
      return Math.max(0, Math.min(pixels - 1, Math.round(value * pixels / rendered)));
    });
  };
  image.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || touching || !image.naturalWidth) return;
    image.setPointerCapture(event.pointerId);
    touchStart = point(event);
  };
  image.onpointercancel = () => { touchStart = undefined; };
  image.onpointerup = async event => {
    if (!event.isPrimary || !touchStart || !serial() || !image.naturalWidth) return;
    const start = touchStart;
    const end = point(event);
    touchStart = undefined;
    touching = true;
    try {
      const swipe = Math.hypot(end[0] - start[0], end[1] - start[1]) > 18;
      await invoke("android_touch", { serial: serial(), sdk: sdk(), start, end: swipe ? end : null });
      schedulePreview(0);
    } catch (error) {
      status.textContent = String(error);
    } finally {
      touching = false;
    }
  };
  return {
    available,
    showFile,
    workspaceChanged,
    run: () => build(true),
    get busy() { return busy; },
    saved(file, root) {
      if (!savingForBuild && shown && auto.checked && root === getRoot() && available(file)) scheduleBuild();
    },
  };
};
