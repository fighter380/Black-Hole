"use strict";

window.createGalaxyBackdrop = async function (host, initiallySuspended) {
  const response = await fetch("./graph/black-hole-map.js");
  if (!response.ok) throw new Error(`Fond WebGL indisponible (${response.status}).`);
  // Use the bundled map's renderer without starting its Obsidian plugin or loading any vault data.
  const source = (await response.text())
    .replace("P.width=4096,P.height=2048", "P.width=1024,P.height=512")
    .replace('r=!!e.getExtension("EXT_color_buffer_float")', "r=!1")
    .replace("y.steps=t.region?176:136", "y.steps=t.region?84:64")
    .replace(
      "Math.min(window.devicePixelRatio||1,1.5,Math.sqrt(145e4/Math.max(1,B*w)))",
      "Math.min(.8,Math.sqrt(50e4/Math.max(1,B*w)))"
    )
    .replace(
      "Math.min(window.devicePixelRatio||1,Math.sqrt(6e6/Math.max(1,u*D)))",
      "Math.min(.8,Math.sqrt(6e5/Math.max(1,u*D)))"
    )
    .replaceAll("u.devicePixelRatio||1", "Math.min(u.devicePixelRatio||1,1)");
  const loadRenderer = new Function("require", "module", `${source}\nreturn Bt;`);
  const renderer = loadRenderer(() => ({ Plugin: class {}, ItemView: class {}, PluginSettingTab: class {} }), {});
  return renderer(host, {
    nodes: [], edges: [],
    regions: { Centre: { center: [0, 0, 0], spread: [.5, .5, .34], density: 24 } },
  }, { initiallySuspended, readingPanel: false, label: "Décor du graphe" });
};
