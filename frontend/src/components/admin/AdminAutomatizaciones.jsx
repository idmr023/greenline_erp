import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { automatizacionesAPI } from '../../lib/api';
import { Loader2, RefreshCw } from '../../lib/icons';

// Historial de automatizaciones (Sprint 6): cada webhook de n8n y cada alerta
// de Telegram deja una fila en automatizacion_ejecucion (idempotente por
// eventId). Solo automatizaciones:read (ADMIN y DESARROLLADOR_WEB).

const ESTADOS = {
  en_curso: { label: 'En curso', clase: 'bg-blue-100 text-blue-800' },
  ok: { label: 'OK', clase: 'bg-green-100 text-green-800' },
  error: { label: 'Error', clase: 'bg-red-100 text-red-800' },
};

const fechaHora = (v) => new Date(v).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function AdminAutomatizaciones() {
  const { accessToken } = useAuth();
  const [filtros, setFiltros] = useState({ workflow: '', estado: '', limite: 50 });
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');

  const cargar = useCallback(() => {
    setCargando(true);
    setError('');
    automatizacionesAPI.ejecuciones(accessToken, filtros)
      .then(setDatos)
      .catch((err) => setError(err?.error || 'No se pudo cargar el historial.'))
      .finally(() => setCargando(false));
  }, [accessToken, filtros]);

  useEffect(() => { cargar(); }, [cargar]);

  const cambiar = (campo) => (e) => setFiltros((f) => ({ ...f, [campo]: e.target.value }));
  const ejecuciones = datos?.ejecuciones || [];
  const workflows = [...new Set(ejecuciones.map((e) => e.workflow))].sort();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Automatizaciones</h2>
          <p className="text-sm text-gray-500">Webhooks de n8n y alertas de Telegram: estado, intentos y errores.</p>
        </div>
        <button type="button" onClick={cargar} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-semibold text-gray-600 hover:bg-gray-50">
          <RefreshCw className="h-4 w-4" /> Actualizar
        </button>
      </div>

      <div className="flex flex-wrap gap-2 rounded-xl border border-gray-100 bg-white p-3 shadow-sm">
        <input
          list="automatizaciones-workflows"
          value={filtros.workflow}
          onChange={cambiar('workflow')}
          placeholder="Workflow"
          maxLength={80}
          className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm"
        />
        <datalist id="automatizaciones-workflows">
          {workflows.map((w) => <option key={w} value={w} />)}
        </datalist>
        <select value={filtros.estado} onChange={cambiar('estado')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
          <option value="">Todos los estados</option>
          {Object.entries(ESTADOS).map(([id, e]) => <option key={id} value={id}>{e.label}</option>)}
        </select>
        <select value={filtros.limite} onChange={cambiar('limite')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
          {[50, 100, 200].map((n) => <option key={n} value={n}>Últimas {n}</option>)}
        </select>
      </div>

      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {cargando && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando...</p>}

      {!cargando && datos && !datos.activado && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">El módulo aún no está activado: falta aplicar la migración de Sprint 6 en el backend.</p>
      )}

      {!cargando && datos?.activado && (
        <div className="overflow-x-auto rounded-xl border border-gray-100 bg-white shadow-sm">
          {ejecuciones.length === 0 ? <p className="p-4 text-sm text-gray-500">Sin ejecuciones registradas.</p> : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-gray-500">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Workflow</th>
                  <th className="px-3 py-2">Evento</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="px-3 py-2 text-right">Intentos</th>
                  <th className="px-3 py-2 text-right">Duración</th>
                  <th className="px-3 py-2">Error</th>
                </tr>
              </thead>
              <tbody>
                {ejecuciones.map((e) => (
                  <tr key={e.id} className="border-t border-gray-50 align-top">
                    <td className="whitespace-nowrap px-3 py-2">{fechaHora(e.creadoEn)}</td>
                    <td className="px-3 py-2 font-medium">{e.workflow}</td>
                    <td className="max-w-[12rem] truncate px-3 py-2 text-gray-500" title={e.eventId}>{e.eventId}</td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ESTADOS[e.estado]?.clase || 'bg-gray-100 text-gray-600'}`}>{ESTADOS[e.estado]?.label || e.estado}</span></td>
                    <td className="px-3 py-2 text-right">{e.intentos}</td>
                    <td className="px-3 py-2 text-right">{e.duracionMs != null ? `${e.duracionMs} ms` : '-'}</td>
                    <td className="max-w-[20rem] px-3 py-2 text-red-700">{e.error || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
