import { useCallback, useEffect, useState } from 'react';
import { Loader2, Save, Check, AlertCircle, Eye, EyeOff, Ghost, Gift, Zap, Sparkles, Wallet, Tag } from '../../lib/icons';
import { siteConfigAPI } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { rolesDe, tieneRol } from '../../lib/roles';

const CLAVE_HALLOWEEN = 'halloween';
const CLAVE_ANIVERSARIO = 'aniversario';
const CLAVE_CYBERWOW = 'cyberwow';
const CLAVE_EXPOCHINA = 'expochina';
const CLAVE_CTS = 'cts';
const CLAVE_BLACKFRIDAY = 'blackfriday';
const VARIANTES = [
  { id: 'brand', etiqueta: 'Brand (verde)', color: '#009000' },
  { id: 'orange', etiqueta: 'Naranja FFB300', color: '#FFB300' },
  { id: 'black', etiqueta: 'Negro', color: '#0d0d0d' },
];
const VALOR_HALLOWEEN = { activo: false, variante: 'orange' };
const VALOR_CYBERWOW = { activo: false, variante: 'expo', hasta: null };
const VALOR_EXPOCHINA = { activo: false, hasta: null };
// Tema CTS: `activo: null` = automático (el sitio sigue el calendario
// de fases: CTS 16-19 y previa 20-22 de noviembre).
const VALOR_CTS = { activo: null, fase: null, hasta: null };
const FASES_CTS = [
  { id: 'auto', etiqueta: 'Automática (por fecha)' },
  { id: 'cts', etiqueta: 'CTS (16 - 19 nov)' },
  { id: 'previa', etiqueta: 'Previa (20 - 22 nov)' },
];
// Tema Black Friday: independiente de CTS. Sin clave guardada el sitio
// sigue su calendario (23-28 nov); el panel parte de esas mismas fechas.
const VALOR_BLACKFRIDAY = {
  activo: true,
  desde: '2026-11-23T00:00:00-05:00',
  hasta: '2026-11-28T23:59:00-05:00',
};
// Tema "Previo a Navidad": sin clave guardada el sitio sigue su
// calendario (1-13 dic); el panel parte de esas mismas fechas.
const CLAVE_NAVIDAD = 'navidad';
const VALOR_NAVIDAD = {
  activo: true,
  desde: '2026-12-01T00:00:00-05:00',
  hasta: '2026-12-13T23:59:00-05:00',
};
// Prueba local: el sitio guarda estos estados solo en el navegador que
// abre el enlace (frontend/lib/temaLocal.js del sitio). No toca site_config.
const TEMAS_PRUEBA = [
  { id: 'navidad', etiqueta: 'Previo a Navidad' },
  { id: 'blackfriday', etiqueta: 'Black Friday' },
  { id: 'cts', etiqueta: 'CTS' },
  { id: 'cyberwow', etiqueta: 'Cyber Wow' },
  { id: 'expochina', etiqueta: 'Expo China' },
];
const ESTADOS_PRUEBA = [
  { id: 'x', etiqueta: 'Como en la web' },
  { id: '1', etiqueta: 'Encendido' },
  { id: '0', etiqueta: 'Apagado' },
];
const SITIO_LOCAL = 'http://localhost:5173';
const SITIO_PUBLICADO = 'https://www.glperu.com';

function urlPrueba(base, estados) {
  const valor = TEMAS_PRUEBA.map((t) => `${t.id}:${estados[t.id] || 'x'}`).join(',');
  return `${base}/?temas_locales=${encodeURIComponent(valor)}`;
}

const VARIANTES_CYBERWOW = [
  { id: 'expo', etiqueta: 'Cyber Wow (verde + rojizo)', color: '#009000' },
  { id: 'midnight', etiqueta: 'Midnight (verde oscuro)', color: '#02140a' },
  { id: 'brand', etiqueta: 'Brand (verde dominante)', color: '#009000' },
];

const pad = (n) => String(n).padStart(2, '0');

