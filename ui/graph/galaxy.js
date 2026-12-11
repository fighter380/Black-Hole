"use strict";

window.BlackHoleGalaxy = (() => {
  const fullCircle = 2 * Math.PI;
  const rootOrbits = [.59, .71, .83];
  const fileLimit = 14;
  const month = 30 * 24 * 60 * 60 * 1000;
  const dateFormatter = new Intl.DateTimeFormat("fr", { dateStyle: "medium", timeStyle: "short" });
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const filename = path => path.slice(path.lastIndexOf("/") + 1);
  const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));
  const fileCount = count => `${count} fichier${count === 1 ? "" : "s"}`;
  const byRecency = (a, b) => b.modified - a.modified || a.path.localeCompare(b.path, "fr");

  function hash(path) {
    let value = 2166136261;
    for (let i = 0; i < path.length; i++) value = Math.imul(value ^ path.charCodeAt(i), 16777619);
    return (value >>> 0) / 4294967296;
  }

  function indexFolders(files, paths) {
    const root = { path: "", name: "À la racine", files: [], children: new Map(), count: 0, modified: 0 };
    const folders = new Map([["", root]]);
    function getFolder(path) {
      if (folders.has(path)) return folders.get(path);
      const parent = getFolder(parentOf(path));
      const folder = { path, name: filename(path), files: [], children: new Map(), count: 0, modified: 0 };
      folders.set(path, folder);
      parent.children.set(path, folder);
      return folder;
    }

    for (const path of paths) getFolder(path);
    for (const file of files) {
      const modified = Number(file.stat?.mtime) || 0;
      const path = parentOf(file.path);
      getFolder(path).files.push({ kind: "file", file, path: file.path, name: filename(file.path), modified });
      for (let folderPath = path;; folderPath = parentOf(folderPath)) {
        const folder = folders.get(folderPath);
        folder.count++;
        folder.modified = Math.max(folder.modified, modified);
        if (!folderPath) break;
      }
    }
    for (const folder of folders.values()) folder.files.sort(byRecency);
    return folders;
  }

  function create({ host, decor, onOpen, onLink, onExplore, isManualLink }) {
    const overlay = document.createElement("section");
    overlay.className = "galaxy";
    overlay.setAttribute("aria-label", "Graphe du workspace");
    const breadcrumbs = document.createElement("nav");
    breadcrumbs.className = "galaxy-breadcrumbs";
    breadcrumbs.setAttribute("aria-label", "Niveau du graphe");
    const viewport = document.createElement("div");
    viewport.className = "galaxy-viewport";
    const hint = document.createElement("p");
    hint.className = "galaxy-hint";
    hint.textContent = "Cliquez sur un dossier pour explorer.";
    overlay.append(breadcrumbs, viewport, hint);
    host.append(overlay);

    const card = document.createElement("aside");
    card.className = "galaxy-file-card";
    card.hidden = true;
    overlay.append(card);

    let root;
    let focus = null;
    let selected = null;
    let folders = indexFolders([], []);
    let filePaths = new Set();
    let links = {};
    let highlights = new Set();
    let linkSource;
    let linking = false;
    let stage;
    let outgoing;
    let decorMotion;
    let nodes = new Map();
    let positions = new Map();
    let entries = [];
    let linkLayer;
    let orbitLayer;
    let lastSize;

    function button(label, onClick) {
      const control = document.createElement("button");
      control.type = "button";
      control.textContent = label;
      control.onclick = onClick;
      return control;
    }

    function visibleKey(path) {
      if (nodes.has(path)) return path;
      if (!filePaths.has(path) && !folders.has(path)) return undefined;
      if (focus === null) {
        const top = path.split("/")[0];
        return folders.has(top) ? top : "";
      }
      if (focus && !path.startsWith(focus + "/")) return undefined;
      const relative = focus ? path.slice(focus.length + 1) : path;
      const firstPart = relative.split("/")[0];
      const branch = focus ? `${focus}/${firstPart}` : firstPart;
      return nodes.has(branch) ? branch : nodes.has(null) ? null : undefined;
    }

    function paintHighlights() {
      const matches = new Set([...highlights].map(visibleKey).filter(key => key !== undefined));
      const sourceKey = linkSource ? visibleKey(linkSource) : undefined;
      for (const [key, node] of nodes) {
        node.classList.toggle("is-highlighted", matches.has(key));
        node.classList.toggle("is-link-source", sourceKey === key);
        if (node.classList.contains("galaxy-node--file")) node.setAttribute("aria-pressed", String(selected === key));
      }
    }

    function showCard(entry) {
      selected = entry.path;
      const name = document.createElement("strong");
      name.textContent = entry.name;
      const path = document.createElement("span");
      path.className = "galaxy-file-path";
      path.textContent = entry.path;
      path.title = entry.path;
      const modified = document.createElement("span");
      modified.textContent = entry.modified ? dateFormatter.format(entry.modified) : "Date indisponible";
      const actions = document.createElement("div");
      actions.className = "galaxy-file-actions";
      const open = button("Ouvrir", () => onOpen(entry.file));
      const link = button("Relier", () => {
        closeCard();
        onLink(entry.file, true);
      });
      open.className = link.className = "lab-btn";
      actions.append(open, link);
      card.replaceChildren(name, path, modified, actions);
      card.hidden = false;
      paintHighlights();
      positionCard();
    }

    function closeCard(restoreFocus = false) {
      if (restoreFocus && card.contains(document.activeElement)) nodes.get(selected)?.focus();
      selected = null;
      card.hidden = true;
      paintHighlights();
    }

    function positionCard() {
      const node = nodes.get(selected);
      if (!node || card.hidden) return;
      const bounds = node.getBoundingClientRect();
      const surface = overlay.getBoundingClientRect();
      const right = bounds.right - surface.left + 8;
      const left = bounds.left - surface.left - card.offsetWidth - 8;
      const maxX = surface.width - card.offsetWidth - 8;
      const beside = right <= maxX || left >= 8;
      const x = Math.max(8, Math.min(maxX, right <= maxX ? right : left));
      const anchorY = beside ? bounds.top - surface.top : bounds.bottom - surface.top + 6;
      const y = Math.max(8, Math.min(surface.height - card.offsetHeight - 8, anchorY));
      card.style.translate = `${x}px ${y}px`;
    }

    function renderBreadcrumbs() {
      const parts = focus ? focus.split("/") : [];
      const trail = [{ path: null, name: "Galaxie" }];
      if (focus === "") trail.push(folders.get(""));
      for (let depth = 1; depth <= parts.length; depth++) {
        trail.push(folders.get(parts.slice(0, depth).join("/")));
      }
      const crumbs = document.createDocumentFragment();
      trail.forEach(({ path, name }, index) => {
        if (index > 0) {
          const separator = document.createElement("span");
          separator.className = "galaxy-crumb-separator";
          separator.setAttribute("aria-hidden", "true");
          separator.textContent = "/";
          crumbs.append(separator);
        }
        const item = index === trail.length - 1
          ? document.createElement("span")
          : button(name, event => navigate(path, event.detail === 0));
        item.textContent = name;
        item.title = name;
        if (index === trail.length - 1) {
          item.setAttribute("aria-current", "location");
          item.tabIndex = -1;
        }
        crumbs.append(item);
      });
      breadcrumbs.replaceChildren(crumbs);
      breadcrumbs.lastElementChild.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    function currentEntries() {
      const folder = folders.get(focus ?? "");
      const directories = focus === ""
        ? []
        : [...folder.children.values()].sort(byRecency).map(item => ({ ...item, kind: "folder" }));
      if (focus === null) {
        if (folder.files.length) directories.push({
          kind: "folder", path: "", name: folder.name, count: folder.files.length, modified: folder.files[0].modified,
        });
        return directories;
      }
      const items = [...directories, ...folder.files.slice(0, fileLimit)];
      const remaining = folder.files.length - fileLimit;
      if (remaining > 0) items.push({ kind: "more", path: null, name: `+${remaining} autres`, modified: 0 });
      return items;
    }

    function makeNode(entry) {
      const control = button("", event => {
        if (entry.kind === "folder") navigate(entry.path, event.detail === 0, positions.get(entry.path));
        else if (entry.kind === "more") onExplore(focus);
        else if (linking) onLink(entry.file, false);
        else {
          showCard(entry);
          if (event.detail === 0) card.querySelector("button")?.focus();
        }
      });
      control.className = `galaxy-node galaxy-node--${entry.kind}`;
      control.title = entry.path || entry.name;
      const dot = document.createElement("span");
      dot.className = "galaxy-dot";
      dot.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "galaxy-label";
      label.textContent = entry.name;
      if (entry.kind === "folder") {
        const trace = document.createElement("span");
        trace.className = "galaxy-trace";
        trace.setAttribute("aria-hidden", "true");
        control.append(trace);
        dot.style.setProperty("--galaxy-core", `${8 + Math.min(4, Math.log2(1 + entry.count))}px`);
        const count = document.createElement("small");
        count.textContent = fileCount(entry.count);
        label.append(count);
      }
      if (entry.file) {
        dot.dataset.language = entry.file.ext;
        control.ondblclick = () => { if (!linking) onOpen(entry.file); };
        control.addEventListener("keydown", event => {
          if (event.key === "ArrowDown" && selected === entry.path && !card.hidden) {
            event.preventDefault();
            card.querySelector("button")?.focus();
          }
        });
      }
      control.append(dot, label);
      nodes.set(entry.path, control);
      return control;
    }

    function render() {
      lastSize = undefined;
      const activeKey = [...nodes].find(([, node]) => node === document.activeElement)?.[0];
      const hadFocus = breadcrumbs.contains(document.activeElement);
      const room = document.createElement("div");
      room.style.zIndex = "1";
      room.className = "galaxy-stage";
      stage = room;
      nodes = new Map();
      entries = currentEntries();
      hint.hidden = focus !== null || entries.length === 0;
      orbitLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      orbitLayer.classList.add("galaxy-orbits");
      orbitLayer.setAttribute("aria-hidden", "true");
      linkLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      linkLayer.classList.add("galaxy-links");
      linkLayer.setAttribute("aria-hidden", "true");
      room.append(orbitLayer, linkLayer, ...entries.map(makeNode));
      if (!entries.length) {
        const empty = document.createElement("p");
        empty.className = "galaxy-empty";
        empty.textContent = focus === null ? "Aucun dossier ni fichier dans ce workspace." : "Ce dossier est vide.";
        room.append(empty);
      }
      for (const child of [...viewport.children]) if (child !== outgoing) child.remove();
      viewport.append(room);
      renderBreadcrumbs();
      paintHighlights();
      layout();
      if (activeKey !== undefined && nodes.has(activeKey)) nodes.get(activeKey).focus();
      else if (hadFocus || activeKey !== undefined) breadcrumbs.lastElementChild.focus();
    }

    function renderLinks() {
      const drawn = new Map();
      for (const [source, targets] of Object.entries(links)) {
        const start = visibleKey(source);
        if (!positions.has(start)) continue;
        for (const target of Object.keys(targets)) {
          const end = visibleKey(target);
          if (start === end || !positions.has(end)) continue;
          const key = JSON.stringify([start, end].sort());
          if (drawn.get(key)?.classList.contains("is-manual")) continue;
          const line = drawn.get(key) ?? document.createElementNS(linkLayer.namespaceURI, "line");
          const a = positions.get(start);
          const b = positions.get(end);
          line.setAttribute("x1", a.x);
          line.setAttribute("y1", a.y);
          line.setAttribute("x2", b.x);
          line.setAttribute("y2", b.y);
          line.classList.toggle("is-manual", isManualLink(source, target));
          drawn.set(key, line);
        }
      }
      linkLayer.replaceChildren(...drawn.values());
    }

    function layout() {
      if (!stage || !viewport.clientWidth || !viewport.clientHeight) return;
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      if (lastSize?.width === width && lastSize.height === height) return;
      lastSize = { width, height };
      positions = new Map();
      stage.classList.remove("is-list");
      const sorted = entries.map(entry => ({ entry, angle: hash(entry.path ?? "+") }))
        .sort((a, b) => a.angle - b.angle);
      const labelWidth = Math.min(140, Math.max(80, width * .19));
      const centerX = width / 2;
      const centerY = height / 2;
      const vertical = Math.max(0, centerY - 38);
      const horizontal = Math.max(0, Math.min(centerX - labelWidth / 2 - 12, vertical * 1.65 + width * .08));
      const occupied = [];
      let fits = width >= 300 && height >= 220;
      for (const node of nodes.values()) node.style.setProperty("--galaxy-label-width", `${labelWidth}px`);
      const labels = new Map([...nodes].map(([key, node]) => {
        const label = node.querySelector(".galaxy-label");
        return [key, { width: label.offsetWidth, height: label.offsetHeight }];
      }));
      const now = Date.now();
      // Reserve 74% of an equal angular share before putting the hash offsets back in.
      // The seam between the last and first folders has the same minimum gap.
      sorted.forEach(({ entry, angle }, index) => {
        const bearing = -Math.PI / 2 + fullCircle * (.74 * index / sorted.length + .26 * angle);
        const recent = entry.modified > 0 ? Math.exp(-Math.max(0, now - entry.modified) / month) : 0;
        const radius = focus === null
          ? rootOrbits[0] + (rootOrbits[2] - rootOrbits[0]) * (1 - recent)
          : .54 + .36 * (1 - recent);
        const dx = horizontal * radius * Math.cos(bearing);
        const dy = vertical * radius * Math.sin(bearing);
        const x = centerX + dx;
        const y = centerY + dy;
        const node = nodes.get(entry.path);
        const label = labels.get(entry.path);
        const hit = entry.kind === "folder" ? 20 : 13;
        const offset = entry.kind === "folder" ? 20 : 12;
        const dotBox = { l: x - hit, t: y - hit, r: x + hit, b: y + hit };
        const labelBox = { l: x - label.width / 2, t: y + offset, r: x + label.width / 2, b: y + offset + label.height };
        for (const box of [dotBox, labelBox]) {
          if (box.l < 0 || box.r > width || box.t < 0 || box.b > height || occupied.some(other =>
            box.r + 2 > other.l && box.l < other.r + 2 && box.b + 2 > other.t && box.t < other.b + 2)) {
            fits = false;
          }
        }
        occupied.push(dotBox, labelBox);
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
        node.style.setProperty("--galaxy-label-offset", `${offset}px`);
        node.style.setProperty("--galaxy-energy", String(.76 + .24 * recent));
        const trace = node.querySelector(".galaxy-trace");
        if (trace) {
          trace.style.width = `${Math.max(0, Math.hypot(dx, dy) - 48)}px`;
          trace.style.transform = `rotate(${Math.atan2(-dy, -dx)}rad)`;
        }
        positions.set(entry.path, { x, y });
      });
      stage.classList.toggle("is-list", !fits);
      orbitLayer.replaceChildren(...(fits && focus === null ? rootOrbits.map(radius => {
        const orbit = document.createElementNS(orbitLayer.namespaceURI, "ellipse");
        orbit.setAttribute("cx", centerX);
        orbit.setAttribute("cy", centerY);
        orbit.setAttribute("rx", horizontal * radius);
        orbit.setAttribute("ry", vertical * radius);
        return orbit;
      }) : []));
      if (fits) renderLinks();
      else linkLayer.replaceChildren();
      positionCard();
    }

    function navigate(path, keyboard = false, pivot) {
      if (path === focus || (path !== null && !folders.has(path))) return;
      const returning = focus !== null && (path === null || path === "" || focus.startsWith(`${path}/`));
      closeCard();
      outgoing?.remove();
      outgoing = !keyboard && !motion.matches ? stage : null;
      if (outgoing) {
        const previous = outgoing;
        previous.inert = true;
        previous.style.zIndex = "0";
        previous.animate({ opacity: [1, 0] }, { duration: 180, easing: "ease-out" })
          .finished.then(() => previous.remove(), () => previous.remove());
      }
      focus = path;
      render();
      const x = pivot ? (viewport.clientWidth / 2 - pivot.x) * .18 : 0;
      const y = pivot ? (viewport.clientHeight / 2 - pivot.y) * .18 : 0;
      const target = path === null ? "none" : `translate(${x}px, ${y}px) scale(1.16)`;
      const from = getComputedStyle(decor).transform;
      decorMotion?.cancel();
      decor.style.transform = target;
      if (outgoing) {
        const timing = { duration: 400, easing: "cubic-bezier(.23, 1, .32, 1)" };
        decorMotion = decor.animate({ transform: [from, target] }, timing);
        stage.animate({ opacity: [0, 1], transform: [`scale(${returning ? 1.06 : .96})`, "none"] }, timing);
      }
      if (keyboard) breadcrumbs.lastElementChild.focus();
    }

    viewport.addEventListener("click", event => {
      if (event.target.closest(".galaxy-node")) return;
      if (!card.hidden) closeCard();
      if (focus !== null) navigate(null);
    });
    new ResizeObserver(layout).observe(viewport);
    render();

    return {
      update(workspace, files, directories, nextLinks) {
        folders = indexFolders(files, directories);
        filePaths = new Set(files.map(file => file.path));
        links = nextLinks;
        if (workspace !== root) {
          root = workspace;
          focus = null;
          decorMotion?.cancel();
          decor.style.transform = "none";
          highlights.clear();
        }
        while (focus !== null && !folders.has(focus)) focus = parentOf(focus) || null;
        closeCard();
        render();
      },
      setLinkMode(active, source) {
        if (active && !linking) closeCard();
        linking = active;
        linkSource = source;
        paintHighlights();
      },
      highlightNodes(paths) {
        highlights = new Set(paths.map(path => path.replaceAll("\\", "/")));
        paintHighlights();
      },
      escape() {
        if (!card.hidden) {
          closeCard(true);
          return true;
        }
        if (focus === null) return false;
        navigate(null, true);
        return true;
      },
    };
  }

  return { create };
})();
