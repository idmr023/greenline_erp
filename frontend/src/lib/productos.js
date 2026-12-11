/**
 * Capa de acceso a datos - Productos
 *
 * Fuente única: Supabase.
 */

import { supabase } from './supabase';
import { versionarImagen, versionarImagenAltaResolucion } from './images';
import { normalizeColorName } from './colores';
import { cacheGet, cacheSet, cacheClear } from './cache';
import { preventaVigente } from './preventa.js';

const supabaseConfigured = !!(
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
);

// ============================================================
// Fetch principal: Supabase
// ============================================================

let _productosCache = null;
let _productosCacheTs = 0;
// En memoria: corto, para la sesión activa. En localStorage: 30 min, para
// que las recargas de la SPA no vuelvan a golpear PostgREST (egress).
const CACHE_TTL_MS = 60_000;
const CACHE_TTL_PERSIST_MS = 30 * 60_000;
const CACHE_KEY = 'productos';

export async function fetchProductos({ force = false } = {}) {
  if (!force && _productosCache && Date.now() - _productosCacheTs < CACHE_TTL_MS) {
    return _productosCache;
  }

  if (!supabaseConfigured) {
    console.warn('Supabase no configurado: sin datos de productos.');
    _productosCache = [];
    _productosCacheTs = Date.now();
    return _productosCache;
  }

  if (!force) {
    const persistido = cacheGet(CACHE_KEY, CACHE_TTL_PERSIST_MS);
    if (persistido) {
      _productosCache = persistido;
      _productosCacheTs = Date.now();
      return _productosCache;
    }
  }

  try {
    _productosCache = await fetchFromSupabase();
    cacheSet(CACHE_KEY, _productosCache);
  } catch (err) {
    console.warn('Supabase fetch failed:', err.message);
    // Stale de respaldo: si falla la red, sirve el último catálogo conocido
    // aunque haya vencido, en vez de vaciar la tienda. No se persiste el
    // fallo: un error transitorio no debe envenenar la caché.
    _productosCache = cacheGet(CACHE_KEY, Number.MAX_SAFE_INTEGER) || [];
  }
  _productosCacheTs = Date.now();
  return _productosCache;
}

export function clearCache() {
  _productosCache = null;
  _productosCacheTs = 0;
  cacheClear(CACHE_KEY);
}

// ============================================================
// Fuente: Supabase
// ============================================================

async function fetchFromSupabase() {
  const [{ data, error }, coloresRes] = await Promise.all([
    supabase
      .from('vista_productos_web')
      .select('*')
      .order('created_at', { ascending: false }),
    supabase.from('colores').select('id, nombre, hex_code'),
  ]);

  if (error) throw error;
  const catalogo = coloresRes?.data || [];
  return data.map((vista) => adaptarVista(vista, catalogo));
}

