/** Counter/key-based randomness: unrelated decisions never consume each other's draws. */
export function keyedRandom(seed, ...keys) {
  const text = JSON.stringify([seed, ...keys]);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

export function keyedUniform(seed, minimum, maximum, ...keys) {
  return minimum + (maximum - minimum) * keyedRandom(seed, ...keys);
}

export function keyedInteger(seed, minimum, maximum, ...keys) {
  return Math.floor(keyedUniform(seed, minimum, maximum + 1, ...keys));
}

export function keyedOrder(items, seed, ...keys) {
  return [...items].sort((a, b) => {
    const first = keyedRandom(seed, ...keys, a.id);
    const second = keyedRandom(seed, ...keys, b.id);
    return first - second || String(a.id).localeCompare(String(b.id));
  });
}
