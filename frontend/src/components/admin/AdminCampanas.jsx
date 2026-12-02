import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAbility } from '@casl/react';
import { useAuth } from '../../contexts/AuthContext';
import { decisionesAPI } from '../../lib/api';
import { fetchProductos } from '../../lib/productos';
import { FORMATOS, VERDE_MARCA, formatoPrecio, nombreArchivo, partirLineas } from '../../lib/piezas';
import { Download, Image, Loader2, Radio, RefreshCw, Search } from '../../lib/icons';

// Campañas: tablero en vivo (clics en piezas de campaña, búsquedas, últimas
// 48 h; requiere decisiones:read) y generador de piezas (solo frontend: lee
// el catálogo público de Supabase y dibuja en un <canvas>).

// ------------------------------------------------------------
// Tablero en vivo
// ------------------------------------------------------------
const ETIQUETA_ACCION = {
  portada: 'Portada', ver_ofertas: 'Ver ofertas', whatsapp: 'WhatsApp', filtro_dia: 'Filtro del día', video: 'Video', lead: 'Lead', sin_accion: 'Sin acción',
};
const horaCorta = (iso) => new Date(iso).toLocaleString('es-PE', { timeZone: 'America/Lima', weekday: 'short', hour: '2-digit' });

function EnVivo() {
  const { accessToken } = useAuth();
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);

  const cargar = useCallback(() => {
    setCargando(true);
    decisionesAPI.enVivo(accessToken)
      .then((d) => { setDatos(d); setError(''); })
      .catch((err) => setError(err?.error || 'No se pudo cargar el tablero.'))
      .finally(() => setCargando(false));
  }, [accessToken]);

  // El backend cachea 5 minutos: refrescar más seguido no trae nada nuevo.
  useEffect(() => {
    cargar();
    const id = window.setInterval(cargar, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [cargar]);

  const maxSerie = useMemo(() => Math.max(1, ...(datos?.serie || []).map((s) => Math.max(s.clics, s.vistas))), [datos]);

  if (cargando && !datos) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-brand" /></div>;
  if (error) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!datos) return null;
  if (datos.sinDatos) {
    return (
      <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500">
        Sin datos aún: {datos.eventosActivado ? 'no hubo clics ni visitas en las últimas 48 horas.' : 'la captura de eventos del sitio (eventos_web) todavía no está activada.'}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-gray-500">Últimas {datos.horas} horas. Se actualiza cada 5 minutos.</p>
        <button type="button" onClick={cargar} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50">
          <RefreshCw className="h-3.5 w-3.5" /> Actualizar
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-gray-500">Clics en campaña</p>
          <p className="mt-1 text-2xl font-bold text-gray-900">{datos.totalClics}</p>
        </div>
        <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-gray-500">Últimas 24 h</p>
          <p className="mt-1 text-2xl font-bold text-gray-900">{datos.acciones.reduce((s, a) => s + a.ultimas24, 0)}</p>
        </div>
        <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-gray-500">Vistas de producto</p>
          <p className="mt-1 text-2xl font-bold text-gray-900">{datos.serie.reduce((s, h) => s + h.vistas, 0)}</p>
        </div>
        <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-gray-500">Búsquedas (hoy y ayer)</p>
          <p className="mt-1 text-2xl font-bold text-gray-900">{datos.busquedas.top.reduce((s, b) => s + b.veces, 0)}</p>
        </div>
      </div>

      <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <h3 className="mb-1 text-sm font-bold text-gray-900">Por hora</h3>
        <p className="mb-3 text-[11px] text-gray-400"><span className="inline-block h-2 w-2 rounded-sm bg-brand" /> clics de campaña <span className="ml-2 inline-block h-2 w-2 rounded-sm bg-gray-300" /> vistas de producto</p>
        <div className="flex h-40 items-end gap-[2px]">
          {datos.serie.map((h) => (
            <div key={h.hora} className="flex h-full flex-1 items-end gap-px" title={`${horaCorta(h.hora)}: ${h.clics} clics, ${h.vistas} vistas`}>
              <div className="flex-1 rounded-t bg-gray-300" style={{ height: `${(h.vistas / maxSerie) * 100}%` }} />
              <div className="flex-1 rounded-t bg-brand" style={{ height: `${(h.clics / maxSerie) * 100}%` }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-gray-400">
          <span>{horaCorta(datos.serie[0].hora)}</span><span>{horaCorta(datos.serie.at(-1).hora)}</span>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-sm font-bold text-gray-900">Clics por pieza</h3>
          {datos.acciones.length ? (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-gray-500"><th className="pb-1">Acción</th><th className="text-right">48 h</th><th className="text-right">24 h</th><th className="text-right">24 h previas</th></tr></thead>
              <tbody>
                {datos.acciones.map((a) => (
                  <tr key={a.accion} className="border-t">
                    <td className="py-1.5">{ETIQUETA_ACCION[a.accion] || a.accion}</td>
                    <td className="text-right font-semibold">{a.clics}</td>
                    <td className="text-right">{a.ultimas24}</td>
                    <td className="text-right text-gray-500">{a.previas24}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-gray-500">Sin clics de campaña.</p>}
        </section>
        <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-sm font-bold text-gray-900">Páginas con más clics</h3>
          {datos.rutas.length ? (
            <ul className="space-y-1 text-sm">
              {datos.rutas.map((r) => <li key={r.ruta} className="flex justify-between gap-2"><span className="truncate text-gray-700">{r.ruta}</span><span className="font-semibold">{r.clics}</span></li>)}
            </ul>
          ) : <p className="text-sm text-gray-500">Sin datos.</p>}
        </section>
        <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
          <h3 className="mb-3 flex items-center gap-1 text-sm font-bold text-gray-900"><Search className="h-4 w-4" /> Lo más buscado</h3>
          {!datos.busquedas.activado ? <p className="text-sm text-gray-500">El registro de búsquedas aún no está activado.</p>
            : datos.busquedas.top.length ? (
              <ul className="space-y-1 text-sm">
                {datos.busquedas.top.map((b) => (
                  <li key={b.consulta} className="flex justify-between gap-2">
                    <span className="truncate text-gray-700">{b.consulta}{b.sin_resultados > 0 && <span className="ml-1 text-xs text-red-600">({b.sin_resultados} sin resultados)</span>}</span>
                    <span className="font-semibold">{b.veces}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-gray-500">Sin búsquedas hoy ni ayer.</p>}
        </section>
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Generador de piezas
// ------------------------------------------------------------
const FUENTE = 'Arial, Helvetica, sans-serif';

function cargarImagen(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new window.Image();
    // Sin CORS en el origen de la imagen el lienzo quedaría "tainted" y no
    // se podría descargar: con crossOrigin la carga falla y se dibuja sin foto.
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function dibujarPieza(ctx, { ancho, alto }, { titular, subtitulo, precio, precioAntes, etiqueta, pie }, foto) {
  const m = 72;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, ancho, alto);

  // Franja superior con la marca y la etiqueta de campaña.
  const banda = Math.round(alto * (alto > ancho ? 0.08 : 0.12));
  ctx.fillStyle = VERDE_MARCA;
  ctx.fillRect(0, 0, ancho, banda);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(banda * 0.42)}px ${FUENTE}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('GreenLine', m, banda / 2);
  if (etiqueta) {
    ctx.font = `bold ${Math.round(banda * 0.3)}px ${FUENTE}`;
    const w = ctx.measureText(etiqueta).width + 48;
    const h = banda * 0.55;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(ancho - m - w, (banda - h) / 2, w, h, h / 2);
    ctx.fill();
    ctx.fillStyle = VERDE_MARCA;
    ctx.fillText(etiqueta, ancho - m - w + 24, banda / 2);
  }

  // Foto del producto (contain) en la zona central.
  const fotoTop = banda + 40;
  const fotoAlto = Math.round(alto * (alto > ancho ? 0.45 : 0.42));
  if (foto) {
    const escala = Math.min((ancho - 2 * m) / foto.width, fotoAlto / foto.height);
    const w = foto.width * escala;
    const h = foto.height * escala;
    ctx.drawImage(foto, (ancho - w) / 2, fotoTop + (fotoAlto - h) / 2, w, h);
  } else {
    ctx.fillStyle = '#f3f4f6';
    ctx.fillRect(m, fotoTop, ancho - 2 * m, fotoAlto);
  }

  // Textos.
  ctx.textBaseline = 'alphabetic';
  let y = fotoTop + fotoAlto + 100;
  ctx.fillStyle = '#111827';
  ctx.font = `bold 72px ${FUENTE}`;
  for (const linea of partirLineas(titular, (t) => ctx.measureText(t).width, ancho - 2 * m, 2)) {
    ctx.fillText(linea, m, y);
    y += 82;
  }
  if (subtitulo) {
    ctx.fillStyle = '#4b5563';
    ctx.font = `40px ${FUENTE}`;
    for (const linea of partirLineas(subtitulo, (t) => ctx.measureText(t).width, ancho - 2 * m, 2)) {
      ctx.fillText(linea, m, y);
      y += 50;
    }
  }
  if (precio) {
    y += 70;
    ctx.fillStyle = VERDE_MARCA;
    ctx.font = `bold 104px ${FUENTE}`;
    ctx.fillText(precio, m, y);
    if (precioAntes) {
      const x = m + ctx.measureText(precio).width + 36;
      ctx.fillStyle = '#9ca3af';
      ctx.font = `44px ${FUENTE}`;
      ctx.fillText(precioAntes, x, y);
      const w = ctx.measureText(precioAntes).width;
      ctx.fillRect(x, y - 16, w, 4);
    }
  }

  // Pie con el llamado a la acción.
  const pieAlto = Math.round(alto * (alto > ancho ? 0.07 : 0.1));
  ctx.fillStyle = VERDE_MARCA;
  ctx.fillRect(0, alto - pieAlto, ancho, pieAlto);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(pieAlto * 0.36)}px ${FUENTE}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(pie || 'www.glperu.com', ancho / 2, alto - pieAlto / 2);
  ctx.textAlign = 'left';
}

function Generador() {
  const canvasRef = useRef(null);
  const [productos, setProductos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [slug, setSlug] = useState('');
  const [formato, setFormato] = useState('post');
  const [fotoIdx, setFotoIdx] = useState(0);
  const [textos, setTextos] = useState({ titular: '', subtitulo: '', precio: '', precioAntes: '', etiqueta: '', pie: 'www.glperu.com' });
  const [sinFoto, setSinFoto] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchProductos().then((lista) => setProductos(lista || [])).finally(() => setCargando(false));
  }, []);

  const producto = productos.find((p) => p.slug === slug) || null;
  const fotos = producto?.imagenes || [];

  const elegirProducto = (nuevo) => {
    setSlug(nuevo);
    const p = productos.find((x) => x.slug === nuevo);
    if (!p) return;
    const principal = Math.max(0, (p.imagenes || []).findIndex((i) => i.es_principal));
    setFotoIdx(principal);
    const antes = Number(p.precio_original) > Number(p.precio_actual) ? formatoPrecio(p.precio_original) : '';
    setTextos((t) => ({ ...t, titular: p.nombre, precio: formatoPrecio(p.precio_actual), precioAntes: antes }));
  };

  const f = FORMATOS[formato];
  const foto = fotos[fotoIdx];

  useEffect(() => {
    let cancelado = false;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    cargarImagen(foto?.src_alta_resolucion || foto?.src).then((img) => {
      if (cancelado) return;
      setSinFoto(Boolean(foto) && !img);
      dibujarPieza(canvas.getContext('2d'), f, textos, img);
    });
    return () => { cancelado = true; };
  }, [f, textos, foto]);

  const descargar = () => {
    setError('');
    try {
      canvasRef.current.toBlob((blob) => {
        if (!blob) {
          setError('No se pudo generar la imagen.');
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nombreArchivo(producto?.nombre || textos.titular, formato);
        a.click();
        URL.revokeObjectURL(url);
      }, 'image/png');
    } catch {
      setError('El navegador bloqueó la descarga de la imagen (foto de otro origen).');
    }
  };

  const campo = (clave) => (e) => setTextos((t) => ({ ...t, [clave]: e.target.value }));
  const entrada = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm';

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(280px,380px)_1fr]">
      <div className="space-y-3 rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <label className="block text-sm font-semibold text-gray-700">Producto
          <select value={slug} onChange={(e) => elegirProducto(e.target.value)} className={`mt-1 ${entrada}`} disabled={cargando}>
            <option value="">{cargando ? 'Cargando catálogo...' : 'Elige un producto'}</option>
            {productos.map((p) => <option key={p.slug} value={p.slug}>{p.nombre}</option>)}
          </select>
        </label>
        {fotos.length > 1 && (
          <div>
            <p className="text-sm font-semibold text-gray-700">Foto</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {fotos.map((img, i) => (
                <button key={img.id || i} type="button" onClick={() => setFotoIdx(i)} className={`h-14 w-14 overflow-hidden rounded-lg border-2 ${i === fotoIdx ? 'border-brand' : 'border-transparent'}`}>
                  <img src={img.src} alt={img.color || ''} className="h-full w-full object-contain" />
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="block text-sm font-semibold text-gray-700">Titular
          <input value={textos.titular} onChange={campo('titular')} maxLength={60} className={`mt-1 ${entrada}`} />
        </label>
        <label className="block text-sm font-semibold text-gray-700">Texto secundario
          <input value={textos.subtitulo} onChange={campo('subtitulo')} maxLength={90} placeholder="Ej.: Batería extraíble, hasta 60 km" className={`mt-1 ${entrada}`} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm font-semibold text-gray-700">Precio
            <input value={textos.precio} onChange={campo('precio')} maxLength={20} className={`mt-1 ${entrada}`} />
          </label>
          <label className="block text-sm font-semibold text-gray-700">Precio antes
            <input value={textos.precioAntes} onChange={campo('precioAntes')} maxLength={20} className={`mt-1 ${entrada}`} />
          </label>
        </div>
        <label className="block text-sm font-semibold text-gray-700">Etiqueta de campaña
          <input value={textos.etiqueta} onChange={campo('etiqueta')} maxLength={24} placeholder="Ej.: Navidad" className={`mt-1 ${entrada}`} />
        </label>
        <label className="block text-sm font-semibold text-gray-700">Pie
          <input value={textos.pie} onChange={campo('pie')} maxLength={50} className={`mt-1 ${entrada}`} />
        </label>
        <div className="flex gap-2">
          {Object.values(FORMATOS).map((x) => (
            <button key={x.id} type="button" onClick={() => setFormato(x.id)} className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${formato === x.id ? 'bg-brand text-white' : 'border border-gray-200 text-gray-600'}`}>
              {x.etiqueta}
            </button>
          ))}
        </div>
        <button type="button" onClick={descargar} disabled={!textos.titular} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
          <Download className="h-4 w-4" /> Descargar PNG
        </button>
        {sinFoto && <p className="text-xs text-amber-700">No se pudo usar la foto (el servidor de imágenes no permite usarla en el lienzo). La pieza sale sin foto.</p>}
        {error && <p className="text-xs text-red-700">{error}</p>}
        <p className="text-xs text-gray-500">Revisa precios y textos antes de publicar: la pieza no se guarda en ningún lado.</p>
      </div>
      <div className="flex items-start justify-center rounded-xl border border-gray-100 bg-gray-50 p-4">
        <canvas
          ref={canvasRef}
          width={f.ancho}
          height={f.alto}
          className="h-auto max-h-[75vh] w-auto max-w-full rounded-lg shadow"
          style={{ aspectRatio: `${f.ancho} / ${f.alto}` }}
        />
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Página
// ------------------------------------------------------------
export default function AdminCampanas() {
  const ability = useAbility();
  const pestanas = [
    { id: 'en-vivo', label: 'En vivo', icon: Radio, ver: ability.can('read', 'decisiones') },
    { id: 'piezas', label: 'Generador de piezas', icon: Image, ver: true },
  ].filter((p) => p.ver);
  const [pestana, setPestana] = useState(pestanas[0].id);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Campañas</h2>
        <p className="text-sm text-gray-500">Cómo responde el sitio a la campaña y piezas listas para redes.</p>
      </div>
      <div className="flex flex-wrap gap-2 border-b border-gray-100 pb-2">
        {pestanas.map(({ id, label, icon: Icono }) => (
          <button key={id} type="button" onClick={() => setPestana(id)} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${pestana === id ? 'bg-brand text-white' : 'text-gray-600 hover:bg-gray-100'}`}>
            <Icono className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      {pestana === 'en-vivo' ? <EnVivo /> : <Generador />}
    </div>
  );
}
