import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { Plus, Pencil, Trash2, Check, X, Eye, EyeOff } from '../../lib/icons';
import { slugValido, validarArbol, validarRequisitos } from '../../lib/guiaValidar';

// Guía del dueño (Sprint 7 F4): trámites por categoría y árboles de
// autodiagnóstico que el sitio muestra en /guia. Sin revisión
// (revisado_por + revisado_en) el sitio los publica con noindex y el
// asistente no los usa. Cambiar el contenido de algo revisado borra la
// revisión: la tiene que volver a firmar quien revisa.

const hoy = () => new Date().toISOString().slice(0, 10);

const TIPOS = {
  tramites: { tabla: 'guia_tramites', titulo: 'Trámites', url: (s) => `/guia/tramites/${s}` },
  diagnosticos: { tabla: 'guia_diagnosticos', titulo: 'Autodiagnóstico', url: (s) => `/guia/diagnostico/${s}` },
};

const NUEVO = {
  tramites: { slug: '', titulo: '', resumen: '', categorias: '', requisitos: [] },
  diagnosticos: { slug: '', titulo: '', descripcion: '', inicio: 'p1', nodosTexto: '{\n  "p1": { "tipo": "pregunta", "texto": "", "si": "r1", "no": "r2" },\n  "r1": { "tipo": "resultado", "nivel": "usuario", "titulo": "", "causa": "", "accion": [""] },\n  "r2": { "tipo": "resultado", "nivel": "tienda", "titulo": "", "causa": "", "accion": [""] }\n}' },
};

const REQUISITO_VACIO = { id: '', titulo: '', respuesta: '', pasos: [], pendiente: '', fuentes: [] };

// Fuentes en el formulario: una por línea, "Nombre | https://... | oficial".
const fuentesATexto = (fs) => (fs || []).map((f) => `${f.nombre} | ${f.url} | ${f.tipo}`).join('\n');
const textoAFuentes = (t) =>
  t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [nombre = '', url = '', tipo = 'oficial'] = l.split('|').map((x) => x.trim());
    return { nombre, url, tipo };
  });

function formDeFila(tipo, r) {
  const base = { slug: r.slug, titulo: r.titulo, revisado_por: r.revisado_por || '', revisado_en: r.revisado_en || '', activo: r.activo };
  if (tipo === 'tramites') {
    return {
      ...base,
      resumen: r.resumen,
      categorias: (r.categorias_catalogo || []).join(', '),
      requisitos: (r.requisitos || []).map((q) => ({ ...q, pendiente: q.pendiente || '', pasosTexto: (q.pasos || []).join('\n'), fuentesTexto: fuentesATexto(q.fuentes) })),
    };
  }
  return { ...base, descripcion: r.descripcion, inicio: r.inicio, nodosTexto: JSON.stringify(r.nodos, null, 2) };
}

function filaDeForm(tipo, f) {
  const base = { slug: f.slug.trim(), titulo: f.titulo.trim() };
  if (tipo === 'tramites') {
    return {
      ...base,
      resumen: f.resumen.trim(),
      categorias_catalogo: f.categorias.split(',').map((c) => c.trim()).filter(Boolean),
      requisitos: f.requisitos.map((q) => {
        const r = {
          id: q.id.trim(),
          titulo: q.titulo.trim(),
          respuesta: q.respuesta.trim(),
          pasos: (q.pasosTexto || '').split('\n').map((p) => p.trim()).filter(Boolean),
          fuentes: textoAFuentes(q.fuentesTexto || ''),
        };
        if (q.pendiente?.trim()) r.pendiente = q.pendiente.trim();
        return r;
      }),
    };
  }
  return { ...base, descripcion: f.descripcion.trim(), inicio: f.inicio.trim(), nodos: JSON.parse(f.nodosTexto) };
}

const contenidoDe = (fila) => JSON.stringify({ ...fila, slug: undefined });

function Revision({ fila }) {
  return fila.revisado_por && fila.revisado_en ? (
    <span className="text-xs text-green-700">Revisado el {fila.revisado_en} por {fila.revisado_por}</span>
  ) : (
    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Sin revisar: noindex</span>
  );
}

