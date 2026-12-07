import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { citasAPI } from '../../lib/api';
import { ModalCita, ESTADO_BADGE, ESTADO_LABEL } from './AdminCitas';
import {
  Calendar, ChevronLeft, ChevronRight, Plus, X, Loader2, AlertCircle, MapPin,
} from '../../lib/icons';

/**
 * Vista de AGENDA POR SEMANA (agenda por vacantes, sin horas).
 *
 * · Cada columna es un día: cupo (`vacantes_dia`), ocupadas y lo que queda.
 * · Sólo los días que la tienda atiende aceptan citas (Surco L–V).
 * · Alcance: cada tienda ve SU agenda (scopeToOwnStoreId en el servidor);
 *   quien no tiene tienda asignada (roles globales: jefe/admin) puede
 *   cambiar de tienda con el filtro superior.
 * · Clic en una cita → modal de detalle/estados (reutiliza ModalCita);
 *   clic en «+» de un día → crea la cita (endpoint público POST /citas).
 */

// Espejo de backend/src/domain/schemas/cita.js (MOTIVOS_CITA): el ERP no
// puede importar el backend (repo distinto) — igual que TRANSICIONES en
// AdminCitas. El servidor valida el catálogo en el POST.
const MOTIVOS_CITA = [
  'Revisión general',
  'Mantenimiento preventivo',
  'Diagnóstico de la batería',
  'Cambio de repuesto',
  'Reparación eléctrica',
  'Revisión por choque',
];
// Espejo de MOTIVO_REVISION_GRATUITA: el POST exige `fechaCompra` (boleta).
const MOTIVO_REVISION_GRATUITA = 'Revisión general';

const DOW_LABEL = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];

// America/Lima (UTC-5, sin DST): "hoy" para decidir la semana inicial.
const hoyISO = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const sumarDias = (iso, dias) =>
  new Date(new Date(`${iso}T12:00:00Z`).getTime() + dias * 24 * 3600 * 1000).toISOString().slice(0, 10);
/** Lunes de la semana a la que pertenece `iso` (la columna 1 de la rejilla). */
const lunesDe = (iso) => {
  const dow = new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0=domingo
  return sumarDias(iso, dow === 0 ? -6 : 1 - dow);
};
/** Ventana máxima de navegación hacia delante: hasta ≤ hoy + 60 días. */
const MAX_SEMANA = sumarDias(hoyISO(), 54);

const fmtCorto = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-PE', {
    day: 'numeric', month: 'long', timeZone: 'UTC',
  });

/**
 * Aforo: cuántas vacantes por día acepta la tienda. Cada cita ocupa 1
 * vacante en cada uno de los días laborables de su motivo (peso).
 * Quien aprueba aforos (`citas:aforo:aprobar`, Jefe de almacén) lo guarda
 * directo; la tienda envía una solicitud que queda pendiente.
 */
