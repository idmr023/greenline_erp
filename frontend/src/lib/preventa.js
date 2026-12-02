// ============================================================
// Precio de preventa por modelo (recién ingresados)
// ============================================================
// En la base queda el precio REGULAR (`productos.precio_actual`).
// Mientras la preventa está vigente, el sitio y el cálculo del pedido
// (domain/pedido-precios.js) usan `precio`; al vencer `hasta`, ambos
// vuelven solos al precio regular sin tocar la base.
//
// Módulo puro, sin imports de Node: lo importa también el frontend
// (frontend/lib/productos.js).
// ============================================================

export const PREVENTAS = Object.freeze({
  // Hasta el lunes 30/11/2026, fin del día en Lima (UTC-5).
  'greenline-vmp-s11': { precio: 2600, hasta: '2026-11-30T23:59:59-05:00' },
});

/** Preventa vigente del slug, o null. */
export function preventaVigente(slug, ahora = Date.now()) {
  const p = PREVENTAS[slug];
  if (!p) return null;
  const hasta = Date.parse(p.hasta);
  return ahora <= hasta ? { precio: p.precio, hasta } : null;
}
