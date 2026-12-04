(() => {
  "use strict";

  const splash = document.getElementById("startup-splash");
  const content = splash.querySelector(".startup-splash__content");
  const art = splash.querySelector(".startup-splash__art");
  const progressBar = splash.querySelector(".startup-splash__progress");
  const progressFill = splash.querySelector(".startup-splash__fill");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const scenePlaybackRate = 0.6;
  const minimumSplashTime = 17_000;

  let scene;
  let sceneRequested = false;
  let sceneReady = false;
  let frame = null;
  let lastFrameTime;
  let elapsedTime = 0;
  let needsResize = true;
  let lastDpr;
  let bootStartedAt;
  let progressTimer;
  let workspaceReady = false;
  let leaving = false;
  let disposed = false;

  function stopFrame() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    lastFrameTime = undefined;
  }

  function queueFrame() {
    if (frame === null && sceneReady && !document.hidden) {
      frame = requestAnimationFrame(draw);
    }
  }

  function resize() {
    needsResize = true;
    queueFrame();
  }

  function releaseScene() {
    stopFrame();
    sceneReady = false;
    if (scene) {
      scene.canvas.removeEventListener("webglcontextlost", onContextLost);
      scene.dispose();
      scene = undefined;
    }
    delete splash.dataset.renderer;
  }

  function onContextLost(event) {
    console.error("[Black Hole splash] Contexte WebGL2 perdu.", event.statusMessage || "");
    releaseScene();
  }

  function draw(now) {
    frame = null;
    if (!sceneReady || document.hidden) return;
    if (leaving && !splash.dataset.renderer) return;

    try {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (needsResize || dpr !== lastDpr) {
        // Measure the art box without its temporary exit transform.
        scene.resize(Math.max(1, art.clientWidth), Math.max(1, art.clientHeight), dpr);
        needsResize = false;
        lastDpr = dpr;
      }
      if (!reducedMotion.matches && lastFrameTime !== undefined) elapsedTime += now - lastFrameTime;
      lastFrameTime = now;

      if (!scene.render(elapsedTime * 0.001 * scenePlaybackRate)) {
        releaseScene();
        return;
      }

      if (!splash.dataset.renderer) {
        art.append(scene.canvas);
        splash.dataset.renderer = "three";
        console.info("[Black Hole splash] Three.js r" + scene.revision + " · ui/editor/startup-scene.js");
      }
      if (!reducedMotion.matches) queueFrame();
    } catch (error) {
      console.error("[Black Hole splash] Erreur de rendu Three.js.", error);
      releaseScene();
    }
  }

  async function loadScene() {
    sceneRequested = true;
    try {
      const { createStartupScene } = await import("../editor/startup-scene.js");
      if (disposed || leaving) return;

      scene = createStartupScene();
      scene.canvas.addEventListener("webglcontextlost", onContextLost);
      await scene.ready;
      if (disposed || leaving || !scene) return;

      sceneReady = true;
      queueFrame();
    } catch (error) {
      if (!disposed) {
        console.error("[Black Hole splash] Initialisation de la scène WebGL2 impossible.", error);
        releaseScene();
      }
    }
  }

  function syncMotion() {
    stopFrame();
    if (disposed || document.hidden) return;
    if (!sceneRequested && !leaving) void loadScene();
    queueFrame();
  }

  function cleanUp() {
    if (disposed) return;
    disposed = true;
    clearInterval(progressTimer);
    releaseScene();
    observer.disconnect();
    document.removeEventListener("visibilitychange", syncMotion);
    reducedMotion.removeEventListener("change", syncMotion);
    window.removeEventListener("load", onLoad);
    window.removeEventListener("pagehide", cleanUp);
    splash.remove();
    delete window.BlackHoleSplash;
  }

  function onLoad() {
    // A shell script that failed before boot must never leave the app covered.
    if (bootStartedAt === undefined) cleanUp();
  }

  function progress(value) {
    progressBar.setAttribute("aria-valuenow", String(value));
    progressFill.style.transform = "scaleX(" + value / 100 + ")";
  }

  function updateProgress() {
    const elapsed = performance.now() - bootStartedAt;
    if (elapsed < minimumSplashTime) {
      progress(Math.floor(94 * elapsed / minimumSplashTime));
      return;
    }

    clearInterval(progressTimer);
    if (workspaceReady) leave();
    else progress(94);
  }

  function leave() {
    if (leaving || disposed) return;
    leaving = true;
    clearInterval(progressTimer);
    progress(100);
    if (document.hidden || typeof splash.animate !== "function") {
      cleanUp();
      return;
    }

    splash.classList.add("is-leaving");
    const reduce = reducedMotion.matches;
    const timing = { duration: reduce ? 120 : 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "forwards" };
    if (!reduce) content.animate({ transform: ["scale(1)", "scale(0.975)"] }, timing);
    const fade = splash.animate({ opacity: [1, 0] }, timing);
    fade.finished.then(cleanUp, cleanUp);
  }

  const observer = new ResizeObserver(resize);
  observer.observe(art);
  document.addEventListener("visibilitychange", syncMotion);
  reducedMotion.addEventListener("change", syncMotion);
  window.addEventListener("pagehide", cleanUp, { once: true });
  window.addEventListener("load", onLoad, { once: true });

  splash.hidden = false;
  window.BlackHoleSplash = {
    begin() {
      bootStartedAt = performance.now();
      progressTimer = setInterval(updateProgress, 150);
    },
    get isOpen() { return !leaving; },
    finish({ skipMinimum = false } = {}) {
      workspaceReady = true;
      if (skipMinimum) leave();
      else updateProgress();
    },
  };
  syncMotion();
})();
