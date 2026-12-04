(() => {
  "use strict";

  const vertexSource = /* glsl */ `#version 300 es
    void main() {
      // One oversized triangle covers the canvas without any vertex buffers.
      vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
      gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
    }
  `;

  const fragmentSource = /* glsl */ `#version 300 es
    precision highp float;

    uniform vec2 u_resolution;
    uniform float u_time;
    out vec4 outColor;

    const float CAMERA = 8.5;
    const float HORIZON = 0.40;
    const float SHADOW = 2.598076 * HORIZON;
    const float TAU = 6.2831853;
    const vec3 DISK_X = vec3(0.9781, 0.2079, 0.0);
    const vec3 DISK_Y = vec3(-0.0499, 0.2347, -0.9708);
    const vec3 BACKGROUND = vec3(8.0, 7.0, 9.0) / 255.0;

    float hash(vec2 p) {
      vec3 q = fract(vec3(p.xyx) * 0.1031);
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 s = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1, 0)), s.x),
        mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), s.x),
        s.y
      );
    }

    float fbm(vec2 p) {
      mat2 octaves = mat2(1.70, 1.18, -1.18, 1.70);
      float sum = 0.0;
      float amplitude = 0.53;
      for (int i = 0; i < 4; ++i) {
        sum += amplitude * noise(p);
        p = octaves * p + 13.7;
        amplitude *= 0.48;
      }
      return sum;
    }

    vec3 gravity(vec3 point, float radiusSquared, float angularMomentumSquared) {
      // The Schwarzschild null-geodesic acceleration in Cartesian coordinates.
      float inverseRadius = inversesqrt(max(radiusSquared, HORIZON * HORIZON));
      float inverseRadiusFifth = inverseRadius / max(radiusSquared * radiusSquared, pow(HORIZON, 4.0));
      return -1.5 * HORIZON * angularMomentumSquared * inverseRadiusFifth * point;
    }

    vec4 diskEmission(vec3 hit, vec3 ray, float pixel) {
      vec2 orbit = vec2(dot(hit, DISK_X), dot(hit, DISK_Y));
      float radius = length(orbit);
      float edge = smoothstep(1.16, 1.39, radius) * (1.0 - smoothstep(2.88, 3.92, radius));
      if (edge < 0.001) return vec4(0.0);

      vec2 heading = orbit / radius;
      // Rotating the noise domain on a circle avoids a seam or a reset in time.
      float spin = u_time * 0.67 / pow(radius, 1.35);
      mat2 rotation = mat2(cos(spin), sin(spin), -sin(spin), cos(spin));
      vec2 moving = rotation * heading;
      float twist = radius * 2.8;
      vec2 flow = mat2(cos(twist), sin(twist), -sin(twist), cos(twist)) * moving;
      float clouds = fbm(flow * 6.0 + vec2(radius * 1.3, 0.0));
      float filament = 0.5 + 0.5 * sin(radius * 61.0 + clouds * 7.5 + flow.y * 3.0);
      float detail = mix(filament, 0.5, smoothstep(0.45, 2.3, 61.0 * pixel));
      float heat = exp(-1.06 * (radius - 1.26));

      // Compare orbital motion against the ray to brighten the approaching side.
      vec3 tangent = DISK_Y * heading.x - DISK_X * heading.y;
      float doppler = clamp(0.5 + 0.5 * dot(tangent, -normalize(ray)), 0.0, 1.0);
      vec3 amber = vec3(0.79, 0.224, 0.071);
      vec3 cream = vec3(1.0, 0.74, 0.48);
      vec3 tint = mix(amber, cream, clamp(heat * 0.65 + doppler * 0.24, 0.0, 0.94));
      float density = 0.17 + 0.78 * clouds + 0.24 * detail;
      float brightness = edge * density * (0.32 + heat * 1.65) * mix(0.62, 1.28, doppler);
      return vec4(tint * brightness, min(0.91, edge * (0.28 + density * 0.68)));
    }

    vec3 traceDisk(vec3 ray, float impactSquared, float pixel) {
      vec3 diskNormal = cross(DISK_X, DISK_Y);
      vec3 point = vec3(0.0, 0.0, CAMERA);
      vec3 acceleration = gravity(point, CAMERA * CAMERA, impactSquared);
      float height = dot(point, diskNormal);
      float radius = CAMERA;
      float transmission = 1.0;
      vec3 emission = vec3(0.0);

      // Integrate with smaller steps near the horizon. Each crossing of the
      // tilted disk adds one image, including images from bent rays behind it.
      for (int i = 0; i < 58; ++i) {
        float travel = clamp(radius * 0.23, 0.08, 0.69);
        vec3 next = point + ray * travel + acceleration * (0.5 * travel * travel);
        float nextRadiusSquared = dot(next, next);
        float nextHeight = dot(next, diskNormal);
        if (height * nextHeight < 0.0) {
          vec3 crossing = mix(point, next, height / (height - nextHeight));
          // Keep the shadow crisp while allowing foreground matter to cover it.
          if (crossing.z >= 0.0 || impactSquared >= SHADOW * SHADOW) {
            vec4 source = diskEmission(crossing, ray, pixel);
            emission += transmission * source.rgb;
            transmission *= 1.0 - source.a;
          }
        }
        if (nextRadiusSquared < HORIZON * HORIZON || transmission < 0.06) break;
        if (nextRadiusSquared > 23.0 && dot(next, ray) > 0.0) break;

        vec3 nextAcceleration = gravity(next, nextRadiusSquared, impactSquared);
        ray += (acceleration + nextAcceleration) * (0.5 * travel);
        acceleration = nextAcceleration;
        radius = sqrt(nextRadiusSquared);
        point = next;
        height = nextHeight;
      }
      return emission;
    }

    vec3 dust(vec2 p, float impact, float pixel) {
      vec3 light = vec3(0.0);
      for (int i = 0; i < 10; ++i) {
        float seed = float(i);
        float radius = 2.10 + 2.0 * hash(vec2(seed, 4.2));
        float phase = TAU * hash(vec2(seed, 8.6)) + u_time * 0.49 / pow(radius, 1.28);
        vec3 particle = radius * (cos(phase) * DISK_X + sin(phase) * DISK_Y);
        particle.y += 0.68 * (hash(vec2(seed, 1.6)) - 0.5);
        if (particle.z < 0.0 && impact < SHADOW) continue;

        float projection = CAMERA / (CAMERA - particle.z);
        vec2 delta = p - particle.xy * projection;
        float spread = max(pixel * 0.60, 0.0040 * projection);
        float spot = 1.0 - smoothstep(0.0, spread * 1.8, length(delta));
        light += vec3(1.0, 0.57, 0.30) * spot * (0.05 + 0.075 * projection);
      }
      return light;
    }

    void main() {
      float pixel = 4.9 / u_resolution.y;
      vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) * pixel;
      vec3 ray = normalize(vec3(p, -CAMERA));
      float impactSquared = CAMERA * CAMERA * dot(ray.xy, ray.xy);
      float impact = sqrt(impactSquared);
      float rim = impact - SHADOW;
      float outside = smoothstep(-0.65 * pixel, 0.65 * pixel, rim);

      vec3 light = vec3(0.0);
      if (impact < 4.35) {
        light = traceDisk(ray, impactSquared, pixel);
        light += dust(p, impact, pixel);
      }
      float photonWidth = max(pixel * 0.85, 0.009);
      float photonDistance = (rim - photonWidth) / photonWidth;
      float photon = exp(-photonDistance * photonDistance) * outside;
      float side = 0.66 + 0.31 * clamp(-p.x / max(length(p), 0.01), -1.0, 1.0);
      float halo = exp(-max(rim, 0.0) * 12.0) * outside;
      light += vec3(1.0, 0.56, 0.28) * (photon * side * 0.69 + halo * 0.024);

      float falloff = exp(-dot(p * vec2(0.34, 0.90), p * vec2(0.34, 0.90)));
      float vignette = 1.0 - smoothstep(3.90, 4.35, impact);
      vec3 base = (BACKGROUND + vec3(0.066, 0.026, 0.016) * falloff * vignette) * outside;
      vec3 glow = pow(1.0 - exp(-light * 1.13), vec3(0.70));
      outColor = vec4(base + (1.0 - base) * glow * vignette, 1.0);
    }
  `;

  const maxRenderPixels = 420_000;

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Impossible de créer le shader du splash.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  }

  function createRenderer(canvas) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      failIfMajorPerformanceCaveat: true,
    });
    if (!gl) return null;

    let vertex;
    let fragment;
    let program;
    let vao;
    let resolution;
    let time;
    let linked = false;
    let released = false;

    function dispose() {
      if (released) return;
      released = true;
      const contextLoss = gl.getExtension("WEBGL_lose_context");
      gl.bindVertexArray(null);
      gl.useProgram(null);
      if (vao) gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program);
      if (vertex) gl.deleteShader(vertex);
      if (fragment) gl.deleteShader(fragment);
      if (!gl.isContextLost()) contextLoss?.loseContext();
    }

    try {
      vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
      fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
      program = gl.createProgram();
      vao = gl.createVertexArray();
      if (!program || !vao) throw new Error("Ressources WebGL2 indisponibles.");

      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      const parallelCompile = gl.getExtension("KHR_parallel_shader_compile");
      gl.linkProgram(program);

      return {
        ready() {
          if (linked) return true;
          if (parallelCompile && !gl.getProgramParameter(program, parallelCompile.COMPLETION_STATUS_KHR)) {
            return false;
          }
          if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const diagnostics = [gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment), gl.getProgramInfoLog(program)];
            throw new Error(diagnostics.filter(Boolean).join("\n") || "Compilation du splash WebGL2 impossible.");
          }
          gl.detachShader(program, vertex);
          gl.detachShader(program, fragment);
          gl.deleteShader(vertex);
          gl.deleteShader(fragment);
          vertex = fragment = null;
          gl.useProgram(program);
          gl.bindVertexArray(vao);
          resolution = gl.getUniformLocation(program, "u_resolution");
          time = gl.getUniformLocation(program, "u_time");
          linked = true;
          return true;
        },
        resize(width, height) {
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
          gl.uniform2f(resolution, gl.drawingBufferWidth, gl.drawingBufferHeight);
        },
        draw(seconds) {
          if (gl.isContextLost()) return false;
          gl.uniform1f(time, seconds);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          return true;
        },
        dispose,
      };
    } catch (error) {
      dispose();
      console.warn("Black Hole · splash WebGL2", error);
      return null;
    }
  }

  const splash = document.getElementById("startup-splash");
  const content = splash.querySelector(".startup-splash__content");
  const art = splash.querySelector(".startup-splash__art");
  const canvas = art.querySelector("canvas");
  const progressBar = splash.querySelector(".startup-splash__progress");
  const progressFill = splash.querySelector(".startup-splash__fill");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  let renderer;
  let rendererAttempted = false;
  let frame = null;
  let lastFrameTime;
  let elapsedTime = 0;
  let needsResize = true;
  let lastScale;
  let bootStarted = false;
  let leaving = false;
  let disposed = false;

  function stopFrame() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    lastFrameTime = undefined;
  }

  function resize() {
    needsResize = true;
  }

  function draw(now) {
    frame = null;
    if (disposed || document.hidden || reducedMotion.matches) return;
    if (leaving && splash.dataset.renderer !== "webgl2") return;
    if (!rendererAttempted) {
      rendererAttempted = true;
      try {
        renderer = createRenderer(canvas);
      } catch (error) {
        console.warn("Black Hole · splash WebGL2 indisponible", error);
      }
    }
    if (!renderer) return;

    try {
      if (!renderer.ready()) {
        frame = requestAnimationFrame(draw);
        return;
      }
    } catch (error) {
      onContextLost();
      console.warn("Black Hole · splash WebGL2", error);
      return;
    }

    const scale = Math.min(window.devicePixelRatio || 1, 2);
    if (needsResize || scale !== lastScale) {
      const { width, height } = art.getBoundingClientRect();
      const ratio = Math.min(scale, Math.sqrt(maxRenderPixels / Math.max(1, width * height)));
      renderer.resize(Math.max(1, Math.floor(width * ratio)), Math.max(1, Math.floor(height * ratio)));
      needsResize = false;
      lastScale = scale;
    }
    if (lastFrameTime !== undefined) elapsedTime += now - lastFrameTime;
    lastFrameTime = now;
    if (renderer.draw(elapsedTime * 0.001)) {
      if (splash.dataset.renderer !== "webgl2") splash.dataset.renderer = "webgl2";
      frame = requestAnimationFrame(draw);
    }
  }

  function syncMotion() {
    if (document.hidden || reducedMotion.matches) {
      stopFrame();
    } else if (!disposed && frame === null && (!rendererAttempted || renderer)) {
      frame = requestAnimationFrame(draw);
    }
  }

  function onContextLost() {
    stopFrame();
    renderer?.dispose();
    renderer = null;
    delete splash.dataset.renderer;
  }

  function cleanUp() {
    if (disposed) return;
    disposed = true;
    stopFrame();
    observer.disconnect();
    document.removeEventListener("visibilitychange", syncMotion);
    reducedMotion.removeEventListener("change", syncMotion);
    window.removeEventListener("load", onLoad);
    window.removeEventListener("pagehide", cleanUp);
    canvas.removeEventListener("webglcontextlost", onContextLost);
    renderer?.dispose();
    renderer = null;
    canvas.width = canvas.height = 1;
    splash.remove();
    delete window.BlackHoleSplash;
  }

  function onLoad() {
    // A shell script that failed before boot must never leave the app covered.
    if (!bootStarted) cleanUp();
  }

  function progress(value) {
    progressBar.setAttribute("aria-valuenow", String(value));
    progressFill.style.transform = `scaleX(${value / 100})`;
  }

  function finish() {
    if (leaving || disposed) return;
    leaving = true;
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
  canvas.addEventListener("webglcontextlost", onContextLost);
  document.addEventListener("visibilitychange", syncMotion);
  reducedMotion.addEventListener("change", syncMotion);
  window.addEventListener("pagehide", cleanUp, { once: true });
  window.addEventListener("load", onLoad, { once: true });

  splash.hidden = false;
  window.BlackHoleSplash = {
    begin() {
      bootStarted = true;
      progress(10);
    },
    get isOpen() { return !leaving; },
    progress,
    finish,
  };
  syncMotion();
})();