function AforoTienda({ tiendaId, capacidad, accessToken, puedeAprobar, onGuardado }) {
  const [valor, setValor] = useState(String(capacidad ?? ''));
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState(null);
  const [pendiente, setPendiente] = useState(null);

  useEffect(() => {
    if (puedeAprobar) return undefined;
    let cancelado = false;
    citasAPI.solicitudesAforo({ estado: 'pendiente', tiendaId }, accessToken)
      .then((d) => { if (!cancelado) setPendiente((d.solicitudes || [])[0] || null); })
      .catch(() => { if (!cancelado) setPendiente(null); });
    return () => { cancelado = true; };
  }, [tiendaId, accessToken, puedeAprobar]);

  async function guardar() {
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 0 || n > 50) {
      setMensaje({ error: true, texto: 'El aforo debe ser un número entre 0 y 50.' });
      return;
    }
    setGuardando(true);
    setMensaje(null);
    try {
      if (puedeAprobar) {
        await citasAPI.guardarAforo({ tiendaId, vacantesDia: n }, accessToken);
        onGuardado();
        return;
      }
      const s = await citasAPI.solicitarAforo({ tiendaId, vacantesDia: n, motivo: motivo.trim() || undefined }, accessToken);
      setPendiente(s);
      setMensaje({ error: false, texto: 'Solicitud enviada. El Jefe de almacén debe aprobarla.' });
    } catch (err) {
      setMensaje({ error: true, texto: err?.error || err?.message || 'No se pudo guardar el aforo.' });
    }
    setGuardando(false);
  }

  if (pendiente) {
    return (
      <div className="mb-4 text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">
        Aforo actual: {capacidad} por día. Solicitud pendiente de aprobación: {pendiente.vacantesNuevas} por día
        {pendiente.desde ? ` ${textoRango(pendiente.desde, pendiente.hasta)}` : ''}
        {pendiente.motivo ? ` (${pendiente.motivo})` : ''}.
        {mensaje && !mensaje.error && <span className="block text-xs mt-1">{mensaje.texto}</span>}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 mb-4 text-sm">
      <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-500">
        Aforo (vacantes por día)
        <input
          type="number"
          min={0}
          max={50}
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          className="w-20 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 font-normal"
        />
      </label>
      {!puedeAprobar && (
        <input
          type="text"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          maxLength={500}
          placeholder="Motivo (opcional)"
          className="w-56 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700"
        />
      )}
      <button
        type="button"
        onClick={guardar}
        disabled={guardando || valor === String(capacidad)}
        className="px-3 py-2 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40"
      >
        {guardando ? 'Enviando…' : puedeAprobar ? 'Guardar aforo' : 'Solicitar cambio de aforo'}
      </button>
      {mensaje && <span className={`text-xs ${mensaje.error ? 'text-red-600' : 'text-emerald-700'}`}>{mensaje.texto}</span>}
    </div>
  );
}

const soloFecha = (v) => String(v || '').slice(0, 10);
/** "el 24 de diciembre" o "del 24 de diciembre al 2 de enero". */
const textoRango = (desde, hasta) => {
  const d = soloFecha(desde);
  const h = soloFecha(hasta) || d;
  return d === h ? `el ${fmtCorto(d)}` : `del ${fmtCorto(d)} al ${fmtCorto(h)}`;
};

/**
 * Aforo por fechas: un cupo distinto para un día o un rango; fuera del
 * rango vuelve el aforo normal. Quien aprueba (Jefe de almacén) lo fija
 * directo; la tienda lo solicita. Los feriados del rango que la tienda no
 * trabaja siguen cerrados: se avisan antes de guardar.
 */
