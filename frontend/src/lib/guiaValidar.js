// Validación del contenido de la Guía del dueño (Sprint 7 F4) antes de
// guardarlo en guia_tramites / guia_diagnosticos. Devuelve la lista de
// errores en español; vacía = válido. Mismas reglas que los tests del
// sitio (backend/tests/unit/asistente-fragmentos.test.js).

const SLUG = /^[a-z0-9-]+$/;
const VIDEO = /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]+/;

export function validarRequisitos(requisitos) {
  const errores = [];
  if (!Array.isArray(requisitos) || requisitos.length === 0) return ['Agrega al menos un requisito.'];
  const ids = new Set();
  requisitos.forEach((r, i) => {
    const n = `Requisito ${i + 1}`;
    if (!SLUG.test(r.id || '')) errores.push(`${n}: el id solo admite minúsculas, números y guiones.`);
    else if (ids.has(r.id)) errores.push(`${n}: el id "${r.id}" está repetido.`);
    ids.add(r.id);
    if (!r.titulo?.trim()) errores.push(`${n}: falta el título (la pregunta).`);
    if (!r.respuesta?.trim()) errores.push(`${n}: falta la respuesta.`);
    if (!Array.isArray(r.fuentes) || r.fuentes.length === 0) errores.push(`${n}: necesita al menos una fuente.`);
    (r.fuentes || []).forEach((f, k) => {
      if (!f.nombre?.trim()) errores.push(`${n}, fuente ${k + 1}: falta el nombre.`);
      if (!String(f.url || '').startsWith('https://')) errores.push(`${n}, fuente ${k + 1}: la URL debe empezar con https://.`);
      if (!['oficial', 'prensa'].includes(f.tipo)) errores.push(`${n}, fuente ${k + 1}: el tipo es "oficial" o "prensa".`);
    });
  });
  return errores;
}

export function validarArbol(inicio, nodos) {
  if (!nodos || typeof nodos !== 'object' || Array.isArray(nodos)) return ['Los nodos deben ser un objeto { "id": nodo }.'];
  if (!nodos[inicio]) return [`El nodo de inicio "${inicio}" no existe.`];
  const errores = [];

  for (const [id, n] of Object.entries(nodos)) {
    if (n.tipo === 'pregunta') {
      if (!n.texto?.trim()) errores.push(`${id}: la pregunta no tiene texto.`);
      for (const rama of ['si', 'no']) {
        if (!nodos[n[rama]]) errores.push(`${id}: la respuesta "${rama}" apunta a "${n[rama]}", que no existe.`);
      }
    } else if (n.tipo === 'resultado') {
      if (!['usuario', 'tienda'].includes(n.nivel)) errores.push(`${id}: el nivel es "usuario" o "tienda".`);
      if (!n.titulo?.trim()) errores.push(`${id}: falta el título.`);
      if (!n.causa?.trim()) errores.push(`${id}: falta la causa.`);
      if (!Array.isArray(n.accion) || n.accion.length === 0) errores.push(`${id}: falta al menos una acción.`);
      if (n.video && !VIDEO.test(n.video)) errores.push(`${id}: el video debe ser https://www.youtube-nocookie.com/embed/...`);
    } else {
      errores.push(`${id}: el tipo es "pregunta" o "resultado".`);
    }
  }
  if (errores.length) return errores;

  // Sin ciclos y sin nodos sueltos: todo camino desde el inicio termina en un resultado.
  const alcanzados = new Set();
  const recorrer = (id, camino) => {
    if (camino.includes(id)) {
      errores.push(`Hay un ciclo: ${[...camino, id].join(' → ')}.`);
      return;
    }
    alcanzados.add(id);
    const n = nodos[id];
    if (n.tipo === 'pregunta') {
      recorrer(n.si, [...camino, id]);
      recorrer(n.no, [...camino, id]);
    }
  };
  recorrer(inicio, []);
  for (const id of Object.keys(nodos)) {
    if (!alcanzados.has(id)) errores.push(`${id}: ningún camino llega a este nodo.`);
  }
  return [...new Set(errores)];
}

export const slugValido = (s) => SLUG.test(s || '');