function adaptarVista(vista, catalogo = []) {
  // Los colores/imágenes/ficha ya vienen resueltos y ordenados desde
  // la vista DB (vista_productos_web). Aquí solo se moldea a la forma
  // que consume la UI y se aplica el versionado de imágenes.
  const ficha = vista.ficha_tecnica || {};

  const imagenes = (vista.imagenes || []).map((img) => ({
    id: img.id,
    src: versionarImagen(img.src),
    src_alta_resolucion: versionarImagenAltaResolucion(img.src),
    color: img.color,
    es_principal: img.es_principal,
  }));

  const coloresDetalle = (vista.colores_detalle || []).map((c) => ({
    id: c.id,
    nombre: c.nombre,
    hex_code: c.hex_code,
    stock: c.stock,
    visible: c.visible !== false,
  }));

  // Colores ocultos por el admin (p. ej. agotados): sus imágenes no se muestran.
  const ocultos = new Set(
    coloresDetalle.filter((c) => !c.visible).map((c) => normalizeColorName(c.nombre)),
  );
  const imagenesVisibles = ocultos.size
    ? imagenes.filter((img) => !img.color || !ocultos.has(normalizeColorName(img.color)))
    : imagenes;

  // `colores_detalle` sólo incluye lo vinculado en `prod_color_rel`. Para que
  // los puntitos de color muestren siempre el hex correcto, completamos con el
  // catálogo global `colores` cualquier color usado en las imágenes que falte.
  const catalogoPorNombre = new Map(
    catalogo.map((c) => [normalizeColorName(c.nombre), c]),
  );
  const presentes = new Set(coloresDetalle.map((c) => normalizeColorName(c.nombre)));
  for (const img of imagenesVisibles) {
    if (!img.color) continue;
    const key = normalizeColorName(img.color);
    if (presentes.has(key)) continue;
    const cat = catalogoPorNombre.get(key);
    coloresDetalle.push({
      id: cat?.id ?? null,
      nombre: img.color,
      hex_code: cat?.hex_code ?? null,
      stock: null,
      visible: true,
    });
    presentes.add(key);
  }

  const preventa = preventaVigente(vista.slug);

  return {
    id: vista.id,
    nombre: vista.nombre,
    slug: vista.slug || slugify(vista.nombre),
    manual_pdf: vista.manual_pdf || null,
    descripcion: vista.descripcion,
    // Preventa vigente: el precio regular de la base pasa a ser el tachado.
    precio_original: preventa ? vista.precio_actual : vista.precio_original,
    precio_actual: preventa ? preventa.precio : vista.precio_actual,
    preventa,
    // Precio por cuotas (categorías con `precio_por_cuotas`, p. ej. scooters):
    // total a pagar en cuotas y valor de cada cuota. NULL = no aplica.
    precio_cuotas: vista.precio_cuotas ?? null,
    precio_cuota: vista.precio_cuota ?? null,
    precio_por_cuotas: vista.categoria_precio_por_cuotas === true,
    destacado: vista.destacado,
    videoId: vista.video_id,
    created_at: vista.created_at,
    updated_at: vista.updated_at,

    categoria: vista.categoria || null,
    categoria_id: vista.categoria_id || null,
    colores: coloresDetalle.filter((c) => c.visible).map((c) => c.nombre),
    colores_detalle: coloresDetalle,
    // COMENTADO (temporal — stock por números):
    // unidades: stockTotal,
    unidades: null,
    disponibilidad: vista.disponibilidad || 'En stock',
    etiquetas: vista.etiquetas || [],
    bateria: ficha.tipo_bateria || null,
    motor: ficha.potencia_motor || null,
    imagenes: imagenesVisibles,

    ficha_tecnica: {
      tipo_motor: ficha.tipo_motor || null,
      potencia_motor: ficha.potencia_motor || null,
      torque_maximo: ficha.torque_maximo || null,
      potencia_bateria: ficha.potencia_bateria || null,
      tipo_bateria: ficha.tipo_bateria || null,
      bateria_extraible: ficha.bateria_extraible ?? null,
      requiere_placa_soat: ficha.requiere_placa_soat ?? null,
      capacidad_bateria: ficha.capacidad_bateria || null,
      vida_util_bateria: ficha.vida_util_bateria || null,
      tipo_toma_corriente: ficha.tipo_toma_corriente || null,
      // Horas. Con tiempo_carga_max sale como rango ("6-8"), igual que autonomia_km.
      tiempo_carga_min: ficha.tiempo_carga_min
        ? ficha.tiempo_carga_max > ficha.tiempo_carga_min
          ? `${ficha.tiempo_carga_min}-${ficha.tiempo_carga_max}`
          : ficha.tiempo_carga_min
        : null,
      velocidad_max_kmh: ficha.velocidad_max_kmh || null,
      autonomia_km: ficha.autonomia_km || null,
      carga_minima_kg: ficha.carga_minima_kg ?? null,
      carga_maxima_kg: ficha.carga_maxima_kg || null,
      largo_cm: ficha.largo_cm || null,
      ancho_cm: ficha.ancho_cm || null,
      alto_cm: ficha.alto_cm || null,
    },

    info_adicional: vista.info_adicional || {},
  };
}

