// Generador de piezas para campañas: cálculos puros del lienzo (sin DOM),
// para poder probarlos con node --test.

export const VERDE_MARCA = '#009000';

export const FORMATOS = {
  post: { id: 'post', etiqueta: 'Post 1080x1080', ancho: 1080, alto: 1080 },
  historia: { id: 'historia', etiqueta: 'Historia 1080x1920', ancho: 1080, alto: 1920 },
};

/**
 * Parte un texto en líneas que caben en `ancho` según `medir(texto) -> px`.
 * Si supera `maxLineas`, la última termina en "...".
 */
export function partirLineas(texto, medir, ancho, maxLineas = 3) {
  const palabras = String(texto || '').trim().split(/\s+/).filter(Boolean);
  const lineas = [];
  let actual = '';
  for (const p of palabras) {
    const prueba = actual ? `${actual} ${p}` : p;
    if (medir(prueba) <= ancho || !actual) {
      actual = prueba;
    } else {
      lineas.push(actual);
      actual = p;
    }
  }
  if (actual) lineas.push(actual);
  if (lineas.length <= maxLineas) return lineas;
  const cortadas = lineas.slice(0, maxLineas);
  let ultima = cortadas[maxLineas - 1];
  while (ultima.length > 1 && medir(`${ultima}...`) > ancho) ultima = ultima.slice(0, -1);
  cortadas[maxLineas - 1] = `${ultima.trimEnd()}...`;
  return cortadas;
}

/** "S/ 4,599" (sin decimales si es entero). */
export function formatoPrecio(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `S/ ${n.toLocaleString('en-US', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`;
}

/** Nombre de archivo seguro para la descarga. */
export function nombreArchivo(producto, formato) {
  const base = String(producto || 'pieza').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pieza';
  return `greenline-${base}-${formato}.png`;
}
