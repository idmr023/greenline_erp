import { useCallback, useEffect, useState } from 'react';
import { useAbility } from '@casl/react';
import { useAuth } from '../../contexts/AuthContext';
import { operacionesAPI } from '../../lib/api';
import { hoyLima } from '../../lib/decisiones';
import { Loader2, Mail, Phone, RefreshCw } from '../../lib/icons';

// Bandeja unificada de leads: formulario de contacto, citas, pedidos en
// curso y altas "Avísame". Muestra datos de contacto: solo leads:read (ADMIN y
// DESARROLLADOR_WEB). Cambiar estado o responsable exige leads:write y
// queda auditado en el backend.

const TIPOS = [
  { id: '', label: 'Todos' },
  { id: 'contacto', label: 'Contactos' },
  { id: 'cita', label: 'Citas' },
  { id: 'pedido', label: 'Pedidos en curso' },
  { id: 'avisame', label: 'Avísame' },
];

const ESTADOS = {
  nuevo: { label: 'Nuevo', clase: 'bg-blue-100 text-blue-800' },
  contactado: { label: 'Contactado', clase: 'bg-indigo-100 text-indigo-800' },
  en_seguimiento: { label: 'En seguimiento', clase: 'bg-amber-100 text-amber-800' },
  ganado: { label: 'Ganado', clase: 'bg-green-100 text-green-800' },
  perdido: { label: 'Perdido', clase: 'bg-red-100 text-red-800' },
  descartado: { label: 'Descartado', clase: 'bg-gray-100 text-gray-600' },
};

const ETIQUETA_TIPO = { contacto: 'Contacto', cita: 'Cita', pedido: 'Pedido', avisame: 'Avísame' };

const restarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const fechaCorta = (iso) => new Date(iso).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export default function AdminLeads() {
  const { accessToken } = useAuth();
  const ability = useAbility();
  const puedeEditar = ability.can('write', 'leads');
  const [filtros, setFiltros] = useState(() => ({ tipo: '', estado: '', responsableId: '', desde: restarDias(hoyLima(), 29), hasta: hoyLima() }));
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState('');

  const cargar = useCallback(() => {
    setCargando(true);
    setError('');
    operacionesAPI.leads(accessToken, filtros)
      .then(setDatos)
      .catch((err) => setError(err?.error || 'No se pudo cargar la bandeja.'))
      .finally(() => setCargando(false));
  }, [accessToken, filtros]);

  useEffect(() => { cargar(); }, [cargar]);

  const cambiar = (campo) => (e) => setFiltros((f) => ({ ...f, [campo]: e.target.value }));

  const actualizar = async (lead, cambios) => {
    const clave = `${lead.tipo}:${lead.id}`;
    setGuardando(clave);
    try {
      const r = await operacionesAPI.actualizarLead(accessToken, lead.tipo, lead.id, cambios);
      setDatos((d) => ({
        ...d,
        leads: d.leads.map((l) => (l.tipo === lead.tipo && l.id === lead.id
          ? { ...l, estado: r.estado, responsableId: r.responsableId, notas: r.notas, responsable: d.responsables.find((p) => p.id === r.responsableId)?.nombre || null }
          : l)),
      }));
    } catch (err) {
      setError(err?.error || 'No se pudo actualizar el lead.');
    } finally {
      setGuardando('');
    }
  };

  const editarNotas = (lead) => {
    const notas = window.prompt('Notas del seguimiento (máx. 500 caracteres)', lead.notas || '');
    if (notas !== null) actualizar(lead, { notas: notas.trim() || null });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Bandeja de leads</h2>
          <p className="text-sm text-gray-500">Contactos, citas, pedidos en curso y altas "Avísame" en una sola lista. Datos personales: uso interno.</p>
        </div>
        <button type="button" onClick={cargar} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-semibold text-gray-600 hover:bg-gray-50">
          <RefreshCw className="h-4 w-4" /> Actualizar
        </button>
      </div>

      <div className="flex flex-wrap gap-2 rounded-xl border border-gray-100 bg-white p-3 shadow-sm">
        <select value={filtros.tipo} onChange={cambiar('tipo')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
          {TIPOS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
        <select value={filtros.estado} onChange={cambiar('estado')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
          <option value="">Todos los estados</option>
          {Object.entries(ESTADOS).map(([id, e]) => <option key={id} value={id}>{e.label}</option>)}
        </select>
        <select value={filtros.responsableId} onChange={cambiar('responsableId')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
          <option value="">Cualquier responsable</option>
          <option value="sin">Sin responsable</option>
          {(datos?.responsables || []).map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
        </select>
        <label className="flex items-center gap-1 text-sm text-gray-600">Desde
          <input type="date" value={filtros.desde} onChange={cambiar('desde')} className="rounded-lg border border-gray-200 px-2 py-1 text-sm" />
        </label>
        <label className="flex items-center gap-1 text-sm text-gray-600">Hasta
          <input type="date" value={filtros.hasta} onChange={cambiar('hasta')} className="rounded-lg border border-gray-200 px-2 py-1 text-sm" />
        </label>
      </div>

      {datos && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(datos.porEstado).map(([id, n]) => (
            <button key={id} type="button" onClick={() => setFiltros((f) => ({ ...f, estado: f.estado === id ? '' : id }))} className={`rounded-full px-3 py-1 text-xs font-semibold ${ESTADOS[id]?.clase || ''} ${filtros.estado === id ? 'ring-2 ring-brand' : ''}`}>
              {ESTADOS[id]?.label || id}: {n}
            </button>
          ))}
        </div>
      )}

      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {datos && !datos.seguimientoActivado && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">El seguimiento aún no está activado (falta la migración): los estados no se pueden guardar.</p>
      )}

      {cargando ? (
        <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-brand" /></div>
      ) : datos && !datos.leads.length ? (
        <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500">No hay leads con esos filtros.</p>
      ) : datos && (
        <div className="overflow-x-auto rounded-xl border border-gray-100 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase text-gray-500">
                <th className="px-3 py-2">Fecha</th><th className="px-3">Tipo</th><th className="px-3">Canal</th>
                <th className="px-3">Cliente</th><th className="px-3">Detalle</th><th className="px-3">Estado</th><th className="px-3">Responsable</th>
              </tr>
            </thead>
            <tbody>
              {datos.leads.map((l) => {
                const clave = `${l.tipo}:${l.id}`;
                const ocupado = guardando === clave;
                return (
                  <tr key={clave} className="border-b align-top last:border-0">
                    <td className="whitespace-nowrap px-3 py-2 text-gray-600">{fechaCorta(l.fecha)}</td>
                    <td className="px-3"><span className="font-semibold">{ETIQUETA_TIPO[l.tipo]}</span><p className="text-xs text-gray-400">{l.estadoOrigen}</p></td>
                    <td className="px-3 text-xs text-gray-600">{l.canal}{l.tienda && <p className="text-gray-400">{l.tienda}</p>}</td>
                    <td className="px-3">
                      <p className="font-medium text-gray-900">{l.nombre || '-'}</p>
                      {l.telefono && <a href={`tel:${l.telefono}`} className="flex items-center gap-1 text-xs text-brand"><Phone className="h-3 w-3" />{l.telefono}</a>}
                      {l.email && <a href={`mailto:${l.email}`} className="flex items-center gap-1 text-xs text-brand"><Mail className="h-3 w-3" />{l.email}</a>}
                    </td>
                    <td className="max-w-xs px-3 text-xs text-gray-600">
                      {l.detalle || '-'}
                      {l.notas && <p className="mt-1 italic text-gray-500">Nota: {l.notas}</p>}
                      {puedeEditar && datos.seguimientoActivado && (
                        <button type="button" onClick={() => editarNotas(l)} className="mt-1 block text-brand hover:underline">{l.notas ? 'Editar nota' : 'Agregar nota'}</button>
                      )}
                    </td>
                    <td className="px-3">
                      {puedeEditar && datos.seguimientoActivado ? (
                        <select value={l.estado} disabled={ocupado} onChange={(e) => actualizar(l, { estado: e.target.value })} className={`rounded-full border-0 px-2 py-1 text-xs font-semibold ${ESTADOS[l.estado]?.clase || ''}`}>
                          {Object.entries(ESTADOS).map(([id, e]) => <option key={id} value={id}>{e.label}</option>)}
                        </select>
                      ) : (
                        <span className={`rounded-full px-2 py-1 text-xs font-semibold ${ESTADOS[l.estado]?.clase || ''}`}>{ESTADOS[l.estado]?.label || l.estado}</span>
                      )}
                    </td>
                    <td className="px-3">
                      {puedeEditar && datos.seguimientoActivado ? (
                        <select value={l.responsableId || ''} disabled={ocupado} onChange={(e) => actualizar(l, { responsableId: e.target.value || null })} className="rounded-lg border border-gray-200 px-2 py-1 text-xs">
                          <option value="">Sin asignar</option>
                          {datos.responsables.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
                        </select>
                      ) : (
                        <span className="text-xs text-gray-600">{l.responsable || 'Sin asignar'}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {datos.leads.length >= 500 && <p className="p-3 text-xs text-gray-500">Se muestran los 500 más recientes: acota las fechas.</p>}
        </div>
      )}
    </div>
  );
}
