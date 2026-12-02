import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { automatizacionesAPI } from '../../lib/api';
import { hoyLima } from '../../lib/decisiones';
import { AlertTriangle, ExternalLink, Loader2, RefreshCw } from '../../lib/icons';

// Reputación (Sprint 6): menciones de TikTok, Google Maps y otras fuentes que
// n8n envía a /api/automatizaciones/webhook. Sentimiento de -5 a 5 ponderado
// por engagement. Solo reputacion:read (ADMIN y DESARROLLADOR_WEB).

const FUENTES = [
  { id: '', label: 'Todas las fuentes' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'google_maps', label: 'Google Maps' },
  { id: 'reclamacion', label: 'Reclamaciones' },
  { id: 'contacto', label: 'Contacto' },
  { id: 'asistente', label: 'Asistente' },
  { id: 'encuesta', label: 'Encuesta' },
];
const ETIQUETA_FUENTE = Object.fromEntries(FUENTES.filter((f) => f.id).map((f) => [f.id, f.label]));

const restarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const fecha = (v) => new Date(v).toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric' });

function Sentimiento({ valor }) {
  if (valor == null) return <span className="text-gray-400">-</span>;
  const clase = valor >= 1 ? 'text-green-700' : valor <= -1 ? 'text-red-700' : 'text-gray-700';
  return <span className={`font-semibold ${clase}`}>{valor > 0 ? '+' : ''}{valor}</span>;
}

function TablaGrupo({ titulo, filas, clave, etiqueta }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
      <h3 className="mb-2 font-semibold text-gray-900">{titulo}</h3>
      {filas.length === 0 ? <p className="text-sm text-gray-500">Sin datos en el periodo.</p> : (
        <table className="w-full text-sm">
          <thead className="text-left text-gray-500">
            <tr><th className="py-1">Nombre</th><th className="py-1 text-right">Menciones</th><th className="py-1 text-right">Engagement</th><th className="py-1 text-right">Sentimiento</th></tr>
          </thead>
          <tbody>
            {filas.map((g) => (
              <tr key={g[clave]} className="border-t border-gray-50">
                <td className="py-1">{etiqueta(g)}</td>
                <td className="py-1 text-right">{g.menciones}</td>
                <td className="py-1 text-right">{g.engagement}</td>
                <td className="py-1 text-right"><Sentimiento valor={g.sentimiento} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function AdminReputacion() {
  const { accessToken } = useAuth();
  const [filtros, setFiltros] = useState(() => ({ fuente: '', desde: restarDias(hoyLima(), 90), hasta: hoyLima() }));
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');

  const cargar = useCallback(() => {
    setCargando(true);
    setError('');
    automatizacionesAPI.reputacion(accessToken, filtros)
      .then(setDatos)
      .catch((err) => setError(err?.error || 'No se pudo cargar la reputación.'))
      .finally(() => setCargando(false));
  }, [accessToken, filtros]);

  useEffect(() => { cargar(); }, [cargar]);

  const cambiar = (campo) => (e) => setFiltros((f) => ({ ...f, [campo]: e.target.value }));
  const alertas = (datos?.serie || []).filter((s) => s.alerta);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Reputación</h2>
          <p className="text-sm text-gray-500">Menciones en redes y reseñas. Sentimiento de -5 a +5, ponderado por engagement.</p>
        </div>
        <button type="button" onClick={cargar} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-semibold text-gray-600 hover:bg-gray-50">
          <RefreshCw className="h-4 w-4" /> Actualizar
        </button>
      </div>

      <div className="flex flex-wrap gap-2 rounded-xl border border-gray-100 bg-white p-3 shadow-sm">
        <select value={filtros.fuente} onChange={cambiar('fuente')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
          {FUENTES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
        <label className="flex items-center gap-1 text-sm text-gray-600">Desde
          <input type="date" value={filtros.desde} onChange={cambiar('desde')} className="rounded-lg border border-gray-200 px-2 py-1 text-sm" />
        </label>
        <label className="flex items-center gap-1 text-sm text-gray-600">Hasta
          <input type="date" value={filtros.hasta} onChange={cambiar('hasta')} className="rounded-lg border border-gray-200 px-2 py-1 text-sm" />
        </label>
      </div>

      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {cargando && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando...</p>}

      {!cargando && datos && !datos.activado && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">El módulo aún no está activado: falta aplicar la migración de Sprint 6 en el backend.</p>
      )}

      {!cargando && datos?.activado && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm"><div className="text-2xl font-bold">{datos.total}</div><div className="text-sm text-gray-500">menciones</div></div>
            <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm"><div className="text-2xl font-bold">{alertas.length}</div><div className="text-sm text-gray-500">semanas con caída</div></div>
            <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm"><div className="text-2xl font-bold">{datos.virales.length}</div><div className="text-sm text-gray-500">negativas virales</div></div>
          </div>
          {datos.truncado && <p className="text-sm text-amber-700">El periodo tiene demasiadas menciones: el resumen usa las primeras 50 000. Acorta el rango.</p>}

          <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
            <h3 className="mb-2 font-semibold text-gray-900">Por semana</h3>
            {datos.serie.length === 0 ? <p className="text-sm text-gray-500">Sin menciones en el periodo.</p> : (
              <table className="w-full text-sm">
                <thead className="text-left text-gray-500">
                  <tr><th className="py-1">Semana (lunes)</th><th className="py-1 text-right">Menciones</th><th className="py-1 text-right">Engagement</th><th className="py-1 text-right">Sentimiento</th><th className="py-1 text-right">Media 4 sem.</th><th className="py-1" /></tr>
                </thead>
                <tbody>
                  {datos.serie.map((s) => (
                    <tr key={s.semana} className="border-t border-gray-50">
                      <td className="py-1">{s.semana}</td>
                      <td className="py-1 text-right">{s.menciones}</td>
                      <td className="py-1 text-right">{s.engagement}</td>
                      <td className="py-1 text-right"><Sentimiento valor={s.sentimiento} /></td>
                      <td className="py-1 text-right"><Sentimiento valor={s.mediaMovil} /></td>
                      <td className="py-1 text-right">{s.alerta && <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700"><AlertTriangle className="h-3.5 w-3.5" /> Caída</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <TablaGrupo titulo="Por fuente" filas={datos.porFuente} clave="fuente" etiqueta={(g) => ETIQUETA_FUENTE[g.fuente] || g.fuente} />
            <TablaGrupo titulo="Por tienda" filas={datos.porTienda} clave="tiendaId" etiqueta={(g) => g.tienda || 'Tienda sin nombre'} />
            <TablaGrupo titulo="Por modelo" filas={datos.porProducto} clave="productoSlug" etiqueta={(g) => g.productoSlug} />
          </div>

          <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
            <h3 className="mb-2 font-semibold text-gray-900">Negativas con más alcance</h3>
            {datos.virales.length === 0 ? <p className="text-sm text-gray-500">Ninguna en el periodo.</p> : (
              <ul className="space-y-3">
                {datos.virales.map((v, i) => (
                  <li key={`${v.fecha}-${i}`} className="border-t border-gray-50 pt-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2 text-gray-500">
                      <span>{fecha(v.fecha)}</span>
                      <span>{ETIQUETA_FUENTE[v.fuente] || v.fuente}</span>
                      {v.tienda && <span>{v.tienda}</span>}
                      <span>Engagement {v.engagement}</span>
                      <Sentimiento valor={v.sentimiento} />
                      {v.url && <a href={v.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand hover:underline">Ver <ExternalLink className="h-3.5 w-3.5" /></a>}
                    </div>
                    <p className="mt-1 text-gray-800">{v.texto}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
