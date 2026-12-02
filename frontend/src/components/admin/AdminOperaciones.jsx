import { useCallback, useEffect, useState } from 'react';
import { useAbility } from '@casl/react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { operacionesAPI } from '../../lib/api';
import { hoyLima } from '../../lib/decisiones';
import {
  AlertTriangle, Award, Clipboard, Save, Clock, FileText, Loader2, RefreshCw, Warehouse,
} from '../../lib/icons';

// Operación diaria: alertas de quiebre de stock, plazos del Libro de
// Reclamaciones, ranking semanal de tiendas y checklist de apertura/cierre.
// Cada pestaña aparece solo con su permiso; el backend repite la verificación
// (/api/operaciones/*) y limita por tienda a los roles de tienda.

function Seccion({ titulo, fuente, accion, children }) {
  return (
    <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-gray-900">{titulo}</h3>
          {fuente && <p className="text-[11px] text-gray-400">{fuente}</p>}
        </div>
        {accion}
      </div>
      {children}
    </section>
  );
}

function Tarjeta({ titulo, valor, tono = 'gris' }) {
  const tonos = {
    gris: 'border-gray-100 bg-white text-gray-900',
    rojo: 'border-red-200 bg-red-50 text-red-700',
    ambar: 'border-amber-200 bg-amber-50 text-amber-700',
    verde: 'border-green-200 bg-green-50 text-green-700',
  };
  return (
    <div className={`rounded-xl border p-4 shadow-sm ${tonos[tono]}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{titulo}</p>
      <p className="mt-1 text-2xl font-bold">{valor}</p>
    </div>
  );
}

function Estado({ cargando, error, vacio, children }) {
  if (cargando) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-brand" /></div>;
  if (error) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (vacio) return <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500">{vacio}</p>;
  return children;
}

function useCarga(cargar, deps) {
  const [estado, setEstado] = useState({ cargando: true, error: '', datos: null });
  const recargar = useCallback(() => {
    setEstado((e) => ({ ...e, cargando: true, error: '' }));
    cargar()
      .then((datos) => setEstado({ cargando: false, error: '', datos }))
      .catch((err) => setEstado({ cargando: false, error: err?.error || err?.message || 'No se pudo cargar.', datos: null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { recargar(); }, [recargar]);
  return { ...estado, recargar };
}

const BotonRecargar = ({ onClick }) => (
  <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50">
    <RefreshCw className="h-3.5 w-3.5" /> Actualizar
  </button>
);

function SelectorTienda({ tiendas, valor, onChange, todas = true }) {
  return (
    <select value={valor} onChange={(e) => onChange(e.target.value)} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
      {todas && <option value="">Todas las tiendas</option>}
      {!todas && <option value="">Elige la tienda</option>}
      {tiendas.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>
  );
}

// ------------------------------------------------------------
// Alertas de stock
// ------------------------------------------------------------
function AlertasStock({ token, tiendas, tiendaFija }) {
  const [tiendaId, setTiendaId] = useState('');
  const [umbral, setUmbral] = useState(7);
  const { cargando, error, datos, recargar } = useCarga(
    () => operacionesAPI.alertasStock(token, { tiendaId: tiendaFija || tiendaId, umbralDias: umbral }),
    [token, tiendaId, umbral, tiendaFija],
  );
  return (
    <Seccion
      titulo="Alertas de quiebre de stock"
      fuente={datos?.calculadoEn ? `Pronóstico del ${datos.calculadoEn}. Cobertura = stock de la tienda / demanda diaria del color.` : 'Pronóstico de demanda (stock_pronostico) y stock por color.'}
      accion={(
        <div className="flex flex-wrap items-center gap-2">
          {!tiendaFija && <SelectorTienda tiendas={tiendas} valor={tiendaId} onChange={setTiendaId} />}
          <select value={umbral} onChange={(e) => setUmbral(Number(e.target.value))} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
            {[3, 7, 15, 30].map((d) => <option key={d} value={d}>Menos de {d} días</option>)}
          </select>
          <BotonRecargar onClick={recargar} />
        </div>
      )}
    >
      <Estado
        cargando={cargando}
        error={error}
        vacio={datos && !datos.activado ? 'El pronóstico de stock aún no está activado.' : datos && !datos.alertas.length ? 'Sin alertas: todo con cobertura suficiente.' : ''}
      >
        {datos && (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Tarjeta titulo="Críticas (3 días o menos)" valor={datos.alertas.filter((a) => a.nivel === 'critico').length} tono="rojo" />
              <Tarjeta titulo="Bajas" valor={datos.alertas.filter((a) => a.nivel === 'bajo').length} tono="ambar" />
              <Tarjeta titulo="Tiendas afectadas" valor={datos.resumen.length} />
              <Tarjeta titulo="Se cubren con el almacén" valor={datos.alertas.filter((a) => a.almacen > 0).length} tono="verde" />
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-gray-500">
                    <th className="py-2 pr-3">Tienda</th><th className="pr-3">Modelo</th><th className="pr-3">Color</th>
                    <th className="pr-3 text-right">Stock</th><th className="pr-3 text-right">Días</th><th>Sugerencia</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.alertas.map((a) => (
                    <tr key={`${a.tiendaId}-${a.productoId}-${a.colorId}`} className={`border-b last:border-0 ${a.nivel === 'critico' ? 'bg-red-50/60' : ''}`}>
                      <td className="py-2 pr-3">{a.tienda}</td>
                      <td className="pr-3 font-medium">{a.producto}</td>
                      <td className="pr-3">{a.color}</td>
                      <td className="pr-3 text-right">{a.stockTienda}</td>
                      <td className={`pr-3 text-right font-semibold ${a.nivel === 'critico' ? 'text-red-700' : 'text-amber-700'}`}>{a.diasCobertura}</td>
                      <td className={a.almacen > 0 ? 'text-green-700' : 'text-gray-500'}>{a.sugerencia}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Estado>
    </Seccion>
  );
}

// ------------------------------------------------------------
// Reclamaciones: semáforo con cuenta regresiva
// ------------------------------------------------------------
const COLOR_SEMAFORO = { verde: 'bg-green-100 text-green-800', ambar: 'bg-amber-100 text-amber-800', rojo: 'bg-red-100 text-red-800' };

function Reclamaciones({ token }) {
  const { cargando, error, datos, recargar } = useCarga(() => operacionesAPI.reclamaciones(token), [token]);
  return (
    <Seccion
      titulo="Libro de Reclamaciones: plazo de respuesta"
      fuente="15 días hábiles (lunes a viernes sin feriados de Perú). Se avisa por correo a 3 días hábiles y al vencer."
      accion={<BotonRecargar onClick={recargar} />}
    >
      <Estado cargando={cargando} error={error} vacio={datos && !datos.reclamaciones.length ? 'No hay reclamaciones abiertas.' : ''}>
        {datos && (
          <>
            <div className="mb-4 grid grid-cols-3 gap-3">
              <Tarjeta titulo="Vencidas" valor={datos.semaforo.rojo} tono="rojo" />
              <Tarjeta titulo="Por vencer (10 a 15 días)" valor={datos.semaforo.ambar} tono="ambar" />
              <Tarjeta titulo="Al día" valor={datos.semaforo.verde} tono="verde" />
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-gray-500">
                    <th className="py-2 pr-3">Correlativo</th><th className="pr-3">Tipo</th><th className="pr-3">Área</th>
                    <th className="pr-3">Tienda / distribuidor</th><th className="pr-3">Registrada</th><th className="pr-3">Vence</th><th className="text-right">Quedan</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.reclamaciones.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="py-2 pr-3 font-mono text-xs">{r.correlativo}</td>
                      <td className="pr-3">{r.tipo || '-'}</td>
                      <td className="pr-3">{r.area || '-'}</td>
                      <td className="pr-3">{r.entidad || '-'}</td>
                      <td className="pr-3">{r.registrado}</td>
                      <td className="pr-3">{r.fechaLimite}</td>
                      <td className="text-right">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${COLOR_SEMAFORO[r.semaforo]}`}>
                          {r.diasRestantes > 0 ? `${r.diasRestantes} días hábiles` : r.diasRestantes === 0 ? 'Vence hoy' : `Vencida hace ${-r.diasRestantes}`}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Estado>
    </Seccion>
  );
}

