export function createFakeEngine() {
  const engine = {
    opened: 0,
    closed: 0,
    async newContext() {
      engine.opened++;
      await new Promise((r) => setImmediate(r));
      return { async close() { engine.closed++; } };
    },
  };
  return engine;
}
