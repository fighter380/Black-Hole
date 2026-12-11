"use strict";

window.createGalaxyBackdrop = async function (host, initiallySuspended) {
  const { createStartupScene } = await import("../editor/startup-scene.js");
  const scene = createStartupScene({ transparent: true, withDebris: false });
  const { canvas } = scene;
  canvas.className = "galaxy-black-hole";
  canvas.setAttribute("aria-hidden", "true");
  host.append(canvas);

  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const frameInterval = 1000 / 30;
  let suspended = initiallySuspended;
  let disposed = false;
  let frame = null;
  let resize = true;
  let elapsed = 0;
  let previousFrame;

  function cancelFrame() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    previousFrame = undefined;
  }

  function sync() {
    if (disposed || suspended || document.hidden) cancelFrame();
    else if (frame === null) frame = requestAnimationFrame(draw);
  }

  function draw(now) {
    frame = null;
    const delta = previousFrame === undefined ? 0 : now - previousFrame;
    if (resize || previousFrame === undefined || delta >= frameInterval) {
      try {
        if (resize) scene.resize(Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight), devicePixelRatio || 1);
        if (!motion.matches) elapsed += Math.min(delta, 100) / 1000;
        if (!scene.render(elapsed)) throw new Error("Échec du rendu du trou noir.");
        host.classList.add("is-rendered");
        previousFrame = now;
        resize = false;
      } catch (error) {
        destroy();
        console.warn("[Black Hole] Fond du graphe", error);
        return;
      }
    }
    if (!motion.matches) sync();
  }

  function requestResize() {
    resize = true;
    sync();
  }

  const observer = new ResizeObserver(requestResize);
  function destroy() {
    if (disposed) return;
    disposed = true;
    cancelFrame();
    observer.disconnect();
    document.removeEventListener("visibilitychange", sync);
    motion.removeEventListener("change", requestResize);
    canvas.removeEventListener("webglcontextlost", destroy);
    host.classList.remove("is-rendered");
    scene.dispose();
  }

  try {
    await scene.ready;
  } catch (error) {
    destroy();
    throw error;
  }

  observer.observe(canvas);
  document.addEventListener("visibilitychange", sync);
  motion.addEventListener("change", requestResize);
  canvas.addEventListener("webglcontextlost", destroy, { once: true });
  sync();

  return {
    setSuspended(value) {
      if (suspended === value) return;
      suspended = value;
      sync();
    },
    destroy,
  };
};