// ------------------------------------------------------------
// Ranking semanal de tiendas
// ------------------------------------------------------------
const restarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

function Ranking({ token }) {
  const [semana, setSemana] = useState(() => hoyLima());
  const { cargando, error, datos, recargar } = useCarga(() => operacionesAPI.ranking(token, { semana }), [token, semana]);
  return (
    <Seccion
      titulo={datos ? `Ranking de tiendas: semana del ${datos.semana.desde} al ${datos.semana.hasta}` : 'Ranking de tiendas'}
      fuente="Puntaje: pedido +1, cita atendida +1, reclamo resuelto en plazo +2, fuera de plazo -3. Solo agregados."
      accion={(
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setSemana((s) => restarDias(s, 7))} className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50">Semana anterior</button>
          <button type="button" onClick={() => setSemana(hoyLima())} className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50">Esta semana</button>
          <BotonRecargar onClick={recargar} />
        </div>
      )}
    >
      <Estado cargando={cargando} error={error} vacio={datos && !datos.ranking.length ? 'No hay tiendas activas.' : ''}>
        {datos && (
          <ol className="space-y-2">
            {datos.ranking.map((t) => (
              <li key={t.tiendaId} className={`flex flex-wrap items-center gap-3 rounded-lg border p-3 ${t.puesto === 1 && t.puntaje > 0 ? 'border-green-200 bg-green-50' : 'border-gray-100'}`}>
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-sm font-bold text-white">{t.puesto}</span>
                <div className="min-w-[140px] flex-1">
                  <p className="font-semibold text-gray-900">{t.tienda}</p>
                  <p className="text-xs text-gray-500">
                    {t.pedidos} pedidos ({t.entregados} entregados) · {t.citasAtendidas} citas atendidas · {t.reclamosATiempo} reclamos en plazo
                    {t.reclamosFueraDePlazo > 0 && <span className="text-red-600"> · {t.reclamosFueraDePlazo} fuera de plazo</span>}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {t.insignias.map((i) => (
                    <span key={i.id} className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                      <Award className="h-3 w-3" /> {i.texto}
                    </span>
                  ))}
                </div>
                <span className="text-lg font-bold text-gray-900">{t.puntaje} pts</span>
              </li>
            ))}
          </ol>
        )}
      </Estado>
    </Seccion>
  );
}