function AforoPorFechas({ tiendaId, accessToken, puedeAprobar, onGuardado }) {
  const [aforos, setAforos] = useState([]);
  const [feriados, setFeriados] = useState([]); // [{ fecha, tiendaIds }]
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [vacantes, setVacantes] = useState('');
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState(null);

  const cargar = useCallback(() => {
    citasAPI.aforosFechas({ tiendaId }, accessToken)
      .then((d) => setAforos(d.aforos || []))
      .catch(() => setAforos([]));
  }, [tiendaId, accessToken]);

  useEffect(() => { cargar(); }, [cargar]);

  useEffect(() => {
    const anio = Number(hoyISO().slice(0, 4));
    Promise.all([citasAPI.feriados(anio, accessToken), citasAPI.feriados(anio + 1, accessToken)])
      .then(([a, b]) => setFeriados([...(a.feriados || []), ...(b.feriados || [])]))
      .catch(() => setFeriados([]));
  }, [accessToken]);

  const fin = hasta || desde;
  const feriadosDelRango = desde
    ? feriados.filter((f) => f.fecha >= desde && f.fecha <= fin)
    : [];

  async function guardar() {
    const n = Number(vacantes);
    if (!desde) return setMensaje({ error: true, texto: 'Elige la fecha (o el rango).' });
    if (fin < desde) return setMensaje({ error: true, texto: '"Hasta" no puede ser antes que "desde".' });
    if (vacantes === '' || !Number.isInteger(n) || n < 0 || n > 50) {
      return setMensaje({ error: true, texto: 'Las vacantes deben ser un número entre 0 y 50.' });
    }
    setGuardando(true);
    setMensaje(null);
    try {
      const payload = { tiendaId, desde, hasta: fin, motivo: motivo.trim() || undefined };
      if (puedeAprobar) {
        await citasAPI.crearAforoFecha({ ...payload, vacantes: n }, accessToken);
        setMensaje({ error: false, texto: `Aforo de ${n} guardado ${textoRango(desde, fin)}.` });
        cargar();
        onGuardado();
      } else {
        await citasAPI.solicitarAforo({ ...payload, vacantesDia: n }, accessToken);
        setMensaje({ error: false, texto: 'Solicitud enviada. El Jefe de almacén debe aprobarla.' });
      }
      setDesde('');
      setHasta('');
      setVacantes('');
      setMotivo('');
    } catch (err) {
      setMensaje({ error: true, texto: err?.error || err?.message || 'No se pudo guardar el aforo por fechas.' });
    }
    setGuardando(false);
  }

  async function quitar(a) {
    if (!window.confirm(`¿Quitar el aforo de ${a.vacantes} ${textoRango(a.desde, a.hasta)}? Vuelve el aforo normal.`)) return;
    try {
      await citasAPI.borrarAforoFecha(a.id, accessToken);
      cargar();
      onGuardado();
    } catch (err) {
      setMensaje({ error: true, texto: err?.error || err?.message || 'No se pudo quitar el aforo.' });
    }
  }

  const hoy = hoyISO();
  return (
    <details className="mb-4 bg-white border border-gray-200 rounded-xl p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-gray-800">
        Aforo por fechas
        <span className="font-normal text-gray-500"> · un cupo distinto para un día o un rango; después vuelve el aforo normal</span>
      </summary>

      {aforos.length > 0 && (
        <ul className="mt-3 space-y-2">
          {aforos.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border border-gray-100 rounded-lg px-3 py-2">
              <span className="text-gray-700">
                <strong>{a.vacantes} vacantes por día</strong> {textoRango(a.desde, a.hasta)}
                {a.motivo ? <span className="text-gray-500"> · {a.motivo}</span> : null}
                {a.feriadosSinAtencion?.length > 0 && (
                  <span className="block text-xs text-amber-700">
                    Feriado sin atención: {a.feriadosSinAtencion.map((f) => fmtCorto(f)).join(', ')} (la agenda sigue cerrada ese día)
                  </span>
                )}
              </span>
              {puedeAprobar && (
                <button
                  type="button"
                  onClick={() => quitar(a)}
                  className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Quitar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-gray-500">
          Desde
          <input type="date" min={hoy} value={desde} onChange={(e) => setDesde(e.target.value)}
            className="block mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 font-normal" />
        </label>
        <label className="text-xs font-semibold text-gray-500">
          Hasta (vacío = un solo día)
          <input type="date" min={desde || hoy} value={hasta} onChange={(e) => setHasta(e.target.value)}
            className="block mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 font-normal" />
        </label>
        <label className="text-xs font-semibold text-gray-500">
          Vacantes por día
          <input type="number" min={0} max={50} value={vacantes} onChange={(e) => setVacantes(e.target.value)}
            className="block mt-1 w-24 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 font-normal" />
        </label>
        <input
          type="text"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          maxLength={500}
          placeholder="Motivo (opcional)"
          className="w-56 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700"
        />
        <button
          type="button"
          onClick={guardar}
          disabled={guardando}
          className="px-3 py-2 rounded-lg bg-brand text-white text-xs font-semibold hover:opacity-90 disabled:opacity-40"
        >
          {guardando ? 'Enviando…' : puedeAprobar ? 'Guardar aforo por fechas' : 'Solicitar aforo por fechas'}
        </button>
      </div>

      {feriadosDelRango.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs">
          {feriadosDelRango.map((f) => (
            <li key={f.fecha} className={f.tiendaIds.includes(tiendaId) ? 'text-emerald-700' : 'text-amber-700'}>
              {fmtCorto(f.fecha)} es feriado: {f.tiendaIds.includes(tiendaId)
                ? 'activado para esta tienda, se agenda con este aforo.'
                : 'no activado para esta tienda, la agenda sigue cerrada ese día.'}
            </li>
          ))}
        </ul>
      )}
      {mensaje && <p className={`text-xs mt-2 ${mensaje.error ? 'text-red-600' : 'text-emerald-700'}`}>{mensaje.texto}</p>}
    </details>
  );
}

/** Solicitudes de aforo pendientes de todas las tiendas (sólo quien aprueba). */
function SolicitudesAforo({ accessToken, onResuelta }) {
  const [solicitudes, setSolicitudes] = useState([]);
  const [error, setError] = useState(null);
  const [procesando, setProcesando] = useState(null);

  const cargar = useCallback(() => {
    citasAPI.solicitudesAforo({ estado: 'pendiente' }, accessToken)
      .then((d) => setSolicitudes(d.solicitudes || []))
      .catch((err) => setError(err?.error || err?.message || 'No se pudieron cargar las solicitudes de aforo.'));
  }, [accessToken]);

  useEffect(() => { cargar(); }, [cargar]);

  async function resolver(s, aprobar) {
    let comentario;
    if (!aprobar) {
      comentario = window.prompt('Motivo del rechazo (opcional):') ?? null;
      if (comentario === null) return;
    }
    setProcesando(s.id);
    setError(null);
    try {
      await citasAPI.resolverAforo(s.id, { aprobar, comentario }, accessToken);
      cargar();
      if (aprobar) onResuelta();
    } catch (err) {
      setError(err?.error || err?.message || 'No se pudo resolver la solicitud.');
    }
    setProcesando(null);
  }

  if (solicitudes.length === 0 && !error) return null;

  return (
    <div className="mb-4 bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm">
      <p className="font-semibold text-amber-900 mb-2">Solicitudes de aforo por aprobar</p>
      {error && <p className="text-xs text-red-600 mb-2">{error}</p>}
      <ul className="space-y-2">
        {solicitudes.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-lg border border-amber-100 px-3 py-2">
            <span className="text-gray-700">
              <strong>{s.tienda?.name || 'Tienda'}</strong>: {s.desde
                ? `${s.vacantesNuevas} vacantes por día ${textoRango(s.desde, s.hasta)} (luego vuelve a ${s.vacantesActual})`
                : `de ${s.vacantesActual} a ${s.vacantesNuevas} vacantes por día`}
              {s.motivo ? <span className="text-gray-500"> · {s.motivo}</span> : null}
            </span>
            <span className="flex gap-2">
              <button
                type="button"
                disabled={procesando === s.id}
                onClick={() => resolver(s, true)}
                className="px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
              >
                Aprobar
              </button>
              <button
                type="button"
                disabled={procesando === s.id}
                onClick={() => resolver(s, false)}
                className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Rechazar
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const fmtFeriado = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-PE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });

/**
 * Feriados que se trabajan (sólo `citas:aforo:aprobar`, Jefe de almacén):
 * por defecto un feriado cierra la agenda; aquí se activa en todas las
 * tiendas o sólo en algunas. Se muestran los feriados desde hoy.
 */
function FeriadosTiendas({ tiendas, accessToken, onGuardado }) {
  const hoy = hoyISO();
  const anio = Number(hoy.slice(0, 4));
  const [feriados, setFeriados] = useState([]); // [{ fecha, tiendaIds }]
  const [editando, setEditando] = useState({}); // fecha -> Set de tiendaIds
  const [guardando, setGuardando] = useState(null);
  const [mensaje, setMensaje] = useState(null);

  const cargar = useCallback(() => {
    Promise.all([citasAPI.feriados(anio, accessToken), citasAPI.feriados(anio + 1, accessToken)])
      .then(([a, b]) => {
        const lista = [...(a.feriados || []), ...(b.feriados || [])].filter((f) => f.fecha >= hoy);
        setFeriados(lista);
        setEditando(Object.fromEntries(lista.map((f) => [f.fecha, new Set(f.tiendaIds)])));
      })
      .catch((err) => setMensaje({ error: true, texto: err?.error || err?.message || 'No se pudieron cargar los feriados.' }));
  }, [anio, hoy, accessToken]);

  useEffect(() => { cargar(); }, [cargar]);

  function alternar(fecha, tiendaId) {
    setEditando((e) => {
      const s = new Set(e[fecha]);
      if (s.has(tiendaId)) s.delete(tiendaId); else s.add(tiendaId);
      return { ...e, [fecha]: s };
    });
  }

  function todas(fecha, marcar) {
    setEditando((e) => ({ ...e, [fecha]: new Set(marcar ? tiendas.map((t) => t.id) : []) }));
  }

  async function guardar(fecha) {
    setGuardando(fecha);
    setMensaje(null);
    try {
      await citasAPI.guardarFeriado({ fecha, tiendaIds: [...editando[fecha]] }, accessToken);
      setMensaje({ error: false, texto: `Feriado del ${fmtCorto(fecha)} guardado.` });
      cargar();
      onGuardado();
    } catch (err) {
      setMensaje({ error: true, texto: err?.error || err?.message || 'No se pudo guardar el feriado.' });
    }
    setGuardando(null);
  }

  const original = (fecha) => feriados.find((f) => f.fecha === fecha)?.tiendaIds || [];
  const cambiado = (fecha) => {
    const o = original(fecha);
    const e = editando[fecha] || new Set();
    return o.length !== e.size || o.some((id) => !e.has(id));
  };

  return (
    <details className="mb-4 bg-white border border-gray-200 rounded-xl p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-gray-800">
        Feriados que se trabajan
        <span className="font-normal text-gray-500"> · por defecto la agenda cierra en feriado; marca las tiendas que atenderán</span>
      </summary>
      {mensaje && (
        <p className={`text-xs mt-3 ${mensaje.error ? 'text-red-600' : 'text-emerald-700'}`}>{mensaje.texto}</p>
      )}
      <ul className="mt-3 space-y-3">
        {feriados.map((f) => {
          const sel = editando[f.fecha] || new Set();
          const todasMarcadas = tiendas.length > 0 && tiendas.every((t) => sel.has(t.id));
          return (
            <li key={f.fecha} className="border border-gray-100 rounded-lg p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="font-semibold text-gray-800 capitalize">{fmtFeriado(f.fecha)}</span>
                <span className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-600">
                    <input type="checkbox" checked={todasMarcadas} onChange={(e) => todas(f.fecha, e.target.checked)} />
                    Todas las tiendas
                  </label>
                  <button
                    type="button"
                    disabled={!cambiado(f.fecha) || guardando === f.fecha}
                    onClick={() => guardar(f.fecha)}
                    className="px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-semibold hover:opacity-90 disabled:opacity-40"
                  >
                    {guardando === f.fecha ? 'Guardando…' : 'Guardar'}
                  </button>
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {tiendas.map((t) => (
                  <label key={t.id} className="inline-flex items-center gap-1.5 text-xs text-gray-700">
                    <input type="checkbox" checked={sel.has(t.id)} onChange={() => alternar(f.fecha, t.id)} />
                    {t.name}
                  </label>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export default function AdminAgendaCitas() {
  const { accessToken, ability, user } = useAuth();
  const puedeEditar = ability.can('update', 'citas');
  const puedeAprobarAforo = ability.can('aprobar', 'citas:aforo');
  // Alcance por tienda (users.store_id → greenline_stores.id). Sólo los
  // roles globales (sin tienda asignada) ven el selector de tiendas.
  const tiendaPropia = user?.storeId || '';

  const [tiendas, setTiendas] = useState([]);
  const [tiendaId, setTiendaId] = useState(tiendaPropia);
  const [semana, setSemana] = useState(() => lunesDe(hoyISO()));
  const [disp, setDisp] = useState(null);
  const [citas, setCitas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [sel, setSel] = useState(null); // cita abierta en ModalCita
  const [nuevaEn, setNuevaEn] = useState(null); // fecha 'AAAA-MM-DD' | null

  // Catálogo de tiendas con servicio técnico (público).
  useEffect(() => {
    citasAPI.tiendas()
      .then((d) => setTiendas(d.tiendas || []))
      .catch(() => setTiendas([]));
  }, []);

  // Sin tienda propia (roles globales): por defecto la primera del catálogo.
  useEffect(() => {
    if (!tiendaPropia && !tiendaId && tiendas.length > 0) {
      setTiendaId(tiendas[0].id);
    }
  }, [tiendaPropia, tiendaId, tiendas]);

  const cargar = useCallback(() => {
    if (!tiendaId) {
      setCargando(false);
      return;
    }
    let cancelado = false;
    setCargando(true);
    setError(null);
    const hasta = sumarDias(semana, 6);
    Promise.all([
      citasAPI.disponibilidad({ tiendaId, desde: semana, hasta }),
      citasAPI.listar({ desde: semana, hasta, tiendaId, pageSize: 100 }, accessToken),
    ])
      .then(([d, c]) => {
        if (cancelado) return;
        setDisp(d);
        setCitas(c.citas || []);
      })
      .catch((err) => {
        if (cancelado) return;
        setError(err?.error || err?.message || 'No se pudo cargar la agenda.');
        setDisp(null);
        setCitas([]);
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => { cancelado = true; };
  }, [tiendaId, semana, accessToken]);

  useEffect(() => {
    const cancelar = cargar();
    return cancelar;
  }, [cargar]);

  // Citas agrupadas por día (la lista viene en orden descendente).
  const citasPorDia = useMemo(() => {
    const porDia = new Map();
    for (const c of citas) {
      const dia = String(c.fecha).slice(0, 10);
      if (!porDia.has(dia)) porDia.set(dia, []);
      porDia.get(dia).push(c);
    }
    for (const lista of porDia.values()) {
      lista.sort((a, b) => a.clienteNombre.localeCompare(b.clienteNombre, 'es'));
    }
    return porDia;
  }, [citas]);

  const dias = disp?.dias || [];
  const tiendaSel = tiendas.find((t) => t.id === tiendaId);

  return (
    <div className="p-8 max-w-[1400px]">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Calendar className="w-6 h-6 text-brand" /> Agenda de citas
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Vista semanal por vacantes: cada día indica cuántas citas caben en la tienda.
          </p>
        </div>
        {puedeEditar && tiendaId && (
          <button
            type="button"
            onClick={() => setNuevaEn(hoyISO())}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand text-white text-sm font-semibold hover:opacity-90"
          >
            <Plus className="w-4 h-4" /> Nueva cita
          </button>
        )}
      </div>

      {/* Filtros: semana + tienda */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSemana((s) => sumarDias(s, -7))}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50"
          >
            <ChevronLeft className="w-4 h-4" /> Semana anterior
          </button>
          <span className="text-sm font-semibold text-gray-800 px-2">
            {dias.length > 0
              ? `${fmtCorto(dias[0].fecha)} – ${fmtCorto(dias[dias.length - 1].fecha)}`
              : `${fmtCorto(semana)} – ${fmtCorto(sumarDias(semana, 6))}`}
          </span>
          <button
            type="button"
            onClick={() => setSemana((s) => {
              // ISO 'AAAA-MM-DD' compara bien como string; Math.min daría NaN.
              const sig = sumarDias(s, 7);
              return sig > MAX_SEMANA ? s : sig;
            })}
            disabled={sumarDias(semana, 7) > MAX_SEMANA}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Semana siguiente <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSemana(lunesDe(hoyISO()))}
            className="px-3 py-2 rounded-lg text-sm font-medium text-brand hover:bg-brand/10"
          >
            Hoy
          </button>
        </div>

        {tiendaPropia ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-brand/10 text-brand text-xs font-semibold">
            <MapPin className="w-3.5 h-3.5" />
            {tiendaSel ? tiendaSel.name : 'Mi tienda'}
          </span>
        ) : (
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-500">
            Tienda
            <select
              value={tiendaId}
              onChange={(e) => setTiendaId(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white font-normal"
            >
              {tiendas.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {puedeAprobarAforo && (
        <SolicitudesAforo
          accessToken={accessToken}
          onResuelta={() => {
            citasAPI.tiendas().then((d) => setTiendas(d.tiendas || [])).catch(() => {});
            cargar();
          }}
        />
      )}

      {puedeAprobarAforo && tiendas.length > 0 && (
        <FeriadosTiendas tiendas={tiendas} accessToken={accessToken} onGuardado={cargar} />
      )}

      {/* Sin cupo (0) /disponibilidad responde 409: el valor sale del catálogo. */}
      {puedeEditar && tiendaId && (
        <AforoTienda
          key={`${tiendaId}-${disp ? disp.capacidad : tiendaSel?.vacantesDia}`}
          tiendaId={tiendaId}
          capacidad={disp ? disp.capacidad : (tiendaSel?.vacantesDia ?? 0)}
          accessToken={accessToken}
          puedeAprobar={puedeAprobarAforo}
          onGuardado={cargar}
        />
      )}

      {puedeEditar && tiendaId && (
        <AforoPorFechas
          key={`fechas-${tiendaId}`}
          tiendaId={tiendaId}
          accessToken={accessToken}
          puedeAprobar={puedeAprobarAforo}
          onGuardado={cargar}
        />
      )}

      {/* Estado */}
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 mb-4 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}
      {!tiendaId && !tiendaPropia && !cargando && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-4 text-sm">
          Esta cuenta no tiene tienda asignada: no hay agenda que mostrar.
        </div>
      )}

      {cargando ? (
        <div className="text-gray-400 text-sm py-16 flex items-center justify-center gap-2">
          <Loader2 className="w-5 h-5 animate-spin" /> Cargando agenda…
        </div>
      ) : dias.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-100 p-12 text-center text-sm text-gray-500">
          No hay datos de disponibilidad para esta tienda.
        </div>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div className="grid grid-cols-7 gap-2 min-w-[900px]">
            {dias.map((d) => {
              const lista = citasPorDia.get(d.fecha) || [];
              return (
                <div key={d.fecha} className="flex flex-col bg-white rounded-xl border border-gray-200 overflow-hidden min-h-[220px]">
                  {/* Cabecera del día */}
                  <div className={`px-2 py-2 text-center border-b ${d.atiende ? 'bg-gray-50 border-gray-100' : 'bg-gray-100 border-gray-200'}`}>
                    <p className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold">
                      {DOW_LABEL[d.dow - 1]}
                    </p>
                    <p className={`text-lg font-bold leading-tight ${d.atiende ? 'text-gray-900' : 'text-gray-400'}`}>
                      {Number(d.fecha.slice(8, 10))}
                    </p>
                    <p
                      className={`text-[10px] font-semibold mt-0.5 ${
                        !d.atiende ? 'text-gray-400' : d.libres > 0 ? 'text-emerald-600' : 'text-red-500'
                      }`}
                    >
                      {!d.atiende ? 'No atiende' : d.feriado ? 'Feriado' : `${d.feriadoHabilitado ? 'Feriado · ' : ''}${d.libres} de ${d.capacidad} libres${d.aforoEspecial ? " · aforo por fecha" : ""}`}
                    </p>
                  </div>

                  {/* Citas del día */}
                  <div className="flex-1 p-1.5 space-y-1.5">
                    {lista.length === 0 && (
                      <p className="text-[11px] text-gray-300 text-center py-4">Sin citas</p>
                    )}
                    {lista.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSel(c)}
                        className="w-full text-left px-2 py-1.5 rounded-lg border border-gray-200 hover:border-brand hover:bg-brand/5 transition-colors"
                      >
                        <p className="text-xs font-semibold text-gray-900 truncate">{c.clienteNombre}</p>
                        <p className="text-[11px] text-gray-500 truncate">{c.vehiculo}</p>
                        <span
                          className={`inline-block mt-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                            ESTADO_BADGE[c.estado] || ''
                          }`}
                        >
                          {ESTADO_LABEL[c.estado] || c.estado}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Añadir cita al día */}
                  {puedeEditar && d.atiende && d.libres > 0 && (
                    <button
                      type="button"
                      onClick={() => setNuevaEn(d.fecha)}
                      className="flex items-center justify-center gap-1 py-1.5 border-t border-dashed border-gray-200 text-[11px] font-semibold text-gray-500 hover:text-brand hover:bg-brand/5 transition-colors"
                    >
                      <Plus className="w-3 h-3" /> Añadir cita
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal de detalle (mismo que la tabla de Citas) */}
      {sel && (
        <ModalCita
          cita={sel}
          puedeEditar={puedeEditar}
          accessToken={accessToken}
          onClose={() => setSel(null)}
          onUpdated={(c) => setSel(c)}
          onChanged={cargar}
        />
      )}

      {/* Modal de creación */}
      {nuevaEn && (
        <ModalNuevaCita
          fecha={nuevaEn}
          tiendaId={tiendaId}
          onClose={() => setNuevaEn(null)}
          onCreada={() => {
            setNuevaEn(null);
            cargar();
          }}
        />
      )}
    </div>
  );
}

// ============================================================
// Modal de creación (recepción: walk-in / teléfono)
// ============================================================

function ModalNuevaCita({ fecha, tiendaId, onClose, onCreada }) {
  const [f, setF] = useState({
    clienteNombre: '',
    clienteEmail: '',
    clienteTelefono: '',
    vehiculo: '',
    placa: '',
    servicio: MOTIVOS_CITA[0],
    fechaCompra: '',
    notas: '',
  });
  const esRevisionGratuita = f.servicio === MOTIVO_REVISION_GRATUITA;
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);

  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e.target.value }));

  const inputCls = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand';

  const submit = async (e) => {
    e.preventDefault();
    if (!f.clienteNombre.trim() || !f.clienteEmail.trim() || !f.vehiculo.trim() || !f.clienteTelefono.trim()) {
      setError('Nombre, correo, teléfono y vehículo son obligatorios.');
      return;
    }
    if (esRevisionGratuita && !f.fechaCompra) {
      setError('La revisión general gratuita requiere la fecha de compra de la boleta.');
      return;
    }
    setGuardando(true);
    setError(null);
    try {
      await citasAPI.crear({
        clienteNombre: f.clienteNombre.trim(),
        clienteEmail: f.clienteEmail.trim(),
        clienteTelefono: f.clienteTelefono.trim(),
        vehiculo: f.vehiculo.trim(),
        placa: f.placa.trim(),
        servicio: f.servicio,
        ...(esRevisionGratuita ? { fechaCompra: f.fechaCompra } : {}),
        notas: f.notas.trim(),
        tiendaId,
        fecha,
      });
      onCreada();
    } catch (err) {
      setError(err?.error || err?.message || 'No se pudo crear la cita.');
      setGuardando(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div>
            <h2 className="font-bold text-gray-900">Nueva cita</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Fecha: {new Date(`${fecha}T12:00:00Z`).toLocaleDateString('es-PE', {
                weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
              })}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 p-1" type="button">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={submit} className="px-6 py-4 space-y-3">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {error}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-gray-600">
              Nombre del cliente *
              <input type="text" value={f.clienteNombre} onChange={set('clienteNombre')} maxLength={120} className={`${inputCls} mt-1`} />
            </label>
            <label className="text-xs font-semibold text-gray-600">
              Correo electrónico *
              <input
                type="email"
                value={f.clienteEmail}
                onChange={set('clienteEmail')}
                maxLength={160}
                placeholder="Para la confirmación por correo"
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="text-xs font-semibold text-gray-600">
              Teléfono / WhatsApp *
              <input type="tel" value={f.clienteTelefono} onChange={set('clienteTelefono')} maxLength={30} className={`${inputCls} mt-1`} />
            </label>
            <label className="text-xs font-semibold text-gray-600">
              Vehículo *
              <input type="text" value={f.vehiculo} onChange={set('vehiculo')} maxLength={160} placeholder="Ej: GreenLine GL-1" className={`${inputCls} mt-1`} />
            </label>
            <label className="text-xs font-semibold text-gray-600">
              Placa
              <input type="text" value={f.placa} onChange={set('placa')} maxLength={20} className={`${inputCls} mt-1`} />
            </label>
            <label className="text-xs font-semibold text-gray-600">
              Motivo de la cita
              <select value={f.servicio} onChange={set('servicio')} className={`${inputCls} mt-1`}>
                {MOTIVOS_CITA.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </label>
            {esRevisionGratuita && (
              <label className="text-xs font-semibold text-gray-600">
                Fecha de compra (boleta) *
                <input
                  type="date"
                  value={f.fechaCompra}
                  onChange={set('fechaCompra')}
                  max={hoyISO()}
                  className={`${inputCls} mt-1`}
                />
              </label>
            )}
          </div>

          <label className="text-xs font-semibold text-gray-600 block">
            Notas
            <textarea
              value={f.notas}
              onChange={set('notas')}
              maxLength={2000}
              rows={3}
              placeholder="Síntomas, detalle del trabajo…"
              className={`${inputCls} mt-1`}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50"
            >
              {guardando && <Loader2 className="w-4 h-4 animate-spin" />}
              Crear cita
            </button>
          </div>
          <p className="text-[11px] text-gray-400 pb-2">
            El cliente recibirá la confirmación por correo (requerido).
          </p>
        </form>
      </div>
    </div>
  );
}
