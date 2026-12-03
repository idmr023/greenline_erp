import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { Plus, Pencil, Trash2, Check, X, Eye, EyeOff } from '../../lib/icons';

// Guía del dueño (Sprint 7 F4): puntos de carga de terceros que se
// muestran en /guia/carga del sitio. La RLS deja escribir solo a
// es_admin_panel(); el sitio oculta los puntos sin verificar en 6 meses.

const hoy = () => new Date().toISOString().slice(0, 10);

const EMPTY_FORM = {
  nombre: '',
  direccion: '',
  distrito: '',
  departamento: 'Lima',
  latitud: '',
  longitud: '',
  horario: '',
  detalle: '',
  fuente_url: '',
  fecha_verificacion: hoy(),
  activo: false,
};

function vence(fecha) {
  const limite = new Date(`${fecha}T12:00:00`);
  limite.setMonth(limite.getMonth() + 6);
  return Math.ceil((limite - new Date()) / 86_400_000);
}

function EstadoVerificacion({ fecha }) {
  const dias = vence(fecha);
  if (dias <= 0) return <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Vencido: no se ve en el sitio</span>;
  if (dias <= 30) return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Vence en {dias} días</span>;
  return <span className="text-xs text-gray-500">Verificado el {fecha}</span>;
}

export default function AdminPuntosCarga() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    const { data, error } = await supabase
      .from('puntos_carga')
      .select('*')
      .order('departamento')
      .order('distrito')
      .order('nombre');
    if (error) alert(`No se pudieron leer los puntos de carga: ${error.message}`);
    setItems(data || []);
    setLoading(false);
  }

  const openNew = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, fecha_verificacion: hoy() });
    setFormOpen(true);
  };

  const openEdit = (p) => {
    setEditingId(p.id);
    setForm({
      nombre: p.nombre,
      direccion: p.direccion,
      distrito: p.distrito,
      departamento: p.departamento,
      latitud: String(p.latitud),
      longitud: String(p.longitud),
      horario: p.horario || '',
      detalle: p.detalle || '',
      fuente_url: p.fuente_url || '',
      fecha_verificacion: p.fecha_verificacion,
      activo: p.activo,
    });
    setFormOpen(true);
  };

  const handleSave = async () => {
    const latitud = Number(form.latitud);
    const longitud = Number(form.longitud);
    if (!form.nombre.trim() || !form.direccion.trim() || !form.distrito.trim()) {
      return alert('Nombre, dirección y distrito son obligatorios');
    }
    if (!Number.isFinite(latitud) || !Number.isFinite(longitud) || latitud < -19 || latitud > 0 || longitud < -82 || longitud > -68) {
      return alert('Latitud y longitud deben estar dentro del Perú (ej. -12.12 y -77.03)');
    }
    if (form.fuente_url.trim() && !form.fuente_url.trim().startsWith('https://')) {
      return alert('La fuente debe empezar con https://');
    }

    const payload = {
      nombre: form.nombre.trim(),
      direccion: form.direccion.trim(),
      distrito: form.distrito.trim(),
      departamento: form.departamento.trim() || 'Lima',
      latitud,
      longitud,
      horario: form.horario.trim() || null,
      detalle: form.detalle.trim() || null,
      fuente_url: form.fuente_url.trim() || null,
      fecha_verificacion: form.fecha_verificacion,
      activo: form.activo,
    };

    const { error } = editingId
      ? await supabase.from('puntos_carga').update(payload).eq('id', editingId)
      : await supabase.from('puntos_carga').insert(payload);
    if (error) return alert(error.message);

    setFormOpen(false);
    load();
  };

  const actualizar = async (p, cambios) => {
    const { error } = await supabase.from('puntos_carga').update(cambios).eq('id', p.id);
    if (error) return alert(error.message);
    load();
  };

  const handleDelete = async (p) => {
    if (!confirm(`¿Eliminar el punto de carga "${p.nombre}"?`)) return;
    const { error } = await supabase.from('puntos_carga').delete().eq('id', p.id);
    if (error) return alert(error.message);
    load();
  };

  const setField = (field, value) => setForm((f) => ({ ...f, [field]: value }));
  const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none';

  return (
    <div className="p-8 max-w-4xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Puntos de carga</h1>
          <p className="text-sm text-gray-500 mt-1">
            Lugares de terceros que se muestran en /guia/carga. Solo se ven los activos verificados en los últimos 6 meses.
          </p>
        </div>
        <button
          onClick={openNew}
          className="flex items-center gap-2 px-4 py-2 bg-brand text-white rounded-lg text-sm font-semibold hover:bg-brand-dark transition-colors"
        >
          <Plus className="w-4 h-4" />
          Nuevo punto
        </button>
      </div>

      {formOpen && (
        <div className="mb-6 bg-white rounded-xl border border-gray-200 p-5 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-sm">Nombre del lugar
              <input className={input} value={form.nombre} onChange={(e) => setField('nombre', e.target.value)} />
            </label>
            <label className="text-sm">Dirección
              <input className={input} value={form.direccion} onChange={(e) => setField('direccion', e.target.value)} />
            </label>
            <label className="text-sm">Distrito
              <input className={input} value={form.distrito} onChange={(e) => setField('distrito', e.target.value)} />
            </label>
            <label className="text-sm">Departamento
              <input className={input} value={form.departamento} onChange={(e) => setField('departamento', e.target.value)} />
            </label>
            <label className="text-sm">Latitud
              <input className={input} inputMode="decimal" placeholder="-12.12" value={form.latitud} onChange={(e) => setField('latitud', e.target.value)} />
            </label>
            <label className="text-sm">Longitud
              <input className={input} inputMode="decimal" placeholder="-77.03" value={form.longitud} onChange={(e) => setField('longitud', e.target.value)} />
            </label>
            <label className="text-sm">Horario
              <input className={input} placeholder="Lun-Sáb 9:00-18:00" value={form.horario} onChange={(e) => setField('horario', e.target.value)} />
            </label>
            <label className="text-sm">Fecha de verificación
              <input type="date" className={input} max={hoy()} value={form.fecha_verificacion} onChange={(e) => setField('fecha_verificacion', e.target.value)} />
            </label>
          </div>
          <label className="block text-sm">Detalle (qué se puede cargar, costo, condiciones)
            <textarea className={input} rows={2} maxLength={300} value={form.detalle} onChange={(e) => setField('detalle', e.target.value)} />
          </label>
          <label className="block text-sm">Fuente (opcional, https://)
            <input className={input} value={form.fuente_url} onChange={(e) => setField('fuente_url', e.target.value)} />
          </label>
          <p className="text-xs text-gray-500">Sin datos personales: no anotes teléfonos ni nombres de contacto.</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.activo} onChange={(e) => setField('activo', e.target.checked)} />
            Publicar en el sitio
          </label>
          <div className="flex gap-2 pt-2">
            <button onClick={handleSave} className="flex items-center gap-1 px-4 py-2 bg-brand text-white rounded-lg text-sm font-semibold">
              <Check className="w-4 h-4" /> Guardar
            </button>
            <button onClick={() => setFormOpen(false)} className="flex items-center gap-1 px-4 py-2 border border-gray-200 rounded-lg text-sm">
              <X className="w-4 h-4" /> Cancelar
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-gray-400 text-sm py-8 text-center">Cargando...</div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-100 p-10 text-center text-sm text-gray-500">
          No hay puntos de carga todavía.
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-100 divide-y divide-gray-50">
          {items.map((p) => (
            <div key={p.id} className={`flex items-start gap-3 px-4 py-3 ${p.activo ? '' : 'opacity-60'}`}>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-gray-900">{p.nombre}</p>
                <p className="text-sm text-gray-600">{p.direccion}, {p.distrito} ({p.departamento})</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <EstadoVerificacion fecha={p.fecha_verificacion} />
                  {!p.activo && <span className="text-xs text-gray-500">No publicado</span>}
                </div>
              </div>
              <button
                onClick={() => actualizar(p, { fecha_verificacion: hoy() })}
                className="shrink-0 rounded-lg border border-gray-200 px-2 py-1 text-xs font-semibold text-gray-700 hover:border-brand"
                title="Confirmaste hoy que el lugar sigue funcionando"
              >
                Verificado hoy
              </button>
              <button onClick={() => actualizar(p, { activo: !p.activo })} className="p-1.5 text-gray-500 hover:text-brand" title={p.activo ? 'Ocultar' : 'Publicar'}>
                {p.activo ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              </button>
              <button onClick={() => openEdit(p)} className="p-1.5 text-gray-500 hover:text-brand" title="Editar">
                <Pencil className="w-4 h-4" />
              </button>
              <button onClick={() => handleDelete(p)} className="p-1.5 text-gray-500 hover:text-red-600" title="Eliminar">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