function isoALocal(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localAIso(valor) {
  if (!valor) return null;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function Interruptor({ activo, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
        activo ? 'bg-brand' : 'bg-gray-200'
      }`}
    >
      <span
        className={`inline-flex h-5 w-5 items-center justify-center rounded-full bg-white shadow transform transition-transform ${
          activo ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      >
        {activo ? <Eye className="w-3 h-3 text-brand" /> : <EyeOff className="w-3 h-3 text-gray-400" />}
      </span>
    </button>
  );
}

export default function AdminAjustes() {
  const { accessToken, user } = useAuth();
  const puedeGestionarTemas = tieneRol(['ADMIN', 'DESARROLLADOR_WEB'], rolesDe(user));
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [exito, setExito] = useState('');
  const [activo, setActivo] = useState(VALOR_HALLOWEEN.activo);
  const [variante, setVariante] = useState(VALOR_HALLOWEEN.variante);
  const [aniversarioActivo, setAniversarioActivo] = useState(false);
  const [cyberActivo, setCyberActivo] = useState(VALOR_CYBERWOW.activo);
  const [cyberVariante, setCyberVariante] = useState(VALOR_CYBERWOW.variante);
  const [cyberHasta, setCyberHasta] = useState('');
  const [expoActivo, setExpoActivo] = useState(VALOR_EXPOCHINA.activo);
  const [expoHasta, setExpoHasta] = useState('');
  const [ctsActivo, setCtsActivo] = useState(VALOR_CTS.activo);
  const [ctsFase, setCtsFase] = useState('auto');
  const [ctsHasta, setCtsHasta] = useState('');
  const [bfActivo, setBfActivo] = useState(VALOR_BLACKFRIDAY.activo);
  const [bfDesde, setBfDesde] = useState('');
  const [bfHasta, setBfHasta] = useState('');
  const [navActivo, setNavActivo] = useState(VALOR_NAVIDAD.activo);
  const [navDesde, setNavDesde] = useState('');
  const [navHasta, setNavHasta] = useState('');
  const [prueba, setPrueba] = useState({});

  const cargar = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      const [halloween, aniversario, cyberwow, expochina, cts, blackfriday, navidad] = await Promise.all([
        siteConfigAPI.obtener(CLAVE_HALLOWEEN, accessToken).catch((err) => {
          if (err?.status !== 404) throw err;
          return VALOR_HALLOWEEN;
        }),
        siteConfigAPI.obtener(CLAVE_ANIVERSARIO, accessToken).catch((err) => {
          if (err?.status !== 404) throw err;
          return { activo: false };
        }),
        siteConfigAPI.obtener(CLAVE_CYBERWOW, accessToken).catch((err) => {
          if (err?.status !== 404) throw err;
          return VALOR_CYBERWOW;
        }),
        siteConfigAPI.obtener(CLAVE_EXPOCHINA, accessToken).catch((err) => {
          if (err?.status !== 404) throw err;
          return VALOR_EXPOCHINA;
        }),
        siteConfigAPI.obtener(CLAVE_CTS, accessToken).catch((err) => {
          if (err?.status !== 404) throw err;
          return VALOR_CTS;
        }),
        siteConfigAPI.obtener(CLAVE_BLACKFRIDAY, accessToken).catch((err) => {
          if (err?.status !== 404) throw err;
          return VALOR_BLACKFRIDAY;
        }),
        siteConfigAPI.obtener(CLAVE_NAVIDAD, accessToken).catch((err) => {
          if (err?.status !== 404) throw err;
          return VALOR_NAVIDAD;
        }),
      ]);
      setActivo(Boolean(halloween?.activo));
      setVariante(halloween?.variante || VALOR_HALLOWEEN.variante);
      setAniversarioActivo(Boolean(aniversario?.activo));
      setCyberActivo(Boolean(cyberwow?.activo));
      setCyberVariante(cyberwow?.variante || VALOR_CYBERWOW.variante);
      setCyberHasta(isoALocal(cyberwow?.hasta));
      setExpoActivo(Boolean(expochina?.activo));
      setExpoHasta(isoALocal(expochina?.hasta));
      setCtsActivo(typeof cts?.activo === 'boolean' ? cts.activo : null);
      setCtsFase(cts?.fase || 'auto');
      setCtsHasta(isoALocal(cts?.hasta));
      setBfActivo(Boolean(blackfriday?.activo));
      setBfDesde(isoALocal(blackfriday?.desde));
      setBfHasta(isoALocal(blackfriday?.hasta));
      setNavActivo(Boolean(navidad?.activo));
      setNavDesde(isoALocal(navidad?.desde));
      setNavHasta(isoALocal(navidad?.hasta));
    } catch (err) {
      setError(err?.message || 'No se pudo leer la configuración de temas');
    } finally {
      setCargando(false);
    }
  }, [accessToken]);

  useEffect(() => {
    if (puedeGestionarTemas) cargar();
  }, [cargar, puedeGestionarTemas]);

  const guardar = async () => {
    setGuardando(true);
    setError('');
    setExito('');
    try {
      await Promise.all([
        siteConfigAPI.guardar(CLAVE_HALLOWEEN, { activo, variante }, accessToken),
        siteConfigAPI.guardar(CLAVE_ANIVERSARIO, { activo: aniversarioActivo }, accessToken),
        siteConfigAPI.guardar(
          CLAVE_CYBERWOW,
          { activo: cyberActivo, variante: cyberVariante, hasta: localAIso(cyberHasta) },
          accessToken,
        ),
        siteConfigAPI.guardar(
          CLAVE_EXPOCHINA,
          { activo: expoActivo, hasta: localAIso(expoHasta) },
          accessToken,
        ),
        siteConfigAPI.guardar(
          CLAVE_BLACKFRIDAY,
          { activo: bfActivo, desde: localAIso(bfDesde), hasta: localAIso(bfHasta) },
          accessToken,
        ),
        siteConfigAPI.guardar(
          CLAVE_NAVIDAD,
          { activo: navActivo, desde: localAIso(navDesde), hasta: localAIso(navHasta) },
          accessToken,
        ),
      ]);

      // Tema CTS: en "automático" se borra la clave para que el sitio
      // siga el calendario de fases; con la clave escrita manda el panel.
      if (ctsActivo === null) {
        await siteConfigAPI.borrar(CLAVE_CTS, accessToken);
      } else {
        await siteConfigAPI.guardar(
          CLAVE_CTS,
          {
            activo: ctsActivo,
            fase: ctsFase === 'auto' ? null : ctsFase,
            hasta: localAIso(ctsHasta),
          },
          accessToken,
        );
      }

      setExito('Temas actualizados. El sitio público los aplicará en su próxima carga.');
      setTimeout(() => setExito(''), 4000);
    } catch (err) {
      setError(err?.message || 'No se pudo guardar la configuración de temas');
    } finally {
      setGuardando(false);
    }
  };

  if (!puedeGestionarTemas) return null;

  return (
    <div>
      <div className="flex items-center justify-between gap-4 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Gestor de temas</h1>
          <p className="text-sm text-gray-500 mt-1">
            Controla qué temas y efectos del sitio público están visibles.
          </p>
        </div>
        <button
          type="button"
          onClick={guardar}
          disabled={guardando || cargando}
          className="flex items-center gap-2 px-4 py-2 bg-brand text-white rounded-lg text-sm font-semibold hover:bg-brand-dark transition-colors shrink-0 disabled:opacity-50"
        >
          {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Guardar
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg mb-4">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}
      {exito && (
        <div className="flex items-center gap-2 bg-green-50 text-green-700 text-sm px-4 py-3 rounded-lg mb-4">
          <Check className="w-4 h-4 shrink-0" />
          {exito}
        </div>
      )}

      {cargando ? (
        <div className="flex items-center gap-2 text-sm text-gray-500 py-10">
          <Loader2 className="w-4 h-4 animate-spin" /> Cargando temas…
        </div>
      ) : (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-lg bg-orange-50 text-orange-500 flex items-center justify-center shrink-0">
                  <Ghost className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-semibold text-gray-900">Tema Halloween</h2>
                  <p className="text-sm text-gray-500 mt-1 max-w-lg">
                    Cursor, sonidos y fantasmas del tema Halloween.
                  </p>
                </div>
              </div>
              <Interruptor activo={activo} onChange={() => setActivo((actual) => !actual)} />
            </div>
            {activo && (
              <div className="pt-5">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Variante de color</h3>
                <div className="flex flex-wrap gap-3">
                  {VARIANTES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setVariante(item.id)}
                      className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-medium ${
                        variante === item.id
                          ? 'border-brand bg-brand/5 text-brand'
                          : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full border border-black/10" style={{ background: item.color }} />
                      {item.etiqueta}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-lg bg-green-50 text-brand flex items-center justify-center shrink-0">
                  <Zap className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-semibold text-gray-900">Tema Cyber Wow</h2>
                  <p className="text-sm text-gray-500 mt-1 max-w-lg">
                    Afiche de feria: verde Brand con rojizo en descuentos y contador regresivo. Se apaga solo al llegar la fecha límite.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <label className="flex flex-col text-xs font-medium text-gray-500">
                  Se desactiva el
                  <input
                    type="datetime-local"
                    value={cyberHasta}
                    onChange={(e) => setCyberHasta(e.target.value)}
                    className="mt-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-700"
                  />
                </label>
                {cyberHasta && (
                  <button
                    type="button"
                    onClick={() => setCyberHasta('')}
                    className="text-xs text-gray-500 hover:text-gray-700 underline"
                  >
                    Quitar
                  </button>
                )}
                <Interruptor activo={cyberActivo} onChange={() => setCyberActivo((actual) => !actual)} />
              </div>
            </div>
            {cyberActivo && (
              <div className="pt-5">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Variante de color</h3>
                <div className="flex flex-wrap gap-3">
                  {VARIANTES_CYBERWOW.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCyberVariante(item.id)}
                      className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-medium ${
                        cyberVariante === item.id
                          ? 'border-brand bg-brand/5 text-brand'
                          : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full border border-black/10" style={{ background: item.color }} />
                      {item.etiqueta}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
          <section className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-lg bg-yellow-50 text-yellow-600 flex items-center justify-center shrink-0">
                  <Gift className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-semibold text-gray-900">Tema aniversario</h2>
                  <p className="text-sm text-gray-500 mt-1 max-w-lg">
                    Atmósfera, efectos y promociones visuales de aniversario.
                  </p>
                </div>
              </div>
              <Interruptor
                activo={aniversarioActivo}
                onChange={() => setAniversarioActivo((actual) => !actual)}
              />
            </div>
          </section>
          <section className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-lg bg-red-50 text-[#8e2c2b] flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-semibold text-gray-900">Tema ExpoChina</h2>
                  <p className="text-sm text-gray-500 mt-1 max-w-lg">
                    Masa roja con acentos brand, sello EXPOCHINA y loader propio. Se apaga solo al llegar la fecha limite.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <label className="flex flex-col text-xs font-medium text-gray-500">
                  Se desactiva el
                  <input
                    type="datetime-local"
                    value={expoHasta}
                    onChange={(e) => setExpoHasta(e.target.value)}
                    className="mt-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-700"
                  />
                </label>
                {expoHasta && (
                  <button
                    type="button"
                    onClick={() => setExpoHasta('')}
                    className="text-xs text-gray-500 hover:text-gray-700 underline"
                  >
                    Quitar
                  </button>
                )}
                <Interruptor activo={expoActivo} onChange={() => setExpoActivo((actual) => !actual)} />
              </div>
            </div>
          </section>

          <section className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-lg bg-emerald-50 text-brand flex items-center justify-center shrink-0">
                  <Wallet className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-semibold text-gray-900">Tema CTS</h2>
                  <p className="text-sm text-gray-500 mt-1 max-w-lg">
                    Barra rotativa sobre el menú, banners por perfil de inversión en la
                    cuadrícula de productos y botón de WhatsApp con asesoría. En
                    automático sigue el calendario: CTS 16-19 y previa 20-22 de
                    noviembre. Black Friday va aparte, con su propio interruptor.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <label className="flex flex-col text-xs font-medium text-gray-500">
                  Se desactiva el
                  <input
                    type="datetime-local"
                    value={ctsHasta}
                    onChange={(e) => setCtsHasta(e.target.value)}
                    className="mt-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-700"
                  />
                </label>
                {ctsHasta && (
                  <button
                    type="button"
                    onClick={() => setCtsHasta('')}
                    className="text-xs text-gray-500 hover:text-gray-700 underline"
                  >
                    Quitar
                  </button>
                )}
              </div>
            </div>

            <div className="pt-5">
              <h3 className="text-sm font-semibold text-gray-700 mb-3">Estado</h3>
              <div className="flex flex-wrap gap-2">
                {[
                  { id: null, etiqueta: 'Automático (fechas)' },
                  { id: true, etiqueta: 'Encendido' },
                  { id: false, etiqueta: 'Apagado' },
                ].map((opcion) => (
                  <button
                    key={String(opcion.id)}
                    type="button"
                    onClick={() => setCtsActivo(opcion.id)}
                    className={`px-4 py-2.5 rounded-lg border text-sm font-medium ${
                      ctsActivo === opcion.id
                        ? 'border-brand bg-brand/5 text-brand'
                        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {opcion.etiqueta}
                  </button>
                ))}
              </div>

              <h3 className="text-sm font-semibold text-gray-700 mt-5 mb-3">Fase</h3>
              <div className="flex flex-wrap gap-2">
                {FASES_CTS.map((fase) => (
                  <button
                    key={fase.id}
                    type="button"
                    onClick={() => setCtsFase(fase.id)}
                    className={`px-4 py-2.5 rounded-lg border text-sm font-medium ${
                      ctsFase === fase.id
                        ? 'border-brand bg-brand/5 text-brand'
                        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {fase.etiqueta}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-lg bg-gray-900 text-[#FFC72C] flex items-center justify-center shrink-0">
                  <Tag className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-semibold text-gray-900">Tema Black Friday</h2>
                  <p className="text-sm text-gray-500 mt-1 max-w-lg">
                    Menú y pie verdes, hero negro en la portada, vitrina de ofertas y
                    precios con "Ahorras" en la tienda, y loader propio. Independiente
                    del tema CTS. Encendido, se ve entre las dos fechas (sin fecha de
                    inicio arranca ya; sin fecha de fin no se apaga solo).
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <label className="flex flex-col text-xs font-medium text-gray-500">
                  Se activa el
                  <input
                    type="datetime-local"
                    value={bfDesde}
                    onChange={(e) => setBfDesde(e.target.value)}
                    className="mt-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-700"
                  />
                </label>
                <label className="flex flex-col text-xs font-medium text-gray-500">
                  Se desactiva el
                  <input
                    type="datetime-local"
                    value={bfHasta}
                    onChange={(e) => setBfHasta(e.target.value)}
                    className="mt-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-700"
                  />
                </label>
                {(bfDesde || bfHasta) && (
                  <button
                    type="button"
                    onClick={() => {
                      setBfDesde('');
                      setBfHasta('');
                    }}
                    className="text-xs text-gray-500 hover:text-gray-700 underline"
                  >
                    Quitar fechas
                  </button>
                )}
                <Interruptor activo={bfActivo} onChange={() => setBfActivo((actual) => !actual)} />
              </div>
            </div>
          </section>

          <section className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-lg bg-[#a3141b] text-[#FFC72C] flex items-center justify-center shrink-0">
                  <Gift className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-semibold text-gray-900">Tema Previo a Navidad</h2>
                  <p className="text-sm text-gray-500 mt-1 max-w-lg">
                    Barra superior, portada del home y página /navidad con el sorteo de
                    cajas navideñas, la bicicleta infantil y las tiendas de Comas y
                    Salamanca. Encendido, se ve entre las dos fechas (sin fecha de inicio
                    arranca ya; sin fecha de fin se apaga el 13 de diciembre).
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <label className="flex flex-col text-xs font-medium text-gray-500">
                  Se activa el
                  <input
                    type="datetime-local"
                    value={navDesde}
                    onChange={(e) => setNavDesde(e.target.value)}
                    className="mt-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-700"
                  />
                </label>
                <label className="flex flex-col text-xs font-medium text-gray-500">
                  Se desactiva el
                  <input
                    type="datetime-local"
                    value={navHasta}
                    onChange={(e) => setNavHasta(e.target.value)}
                    className="mt-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-700"
                  />
                </label>
                {(navDesde || navHasta) && (
                  <button
                    type="button"
                    onClick={() => {
                      setNavDesde('');
                      setNavHasta('');
                    }}
                    className="text-xs text-gray-500 hover:text-gray-700 underline"
                  >
                    Quitar fechas
                  </button>
                )}
                <Interruptor activo={navActivo} onChange={() => setNavActivo((actual) => !actual)} />
              </div>
            </div>
          </section>

          <section className="bg-white rounded-xl border border-dashed border-gray-300 p-6">
            <h2 className="font-semibold text-gray-900">Probar en mi navegador</h2>
            <p className="text-sm text-gray-500 mt-1 max-w-2xl">
              Enciende o apaga temas solo en tu navegador, sin cambiar lo que ve el público
              ni usar el botón Guardar. Abre el sitio con el enlace de abajo; allí aparece un
              aviso "Prueba local" con el botón "Volver a la web" para deshacerlo.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {TEMAS_PRUEBA.map((tema) => (
                <label key={tema.id} className="flex flex-col text-xs font-medium text-gray-500">
                  {tema.etiqueta}
                  <select
                    value={prueba[tema.id] || 'x'}
                    onChange={(e) => setPrueba((actual) => ({ ...actual, [tema.id]: e.target.value }))}
                    className="mt-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-700"
                  >
                    {ESTADOS_PRUEBA.map((estado) => (
                      <option key={estado.id} value={estado.id}>
                        {estado.etiqueta}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={urlPrueba(SITIO_LOCAL, prueba)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg bg-gray-900 text-white text-sm font-semibold hover:bg-gray-800"
              >
                Abrir sitio local (localhost:5173)
              </a>
              <a
                href={urlPrueba(SITIO_PUBLICADO, prueba)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm font-semibold hover:bg-gray-50"
              >
                Abrir web publicada (solo en mi navegador)
              </a>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