// ============================================================
// Helpers
// ============================================================

function slugify(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

// Productos marcados manualmente como "últimas unidades". Como la vista
// no trae stock numérico, se identifican por modelo (tokens del slug/nombre).
// Cada grupo lista los tokens que deben aparecer TODOS para coincidir.
const ULTIMAS_UNIDADES_TOKENS = [
  ['tc2', '180a'], // TC2-180A
  ['tm7'], // TM7
  ['f4'], // F4
  ['x3'], // X3
  ['x6'], // X6 (no incluye X6 Pro: su token es "x6pro")
];

function tokensDe(texto) {
  // Los tokens de modelo son ASCII puro; basta minúsculas + partir por
  // cualquier cosa que no sea letra o número.
  return (texto || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Unidades en stock sumando los colores visibles (`colores_detalle.stock`
 * de la vista), o null si ningún color trae un número.
 */
export function unidadesDisponibles(producto) {
  const stocks = (producto?.colores_detalle || [])
    .filter((c) => c.visible && Number.isFinite(c.stock))
    .map((c) => c.stock);
  return stocks.length ? stocks.reduce((a, b) => a + Math.max(0, b), 0) : null;
}

// Escasez sin número exacto: < 3 -> "Últimas unidades"; 3 a 5 -> "Quedan pocas unidades".
export function etiquetaEscasez(producto) {
  const n = unidadesDisponibles(producto);
  if (!(n > 0)) return null;
  if (n < 3) return 'Últimas unidades';
  if (n <= 5) return 'Quedan pocas unidades';
  return null;
}

// Aviso único de escasez (tarjetas de Home y Tienda): stock real primero,
// luego la lista manual de modelos. null si está agotado o no aplica.
export function avisoEscasez(producto) {
  if (!producto || producto.disponibilidad === 'Fuera de stock') return null;
  return etiquetaEscasez(producto) || (esUltimasUnidades(producto) ? 'Últimas unidades' : null);
}

export function esUltimasUnidades(producto) {
  if (!producto) return false;
  const tokens = new Set([...tokensDe(producto.slug), ...tokensDe(producto.nombre)]);
  return ULTIMAS_UNIDADES_TOKENS.some((grupo) => grupo.every((t) => tokens.has(t)));
}

export const CATEGORIAS = [
  'VMP',
  'Scooters',
  'Motos Eléctricas',
  'Trimotos Eléctricas',
  'Cargueros',
  'Cuatrimotos',
];

export const BATERIAS = ['Litio', 'Plomo Ácido', 'Plomo Grafeno'];

// Minúsculas, sin acentos y sin signos: "TC2-160" y "tc2 160" coinciden.
export function normalizarTexto(texto) {
  return String(texto ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Respaldo de la búsqueda cuando la API no responde: todas las palabras de
// la consulta deben aparecer en nombre, categoría, motor, batería o descripción.
export function buscarLocal(productos, q) {
  const palabras = normalizarTexto(q).split(' ').filter(Boolean);
  if (!palabras.length) return productos;
  return productos.filter((p) => {
    const texto = normalizarTexto(
      [p.nombre, p.categoria, p.motor, p.bateria, p.descripcion].filter(Boolean).join(' '),
    );
    return palabras.every((w) => texto.includes(w));
  });
}

export function sortProducts(products, sortBy = 'price_asc') {
  const sorted = [...products];
  switch (sortBy) {
    case 'price_desc':
      return sorted.sort((a, b) => (b.precio_actual ?? 0) - (a.precio_actual ?? 0));
    case 'name_asc':
      return sorted.sort((a, b) => a.nombre.localeCompare(b.nombre));
    default:
      return sorted.sort((a, b) => (a.precio_actual ?? Infinity) - (b.precio_actual ?? Infinity));
  }
}