// ------------------------------------------------------------
// Checklist de apertura y cierre
// ------------------------------------------------------------
function Checklist({ token, tiendas, tiendaFija, puedeEscribir }) {
  const [tiendaId, setTiendaId] = useState(tiendaFija || '');
  const [tipo, setTipo] = useState('apertura');
  const [plantillas, setPlantillas] = useState(null);
  const [marcados, setMarcados] = useState({});
  const [observaciones, setObservaciones] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [guardando, setGuardando] = useState(false);
  const historial = useCarga(
    () => operacionesAPI.checklists(token, { tiendaId: tiendaFija || tiendaId || undefined }),
    [token, tiendaId, tiendaFija],
  );

  useEffect(() => {
    operacionesAPI.plantillaChecklist(token).then((r) => setPlantillas(r.plantillas)).catch(() => setPlantillas(null));
  }, [token]);

  // Al cambiar de tipo o tienda se precarga lo guardado hoy (si existe).
  useEffect(() => {
    const hoy = historial.datos?.hoy;
    const tienda = tiendaFija || tiendaId;
    const previo = historial.datos?.checklists?.find((c) => c.fecha === hoy && c.tipo === tipo && c.tiendaId === tienda);
    setMarcados(previo ? Object.fromEntries((previo.items || []).map((i) => [i.id, i.ok])) : {});
    setObservaciones(previo?.observaciones || '');
  }, [tipo, tiendaId, tiendaFija, historial.datos]);

  const guardar = async () => {
    setGuardando(true);
    setMensaje('');
    try {
      const r = await operacionesAPI.guardarChecklist(token, {
        tiendaId: tiendaFija ? undefined : tiendaId,
        tipo,
        items: marcados,
        observaciones: observaciones.trim() || null,
      });
      setMensaje(`Guardado: ${r.hechos} de ${r.total} ítems${r.completo ? ' (completo)' : ''}.`);
      historial.recargar();
    } catch (err) {
      setMensaje(err?.error || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  };

  const items = plantillas?.[tipo] || [];
  const puedeGuardar = puedeEscribir && (tiendaFija || tiendaId) && !guardando;

  return (
    <div className="space-y-4">
      {puedeEscribir && (
        <Seccion
          titulo={`Checklist de ${tipo} de hoy`}
          fuente="Uno por tienda, día y tipo: guardar de nuevo el mismo día lo reemplaza. Sin fotos por ahora."
          accion={(
            <div className="flex flex-wrap items-center gap-2">
              {!tiendaFija && <SelectorTienda tiendas={tiendas} valor={tiendaId} onChange={setTiendaId} todas={false} />}
              {['apertura', 'cierre'].map((t) => (
                <button key={t} type="button" onClick={() => setTipo(t)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${tipo === t ? 'bg-brand text-white' : 'border border-gray-200 text-gray-600'}`}>
                  {t === 'apertura' ? 'Apertura' : 'Cierre'}
                </button>
              ))}
            </div>
          )}
        >
          <ul className="space-y-2">
            {items.map((i) => (
              <li key={i.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-100 p-2.5 hover:bg-gray-50">
                  <input type="checkbox" className="h-4 w-4 accent-brand" checked={marcados[i.id] === true} onChange={(e) => setMarcados((m) => ({ ...m, [i.id]: e.target.checked }))} />
                  <span className="text-sm text-gray-800">{i.texto}</span>
                </label>
              </li>
            ))}
          </ul>
          <textarea
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            maxLength={1000}
            rows={2}
            placeholder="Observaciones (opcional)"
            className="mt-3 w-full rounded-lg border border-gray-200 p-2 text-sm"
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" disabled={!puedeGuardar} onClick={guardar} className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Guardar
            </button>
            <span className="text-sm text-gray-600">{Object.values(marcados).filter(Boolean).length} de {items.length} marcados</span>
            {mensaje && <span className="text-sm font-medium text-gray-700">{mensaje}</span>}
          </div>
        </Seccion>
      )}

      <Seccion titulo="Historial (últimos 30 días)" accion={<BotonRecargar onClick={historial.recargar} />}>
        <Estado
          cargando={historial.cargando}
          error={historial.error}
          vacio={historial.datos && !historial.datos.activado ? 'El checklist aún no está activado (falta la migración).' : historial.datos && !historial.datos.checklists.length ? 'Sin checklists en el periodo.' : ''}
        >
          {historial.datos && (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-gray-500">
                    <th className="py-2 pr-3">Fecha</th><th className="pr-3">Tienda</th><th className="pr-3">Tipo</th>
                    <th className="pr-3">Avance</th><th className="pr-3">Pendientes</th><th className="pr-3">Observaciones</th><th>Registró</th>
                  </tr>
                </thead>
                <tbody>
                  {historial.datos.checklists.map((c) => {
                    const pendientes = (c.items || []).filter((i) => !i.ok);
                    return (
                      <tr key={c.id} className="border-b align-top last:border-0">
                        <td className="py-2 pr-3">{c.fecha}</td>
                        <td className="pr-3">{c.tienda}</td>
                        <td className="pr-3 capitalize">{c.tipo}</td>
                        <td className={`pr-3 font-semibold ${c.completo ? 'text-green-700' : 'text-amber-700'}`}>
                          {(c.items || []).length - pendientes.length}/{(c.items || []).length}
                        </td>
                        <td className="pr-3 text-xs text-gray-600">{pendientes.map((i) => i.texto).join('; ') || '-'}</td>
                        <td className="pr-3 text-xs text-gray-600">{c.observaciones || '-'}</td>
                        <td className="text-xs text-gray-500">{c.usuario || '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Estado>
      </Seccion>
    </div>
  );
}

// ------------------------------------------------------------
// Página
// ------------------------------------------------------------
export default function AdminOperaciones() {
  const { accessToken, user } = useAuth();
  const ability = useAbility();
  const [tiendas, setTiendas] = useState([]);

  const pestanas = [
    { id: 'stock', label: 'Alertas de stock', icon: Warehouse, ver: ability.can('read', 'stock:almacen') || ability.can('read', 'stock:tienda') },
    { id: 'reclamaciones', label: 'Reclamaciones', icon: FileText, ver: ability.can('read', 'operaciones') },
    { id: 'ranking', label: 'Ranking de tiendas', icon: Award, ver: ability.can('read', 'operaciones') },
    { id: 'checklist', label: 'Checklist de tienda', icon: Clipboard, ver: ability.can('read', 'checklist') },
  ].filter((p) => p.ver);
  const [pestana, setPestana] = useState(() => pestanas[0]?.id || '');

  // Roles de tienda: su sede la fija el backend (users.store_id).
  const tiendaFija = user?.storeId && !ability.can('read', 'operaciones') ? user.storeId : '';

  useEffect(() => {
    supabase.from('greenline_stores').select('id, name').eq('active', true).order('name')
      .then(({ data }) => setTiendas(data || []));
  }, []);

  if (!pestanas.length) {
    return <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500"><AlertTriangle className="mr-1 inline h-4 w-4" />No tienes secciones de operación asignadas.</p>;
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Operaciones</h2>
        <p className="flex items-center gap-1 text-sm text-gray-500"><Clock className="h-3.5 w-3.5" /> Lo que hay que atender hoy en tiendas y almacén.</p>
      </div>
      <div className="flex flex-wrap gap-2 border-b border-gray-100 pb-2">
        {pestanas.map(({ id, label, icon: Icono }) => (
          <button
            key={id}
            type="button"
            onClick={() => setPestana(id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${pestana === id ? 'bg-brand text-white' : 'text-gray-600 hover:bg-gray-100'}`}
          >
            <Icono className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      {pestana === 'stock' && <AlertasStock token={accessToken} tiendas={tiendas} tiendaFija={tiendaFija} />}
      {pestana === 'reclamaciones' && <Reclamaciones token={accessToken} />}
      {pestana === 'ranking' && <Ranking token={accessToken} />}
      {pestana === 'checklist' && (
        <Checklist token={accessToken} tiendas={tiendas} tiendaFija={tiendaFija} puedeEscribir={ability.can('write', 'checklist')} />
      )}
    </div>
  );
}
