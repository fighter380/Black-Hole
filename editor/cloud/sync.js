import { createClient } from "@supabase/supabase-js";
import { planSync } from "./reconcile.js";

const configKey = "sbbh_cloud_config";
const defaultConfig = __BLACK_HOLE_DEFAULT_CLOUD__;
const table = "black_hole_sync_files";
const bucketName = "black-hole-backups";
const updateInterval = 8_000;
const errorInterval = 20_000;
const byteLimit = 8 * 1024 * 1024;
const errorText = error => error?.message || String(error);
const el = id => document.getElementById(id);
const { invoke } = window.__TAURI__.core;

function stored(key, fallback = null) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function checked(result) {
  if (result.error) throw result.error;
  return result.data;
}

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",", 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function scopeKey(config, userId, root = "") {
  return JSON.stringify([config.url, userId, root]);
}

function conflictPath(path, fingerprint) {
  const name = path.split("/").at(-1).replace(/^\.+/, "");
  const dot = name.lastIndexOf(".");
  return `Conflits/${name.slice(0, dot).slice(0, 70)}-${fingerprint.slice(0, 20)}${name.slice(dot)}`;
}

function start({ getRoot, canApply, reload }) {
  const dialog = el("sync-dialog");
  const badge = el("open-sync");
  const status = el("sync-status");
  const setup = el("sync-config-form");
  const officialProject = el("sync-restore-official-project");
  const credentials = el("sync-login");
  const loginButton = el("sync-login-github");
  const cancelLogin = el("sync-cancel-login");
  const enable = el("sync-enable");
  const pause = el("sync-pause");
  const refresh = el("sync-refresh");
  const logout = el("sync-logout");
  const savedConfig = stored(configKey);
  let config = defaultConfig && defaultConfig.url === savedConfig?.url ? defaultConfig : savedConfig ?? defaultConfig;
  let client;
  let subscription;
  let authSubscription;
  let user;
  let loginAttempt;
  let bindings = stored("sbbh_cloud_bindings", {});
  let timer;
  let busy = false;
  let authBusy = false;
  let requested = false;
  let sessionChange = 0;

  function binding() {
    return user && bindings[scopeKey(config, user.id)];
  }

  function ledgerKey(root) {
    return "sbbh_cloud_ledger:" + scopeKey(config, user.id, root);
  }

  function setStatus(message, state = "idle") {
    status.textContent = message;
    badge.dataset.syncState = state;
    badge.title = `Synchronisation · ${message}`;
  }

  function paint() {
    const bound = binding();
    setup.hidden = Boolean(client);
    officialProject.hidden = !defaultConfig;
    credentials.hidden = !client || Boolean(user);
    logout.hidden = !user;
    enable.hidden = !user || Boolean(bound);
    el("sync-inclusion").hidden = enable.hidden;
    pause.hidden = !bound;
    refresh.hidden = !bound;
    enable.disabled = authBusy || busy || !getRoot();
    pause.disabled = authBusy;
    refresh.disabled = logout.disabled = authBusy || busy;
    loginButton.disabled = authBusy;
    cancelLogin.hidden = !loginAttempt?.canCancel || Boolean(user);
    el("sync-forget-project").disabled = authBusy;
    el("sync-account").textContent = user ? user.email ?? user.user_metadata?.user_name ?? "Compte GitHub" : "";
    el("sync-folder").textContent = bound?.root ?? getRoot() ?? "";
    const conflicts = bound ? stored(ledgerKey(bound.root), {}).conflicts ?? [] : [];
    el("sync-conflicts-section").hidden = !conflicts.length;
    el("sync-conflicts").replaceChildren(...conflicts.map(text => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
  }

  function schedule(delay = 400) {
    clearTimeout(timer);
    if (busy) {
      requested = true;
      return;
    }
    if (binding()) timer = setTimeout(run, delay);
  }

  function setUser(nextUser) {
    const changed = user?.id !== nextUser?.id;
    user = nextUser;
    if (changed) {
      sessionChange++;
      if (subscription) client.removeChannel(subscription).catch(console.error);
      subscription = null;
    }
    if (user && !subscription) {
      subscription = client.channel("black-hole-sync").on("postgres_changes", {
        event: "*", schema: "public", table, filter: `owner_id=eq.${user.id}`,
      }, () => schedule()).subscribe(topic => {
        if (topic === "SUBSCRIBED") schedule();
      });
    }
    if (!user) setStatus(client ? "Connecte-toi pour synchroniser." : "Configure ton projet Supabase.");
    else if (!binding()) setStatus("Choisis le coffre à relier à ton compte.");
    paint();
    schedule(0);
  }

  function connect(settings) {
    client = createClient(settings.url, settings.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "pkce" },
      global: {
        fetch: (input, init) => {
          const timeout = AbortSignal.timeout(45_000);
          const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
          return fetch(input, { ...init, signal });
        },
      },
    });
    authSubscription = client.auth.onAuthStateChange((_event, session) => {
      setTimeout(() => setUser(session?.user), 0);
    }).data.subscription;
    setStatus("Vérification de la session…");
    paint();
  }

  async function listHeads(owner) {
    const files = new Map();
    let after = "";
    while (true) {
      const page = checked(await client.from(table).select("path,hash,revision")
        .eq("owner_id", owner).gt("path", after).order("path").limit(500));
      for (const entry of page) files.set(entry.path, entry);
      if (page.length < 500) return files;
      after = page.at(-1).path;
    }
  }

  async function run() {
    if (busy || !user) return;
    const bound = binding();
    if (!bound || getRoot() !== bound.root) {
      if (bound) setStatus("Ouvre le coffre synchronisé pour reprendre.", "waiting");
      return;
    }
    busy = true;
    requested = false;
    const root = bound.root;
    const owner = user.id;
    const generation = sessionChange;
    const current = () => generation === sessionChange && binding()?.root === root && getRoot() === root;
    const key = ledgerKey(root);
    const ledger = stored(key, { files: [], conflicts: [] });
    const previous = new Map(ledger.files);
    const persist = () => localStorage.setItem(key, JSON.stringify({ files: [...previous], conflicts: ledger.conflicts }));
    const bucket = client.storage.from(bucketName);
    const objectKey = fingerprint => `${owner}/${fingerprint}`;
    const args = { vaultPath: root };
    let retry = updateInterval;
    let changedLocally = false;
    let deferred = 0;
    let blocked = 0;
    let firstError;
    paint();

    async function push({ path, current: fingerprint, head }) {
      if (fingerprint !== null) {
        const bytes = await invoke("sync_read", { ...args, path, fingerprint });
        if (!current()) return false;
        const { error } = await bucket.upload(objectKey(fingerprint), new Blob([bytes]), { upsert: false });
        if (error && String(error.statusCode) !== "409" && error.error !== "Duplicate"
            && !/already exists/i.test(error.message)) throw error;
      }
      if (!current()) return false;
      return checked(await client.rpc("black_hole_sync_commit", {
        p_path: path, p_hash: fingerprint, p_previous: head?.revision ?? null, p_revision: crypto.randomUUID(),
      }));
    }

    async function pull(action) {
      const { path, current: oldHash, head, type } = action;
      if (!current() || !canApply(path)) return false;
      let content = null;
      if (head.hash !== null) {
        const blob = checked(await bucket.download(objectKey(head.hash)));
        if (blob.size > byteLimit) throw new Error("Fichier distant trop volumineux.");
        content = await dataUrl(blob);
      }
      if (!current() || !canApply(path)) return false;
      let copy;
      if (type === "conflict" && oldHash !== null) {
        copy = conflictPath(path, oldHash);
        const bytes = await invoke("sync_read", { ...args, path, fingerprint: oldHash });
        if (!current() || !canApply(path)) return false;
        await invoke("sync_apply", { ...args, path: copy, previous: null, fingerprint: oldHash,
          content: await dataUrl(new Blob([bytes])) });
        changedLocally = true;
        requested = true;
      }
      if (!current() || !canApply(path)) return false;
      await invoke("sync_apply", { ...args, path, previous: oldHash, fingerprint: head.hash, content });
      changedLocally = true;
      if (type === "conflict") {
        const resolution = copy ? `${path} · copie locale conservée dans ${copy}`
          : `${path} · la version modifiée a été conservée face à une suppression`;
        if (!ledger.conflicts.includes(resolution)) ledger.conflicts.push(resolution);
      }
      return true;
    }

    try {
      const entries = await invoke("sync_scan", args);
      const local = new Map(entries.map(file => [file.path, file.hash]));
      if (!current()) return;
      if (!navigator.onLine) {
        const pending = [...new Set([...local.keys(), ...previous.keys()])]
          .filter(path => (!local.has(path) || local.get(path) !== null)
            && (local.get(path) ?? null) !== (previous.get(path) ?? null)).length;
        setStatus(`Hors ligne · ${pending} modification(s) en attente.`, "waiting");
        return;
      }
      const heads = await listHeads(owner);
      if (!current()) return;
      for (const action of planSync(local, heads, previous)) {
        if (!current()) break;
        if (action.type === "blocked") {
          blocked++;
          firstError ??= action.path;
          continue;
        }
        if (action.type === "equal") {
          previous.set(action.path, action.hash);
          continue;
        }
        try {
          setStatus("Synchronisation en cours…", "waiting");
          const applied = action.type === "push" ? await push(action) : await pull(action);
          if (applied) {
            previous.set(action.path, action.type === "push" ? action.current : action.head.hash);
            persist();
          } else {
            deferred++;
          }
        } catch (error) {
          blocked++;
          firstError ??= `${action.path} · ${errorText(error)}`;
        }
      }
      persist();
      if (!current()) return;
      if (blocked) setStatus(`${blocked} fichier(s) en attente · ${firstError}`, "warning");
      else if (deferred) setStatus(`${deferred} modification(s) en attente. Ferme les fichiers ouverts au besoin.`, "waiting");
      else if (ledger.conflicts.length) setStatus(`${ledger.conflicts.length} conflit(s) à consulter.`, "warning");
      else setStatus("À jour", "current");
    } catch (error) {
      retry = errorInterval;
      if (current()) setStatus(`En attente de synchronisation · ${errorText(error)}`, "warning");
    } finally {
      try { if (changedLocally && current()) await reload(); }
      catch (error) { if (current()) setStatus(errorText(error), "warning"); }
      finally {
        busy = false;
        paint();
        schedule(requested ? 500 : retry);
      }
    }
  }

  badge.onclick = () => { paint(); if (!dialog.open) dialog.showModal(); };
  el("sync-close").onclick = () => dialog.close();
  setup.onsubmit = event => {
    event.preventDefault();
    const url = el("sync-url").value.trim().replace(/\/$/, "");
    const key = el("sync-key").value.trim();
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) {
      setStatus("Saisis l’URL supabase.co et la clé publique sb_publishable_…", "warning");
      return;
    }
    config = { url, key };
    localStorage.setItem(configKey, JSON.stringify(config));
    connect(config);
  };
  async function auth(action) {
    if (authBusy) return;
    authBusy = true;
    paint();
    try { await action(); }
    catch (error) { setStatus(errorText(error), "warning"); }
    finally { authBusy = false; paint(); }
  }
  loginButton.onclick = () => auth(async () => {
    if (!client || user) return;
    const attempt = { canCancel: true, cancelled: false, callback: null };
    loginAttempt = attempt;
    setStatus("Ouverture de la connexion GitHub…", "waiting");
    paint();
    try {
      attempt.callback = await invoke("begin_cloud_login", { projectUrl: config.url });
      if (attempt.cancelled) return;
      const { url } = checked(await client.auth.signInWithOAuth({
        provider: "github", options: { redirectTo: attempt.callback, skipBrowserRedirect: true },
      }));
      if (attempt.cancelled) return;
      const authorization = new URL(url);
      authorization.searchParams.delete("skip_http_redirect");
      setStatus("Autorise Black Hole dans ton navigateur, puis reviens ici.", "waiting");
      const code = await invoke("complete_cloud_login", { callback: attempt.callback, authorization: authorization.href });
      if (attempt.cancelled) return;
      attempt.canCancel = false;
      paint();
      setStatus("Connexion au compte…", "waiting");
      const { user: authenticatedUser } = checked(await client.auth.exchangeCodeForSession(code));
      setUser(authenticatedUser);
    } catch (error) {
      if (!attempt.cancelled) throw error;
    } finally {
      if (attempt.callback) await invoke("cancel_cloud_login", { callback: attempt.callback }).catch(console.error);
      loginAttempt = null;
    }
  });
  cancelLogin.onclick = () => {
    if (!loginAttempt?.canCancel) return;
    loginAttempt.cancelled = true;
    loginAttempt.canCancel = false;
    setStatus("Connexion annulée. Tu peux réessayer.");
    if (loginAttempt.callback) invoke("cancel_cloud_login", { callback: loginAttempt.callback }).catch(console.error);
    paint();
  };
  enable.onclick = () => {
    const root = getRoot();
    if (!root || !user || binding()) return;
    bindings[scopeKey(config, user.id)] = { root };
    localStorage.setItem("sbbh_cloud_bindings", JSON.stringify(bindings));
    paint();
    schedule(0);
  };
  pause.onclick = () => {
    if (!user) return;
    delete bindings[scopeKey(config, user.id)];
    localStorage.setItem("sbbh_cloud_bindings", JSON.stringify(bindings));
    clearTimeout(timer);
    setStatus("Synchronisation désactivée sur cet appareil.");
    paint();
  };
  refresh.onclick = () => schedule(0);
  logout.onclick = () => auth(async () => {
    checked(await client.auth.signOut({ scope: "local" }));
  });
  el("sync-forget-project").onclick = () => {
    if (user || authBusy || !client) return;
    authSubscription.unsubscribe();
    client.auth.stopAutoRefresh().catch(console.error);
    client = config = null;
    localStorage.removeItem(configKey);
    setStatus("Configure ton projet Supabase.");
    paint();
  };
  officialProject.onclick = () => {
    if (!defaultConfig || client) return;
    config = defaultConfig;
    localStorage.removeItem(configKey);
    connect(config);
  };
  el("sync-clear-conflicts").onclick = () => {
    const bound = binding();
    if (!bound || busy) return;
    const key = ledgerKey(bound.root);
    const ledger = stored(key, { files: [] });
    ledger.conflicts = [];
    localStorage.setItem(key, JSON.stringify(ledger));
    paint();
    schedule(0);
  };
  window.addEventListener("online", () => schedule(0));
  window.addEventListener("offline", () => schedule(0));
  if (config) connect(config);
  else paint();
  return {
    request() { schedule(); paint(); },
  };
}

window.BlackHoleSync = { start };
