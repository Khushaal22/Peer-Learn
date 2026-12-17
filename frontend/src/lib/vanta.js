// Pass a dynamic import for the selected Vanta effect. No renderer loads on startup.
export async function loadVanta(importEffect) {
  const [effect, THREE] = await Promise.all([importEffect(), import("three")]);
  // Vite's production build wraps Vanta's UMD default export twice.
  const create = effect.default.default ?? effect.default;

  // Call destroy() on the returned instance when switching scenes or unmounting.
  return (el, options = {}) => create({ ...options, THREE, el });
}