export default function AdminGuia() {
  const [tipo, setTipo] = useState('tramites');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editando, setEditando] = useState(null); // { original, nuevo }
  const [form, setForm] = useState(null);
  const [errores, setErrores] = useState([]);

  const { tabla } = TIPOS[tipo];

  async function load() {
    const { data, error } = await supabase.from(tabla).select('*').order('orden').order('slug');
    if (error) alert(`No se pudo leer ${tabla}: ${error.message}`);
    setItems(data || []);
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipo]);

  const cambiarTipo = (k) => {
    if (k === tipo) return;
    setEditando(null);
    setLoading(true);
    setTipo(k);
  };

  const abrir = (fila) => {
    setErrores([]);
    if (fila) {
      setEditando({ original: fila });
      setForm(formDeFila(tipo, fila));
    } else {
      setEditando({ nuevo: true });
      setForm({ ...NUEVO[tipo], revisado_por: '', revisado_en: '', activo: true });
    }
  };

  const setField = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setRequisito = (i, k, v) => setForm((f) => ({ ...f, requisitos: f.requisitos.map((q, j) => (j === i ? { ...q, [k]: v } : q)) }));

  const guardar = async () => {
    let fila;
    try {
      fila = filaDeForm(tipo, form);
    } catch {
      return setErrores(['Los nodos no son un JSON válido.']);
    }
    const errs = [];
    if (!slugValido(fila.slug)) errs.push('El slug solo admite minúsculas, números y guiones.');
    if (!fila.titulo) errs.push('Falta el título.');
    if (tipo === 'tramites') {
      if (fila.resumen.length < 10) errs.push('El resumen es muy corto.');
      errs.push(...validarRequisitos(fila.requisitos));
    } else {
      if (fila.descripcion.length < 10) errs.push('La descripción es muy corta.');
      errs.push(...validarArbol(fila.inicio, fila.nodos));
    }
    const revisadoPor = form.revisado_por.trim();
    if (Boolean(revisadoPor) !== Boolean(form.revisado_en)) errs.push('La revisión necesita nombre y fecha, o ninguno de los dos.');
    if (errs.length) return setErrores(errs);

    let revision = { revisado_por: revisadoPor || null, revisado_en: form.revisado_en || null };
    const original = editando.original;
    const cambioContenido = original && contenidoDe(fila) !== contenidoDe(filaDeForm(tipo, formDeFila(tipo, original)));
    const mismaRevision = original && revision.revisado_por === original.revisado_por && revision.revisado_en === original.revisado_en;
    if (cambioContenido && mismaRevision && original.revisado_por) {
      if (!confirm('Cambiaste el contenido de algo revisado. Se quitará la revisión hasta que alguien lo vuelva a revisar. ¿Continuar?')) return;
      revision = { revisado_por: null, revisado_en: null };
    }

    const payload = { ...fila, ...revision, activo: form.activo };
    const { error } = editando.nuevo
      ? await supabase.from(tabla).insert({ ...payload, orden: items.length + 1 })
      : await supabase.from(tabla).update(payload).eq('slug', original.slug);
    if (error) return setErrores([error.message]);
    setEditando(null);
    load();
  };

  const actualizar = async (fila, cambios) => {
    const { error } = await supabase.from(tabla).update(cambios).eq('slug', fila.slug);
    if (error) return alert(error.message);
    load();
  };

  const eliminar = async (fila) => {
    if (!confirm(`¿Eliminar "${fila.titulo}"? Su página en el sitio dejará de existir.`)) return;
    const { error } = await supabase.from(tabla).delete().eq('slug', fila.slug);
    if (error) return alert(error.message);
    load();
  };

  const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none';

  return (
    <div className="p-8 max-w-5xl">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Guía del dueño</h1>
          <p className="text-sm text-gray-500 mt-1">
            Contenido de /guia en el sitio. Solo lo revisado se indexa en Google y alimenta al asistente.
          </p>
        </div>
        {!editando && (
          <button onClick={() => abrir(null)} className="flex items-center gap-2 px-4 py-2 bg-brand text-white rounded-lg text-sm font-semibold hover:bg-brand-dark">
            <Plus className="w-4 h-4" /> {tipo === 'tramites' ? 'Nueva categoría' : 'Nuevo síntoma'}
          </button>
        )}
      </div>

      <div className="mb-6 flex gap-2">
        {Object.entries(TIPOS).map(([k, t]) => (
          <button
            key={k}
            onClick={() => cambiarTipo(k)}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tipo === k ? 'bg-brand text-white' : 'bg-gray-100 text-gray-700'}`}
          >
            {t.titulo}
          </button>
        ))}
      </div>

      {editando && form ? (
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-sm">Slug (parte de la URL)
              <input className={input} value={form.slug} disabled={!editando.nuevo} onChange={(e) => setField('slug', e.target.value)} />
            </label>
            <label className="text-sm">Título
              <input className={input} value={form.titulo} onChange={(e) => setField('titulo', e.target.value)} />
            </label>
          </div>

          {tipo === 'tramites' ? (
            <>
              <label className="block text-sm">Resumen
                <textarea className={input} rows={2} value={form.resumen} onChange={(e) => setField('resumen', e.target.value)} />
              </label>
              <label className="block text-sm">Categorías del catálogo (nombres exactos, separados por coma)
                <input className={input} value={form.categorias} onChange={(e) => setField('categorias', e.target.value)} />
              </label>
              <div className="space-y-4">
                {form.requisitos.map((q, i) => (
                  <fieldset key={i} className="rounded-lg border border-gray-200 p-4 space-y-2">
                    <legend className="px-1 text-sm font-semibold text-gray-700">Requisito {i + 1}</legend>
                    <div className="grid sm:grid-cols-3 gap-2">
                      <input className={input} placeholder="id (ej. placa)" value={q.id} onChange={(e) => setRequisito(i, 'id', e.target.value)} />
                      <input className={`${input} sm:col-span-2`} placeholder="Pregunta (ej. ¿Necesita placa?)" value={q.titulo} onChange={(e) => setRequisito(i, 'titulo', e.target.value)} />
                    </div>
                    <textarea className={input} rows={3} placeholder="Respuesta" value={q.respuesta} onChange={(e) => setRequisito(i, 'respuesta', e.target.value)} />
                    <textarea className={input} rows={2} placeholder="Pasos (uno por línea, opcional)" value={q.pasosTexto || ''} onChange={(e) => setRequisito(i, 'pasosTexto', e.target.value)} />
                    <input className={input} placeholder="Por confirmar (opcional)" value={q.pendiente} onChange={(e) => setRequisito(i, 'pendiente', e.target.value)} />
                    <textarea className={`${input} font-mono text-xs`} rows={2} placeholder="Fuentes, una por línea: Nombre | https://... | oficial o prensa" value={q.fuentesTexto || ''} onChange={(e) => setRequisito(i, 'fuentesTexto', e.target.value)} />
                    <button onClick={() => setField('requisitos', form.requisitos.filter((_, j) => j !== i))} className="text-xs font-semibold text-red-600">
                      Quitar requisito
                    </button>
                  </fieldset>
                ))}
                <button onClick={() => setField('requisitos', [...form.requisitos, { ...REQUISITO_VACIO, pasosTexto: '', fuentesTexto: '' }])} className="text-sm font-semibold text-brand">
                  + Agregar requisito
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="block text-sm">Descripción
                <textarea className={input} rows={2} value={form.descripcion} onChange={(e) => setField('descripcion', e.target.value)} />
              </label>
              <label className="block text-sm">Nodo de inicio
                <input className={input} value={form.inicio} onChange={(e) => setField('inicio', e.target.value)} />
              </label>
              <label className="block text-sm">Árbol de preguntas (JSON)
                <textarea className={`${input} font-mono text-xs`} rows={18} spellCheck={false} value={form.nodosTexto} onChange={(e) => setField('nodosTexto', e.target.value)} />
              </label>
              <p className="text-xs text-gray-500">
                Pregunta: <code>{'{ "tipo": "pregunta", "texto", "ayuda"?, "si": "id", "no": "id" }'}</code>. Resultado:{' '}
                <code>{'{ "tipo": "resultado", "nivel": "usuario" | "tienda", "titulo", "causa", "accion": [...], "video"? }'}</code>.
                Un resultado <code>usuario</code> nunca indica abrir la batería, el controlador ni el cargador.
              </p>
            </>
          )}

          <div className="grid sm:grid-cols-3 gap-3 items-end rounded-lg bg-gray-50 p-3">
            <label className="text-sm">Revisado por
              <input className={input} placeholder={tipo === 'tramites' ? 'Nombre o área (Legal)' : 'Servicio técnico'} value={form.revisado_por} onChange={(e) => setField('revisado_por', e.target.value)} />
            </label>
            <label className="text-sm">Fecha de revisión
              <input type="date" className={input} max={hoy()} value={form.revisado_en} onChange={(e) => setField('revisado_en', e.target.value)} />
            </label>
            <label className="flex items-center gap-2 text-sm pb-2">
              <input type="checkbox" checked={form.activo} onChange={(e) => setField('activo', e.target.checked)} />
              Visible en el sitio
            </label>
          </div>

          {errores.length > 0 && (
            <ul role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 list-disc pl-6">
              {errores.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}

          <div className="flex gap-2">
            <button onClick={guardar} className="flex items-center gap-1 px-4 py-2 bg-brand text-white rounded-lg text-sm font-semibold">
              <Check className="w-4 h-4" /> Guardar
            </button>
            <button onClick={() => setEditando(null)} className="flex items-center gap-1 px-4 py-2 border border-gray-200 rounded-lg text-sm">
              <X className="w-4 h-4" /> Cancelar
            </button>
          </div>
        </div>
      ) : loading ? (
        <div className="text-gray-400 text-sm py-8 text-center">Cargando...</div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-100 p-10 text-center text-sm text-gray-500">
          No hay contenido. ¿Se aplicó la migración 20261202150000_guia_contenido.sql?
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-100 divide-y divide-gray-50">
          {items.map((fila) => (
            <div key={fila.slug} className={`flex items-start gap-3 px-4 py-3 ${fila.activo ? '' : 'opacity-60'}`}>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-gray-900">{fila.titulo}</p>
                <p className="text-xs text-gray-500">{TIPOS[tipo].url(fila.slug)}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Revision fila={fila} />
                  {!fila.activo && <span className="text-xs text-gray-500">Oculto</span>}
                </div>
              </div>
              <button onClick={() => actualizar(fila, { activo: !fila.activo })} className="p-1.5 text-gray-500 hover:text-brand" title={fila.activo ? 'Ocultar' : 'Mostrar'}>
                {fila.activo ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              </button>
              <button onClick={() => abrir(fila)} className="p-1.5 text-gray-500 hover:text-brand" title="Editar">
                <Pencil className="w-4 h-4" />
              </button>
              <button onClick={() => eliminar(fila)} className="p-1.5 text-gray-500 hover:text-red-600" title="Eliminar">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
