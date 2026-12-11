import { PerspectiveCamera, REVISION, Scene, WebGLRenderer } from "three";
import { createStartupDebris } from "./startup-debris.js";
import { createStartupVisual } from "./startup-visual.js";

const maxRenderPixels = 570_000;

export function createStartupScene({ transparent = false, withDebris = true } = {}) {
  const canvas = document.createElement("canvas");
  canvas.className = "startup-splash__canvas";
  const context = canvas.getContext("webgl2", {
    alpha: transparent,
    antialias: true,
    depth: true,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  if (!context) throw new Error("Contexte WebGL2 accéléré indisponible.");

  const scene = new Scene();
  const camera = new PerspectiveCamera(31, 1, 0.1, 32);
  camera.position.z = 8.3;

  let renderer;
  let visual;
  let debris;
  let disposed = false;
  let shaderFailed = false;
  let checkGpu = true;

  function dispose() {
    if (disposed) return;
    disposed = true;
    debris?.dispose();
    visual?.dispose();
    scene.clear();
    renderer?.dispose();
    if (!context.isContextLost()) context.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
    canvas.width = canvas.height = 1;
  }

  try {
    renderer = new WebGLRenderer({ canvas, context });
    renderer.setClearColor(0x070709, transparent ? 0 : 1);
    renderer.debug.checkShaderErrors = true;
    renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      shaderFailed = true;
      console.error("[Black Hole splash] Shader Three.js", {
        program: gl.getProgramInfoLog(program),
        vertex: gl.getShaderInfoLog(vertex),
        fragment: gl.getShaderInfoLog(fragment),
      });
    };

    visual = createStartupVisual(scene);
    if (withDebris) {
      debris = createStartupDebris(scene, visual.diskGroup);
      debris.update(0);
    }

    return {
      canvas,
      revision: REVISION,
      ready: renderer.compileAsync(scene, camera),
      resize(width, height, dpr) {
        const ratio = Math.min(dpr, 2, Math.sqrt(maxRenderPixels / (width * height)));
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setDrawingBufferSize(width, height, ratio);
        checkGpu = true;
      },
      render(seconds) {
        if (context.isContextLost()) throw new Error("Contexte WebGL2 perdu avant le rendu.");
        visual.update(seconds);
        debris?.update(seconds);
        renderer.render(scene, camera);
        if (checkGpu) {
          checkGpu = false;
          const error = context.getError();
          if (error !== context.NO_ERROR) {
            throw new Error(`WebGL2 signale l’erreur 0x${error.toString(16)}.`);
          }
        }
        return !shaderFailed;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
