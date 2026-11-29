export function planSync(local, cloud, previous) {
  const actions = [];
  const collisions = new Set();
  const portableNames = new Map();
  for (const path of new Set([...local.keys(), ...cloud.keys()])) {
    if (!local.has(path) && cloud.get(path)?.hash === null) continue;
    const key = path.normalize("NFC").toLowerCase();
    const earlier = portableNames.get(key);
    if (earlier && earlier !== path) {
      collisions.add(earlier);
      collisions.add(path);
    }
    portableNames.set(key, path);
  }

  for (const path of new Set([...local.keys(), ...cloud.keys(), ...previous.keys()])) {
    const current = local.get(path) ?? null;
    const head = cloud.get(path);
    const base = previous.get(path) ?? null;
    if (collisions.has(path) || (local.has(path) && current === null) || (!head && base !== null)) {
      actions.push({ type: "blocked", path });
    } else if (current === (head?.hash ?? null)) {
      if (head || previous.has(path)) actions.push({ type: "equal", path, hash: current });
    } else if (head && current === base) {
      actions.push({ type: "pull", path, current, head });
    } else if ((head?.hash ?? null) === base) {
      actions.push({ type: "push", path, current, head });
    } else {
      actions.push({ type: "conflict", path, current, head });
    }
  }
  return actions;
}
