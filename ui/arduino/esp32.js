"use strict";

window.Esp32 = (() => {
  const { invoke, Channel } = window.__TAURI__.core;
  const byId = id => document.getElementById(id);
  const panel = byId("esp32-panel");
  const button = byId("esp32-run");
  const status = byId("esp32-status");
  const hint = byId("esp32-hint");
  const screen = byId("esp32-screen");
  const log = byId("esp32-log");
  const form = byId("esp32-form");
  const input = byId("esp32-input");
  const buffer = document.createElement("canvas");
  buffer.width = screen.width;
  buffer.height = screen.height;
  const draw = buffer.getContext("2d");
  const display = screen.getContext("2d");
  let project = null;
  let session = null;
  let compiling = false;
  let generation = 0;
  let busy = false;
  let stopping = Promise.resolve();

  function projectKey(target) {
    return [target.vaultPath.replaceAll("\\", "/").replace(/\/+$/, ""), target.sketchPath]
      .filter(Boolean).join("/");
  }

  function board(target) {
    if (!target) return "uno";
    const key = projectKey(target);
    const saved = localStorage.getItem("sbbh_board:" + key);
    if (saved === "uno" || saved === "esp32s3") return saved;
    return /(?:^|\/)ESP32-S3\/[^/]+$/i.test(key) ? "esp32s3" : "uno";
  }

  function choose(target, value) {
    localStorage.setItem("sbbh_board:" + projectKey(target), value);
  }

  function paint() {
    button.disabled = busy || compiling;
    button.textContent = session ? "■ Arrêter" : busy ? "Démarrage…" : "▶ Émuler";
    input.disabled = form.querySelector("button").disabled = !session;
    screen.toggleAttribute("data-active", Boolean(session));
  }

  function notify(phase, text) {
    status.dataset.phase = phase;
    status.textContent = text;
    paint();
  }

  function clear(text) {
    display.clearRect(0, 0, screen.width, screen.height);
    draw.clearRect(0, 0, buffer.width, buffer.height);
    hint.hidden = false;
    hint.textContent = text;
  }

  // The program running in QEMU controls the screen. Unrecognized UART lines
  // go to the log, never to the DOM as HTML or to a script interpreter.
  function renderLine(line) {
    if (line === "@BH SHOW") {
      display.drawImage(buffer, 0, 0);
      hint.hidden = true;
      return true;
    }
    const fill = /^@BH CLEAR ([a-f\d]{6})$/i.exec(line);
    if (fill) {
      draw.fillStyle = "#" + fill[1];
      draw.fillRect(0, 0, buffer.width, buffer.height);
      return true;
    }
    const rect = /^@BH RECT (-?\d{1,4}) (-?\d{1,4}) (\d{1,4}) (\d{1,4}) (\d{1,4}) ([a-f\d]{6})$/i.exec(line);
    if (!rect) return false;
    draw.fillStyle = "#" + rect[6];
    draw.beginPath();
    draw.roundRect(...rect.slice(1, 6).map(Number));
    draw.fill();
    return true;
  }

  function append(text) {
    if (!text) return;
    const follow = log.scrollHeight - log.clientHeight - log.scrollTop < 24;
    log.textContent = (log.textContent + text).slice(-60000);
    if (follow) log.scrollTop = log.scrollHeight;
  }

  function stop() {
    generation++;
    const id = session;
    session = null;
    busy = false;
    clear("Clique sur « Émuler » pour démarrer la carte virtuelle.");
    notify("idle", id ? "Arrêté" : "Prêt");
    if (id) stopping = invoke("stop_esp32", { id }).catch(err => notify("error", String(err)));
  }

  async function run(target, compile) {
    if (session) return stop();
    if (busy || compiling || !target || project !== projectKey(target)) return;
    const token = ++generation;
    busy = true;
    log.textContent = "";
    clear("Compilation en cours… Le premier lancement peut prendre un moment.");
    notify("building", "Compilation…");
    try {
      const result = await compile();
      if (token !== generation) return;
      if (!result) throw new Error("Vérifie la sortie de compilation.");
      await stopping;
      if (token !== generation) return;
      const output = new Channel();
      const decoder = new TextDecoder();
      let pending = "";
      output.onmessage = event => {
        if (token !== generation) return;
        if (event.type === "closed") {
          append(pending + decoder.decode());
          stop();
          if (event.error) notify("error", event.error);
          return;
        }
        const lines = (pending + decoder.decode(Uint8Array.from(event.bytes), { stream: true })).split("\n");
        pending = lines.pop();
        let text = "";
        for (const raw of lines) {
          const line = raw.replace(/\r$/, "");
          if (!renderLine(line)) text += line + "\n";
        }
        if (pending.length > 4096) {
          text += pending;
          pending = "";
        }
        append(text);
      };
      clear("Écran en attente des commandes @BH du croquis.");
      notify("starting", "Démarrage…");
      const id = await invoke("start_esp32", { ...target, output });
      if (token !== generation) {
        await invoke("stop_esp32", { id });
        return;
      }
      session = id;
      busy = false;
      notify("running", "QEMU en cours");
    } catch (error) {
      if (token !== generation) return;
      busy = false;
      clear(String(error.message || error));
      notify("error", "Échec");
    }
  }

  async function send(text) {
    const id = session;
    if (!id) return false;
    try {
      await invoke("send_esp32", { id, text: text + "\n" });
      return id === session;
    } catch (error) {
      if (id === session) append(String(error) + "\n");
      return false;
    }
  }

  screen.onclick = event => {
    if (!session) return;
    const box = screen.getBoundingClientRect();
    const scale = Math.min(box.width / screen.width, box.height / screen.height);
    const x = Math.floor((event.clientX - box.left - box.width / 2) / scale + screen.width / 2);
    const y = Math.floor((event.clientY - box.top - box.height / 2) / scale + screen.height / 2);
    if (x >= 0 && x < screen.width && y >= 0 && y < screen.height) send(`TOUCH ${x} ${y}`);
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const text = input.value;
    if (text && await send(text) && input.value === text) input.value = "";
  };
  byId("esp32-tools").onclick = () => BlackHoleTools.open();
  window.addEventListener("pagehide", stop);

  return {
    board, choose, run,
    get active() { return busy || Boolean(session); },
    setCompiling(value) { compiling = value; paint(); },
    show(target) {
      const next = target ? projectKey(target) : null;
      if (project !== next) {
        stop();
        log.textContent = input.value = "";
        project = next;
        notify("idle", "Prêt");
      }
      panel.hidden = button.hidden = !target;
    },
  };
})();
