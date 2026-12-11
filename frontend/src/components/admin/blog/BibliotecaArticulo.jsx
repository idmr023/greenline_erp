import { useState, useEffect, useCallback } from 'react';
import { listarImagenesBlog } from '../../../lib/blogUpload';
import { versionarImagen } from '../../../lib/images';
import { Check, Copy, Plus, RefreshCw, Image as ImageIcon } from '../../../lib/icons';

// Imágenes ya subidas a la carpeta del artículo (assets/imagenes/articulos/<slug>/),
// vengan de la portada, de los bloques o de la galería.
export default function BibliotecaArticulo({ slug, ocupado, portadaUrl, galeriaUrls, onUsarPortada, onAgregarGaleria }) {
  const [imagenes, setImagenes] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const [copiada, setCopiada] = useState('');

  const cargar = useCallback(async () => {
    if (!slug) {
      setImagenes([]);
      return;
    }
    setCargando(true);
    setError('');
    try {
      setImagenes(await listarImagenesBlog(slug));
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, [slug]);

  // Recarga al cambiar el slug (con pausa para no pedir en cada tecla) y al terminar una subida.
  useEffect(() => {
    if (ocupado) return;
    const t = setTimeout(cargar, 400);
    return () => clearTimeout(t);
  }, [cargar, ocupado]);

  const copiar = async (url) => {
    await navigator.clipboard.writeText(url);
    setCopiada(url);
    setTimeout(() => setCopiada(''), 1500);
  };

  if (!slug) {
    return <p className="text-sm text-gray-500">Escribe el título o el slug para ver las imágenes del artículo.</p>;
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs text-gray-500">
          Carpeta: <code>articulos/{slug}/</code> · {imagenes.length} imagen{imagenes.length === 1 ? '' : 'es'}
        </p>
        <button
          type="button"
          onClick={cargar}
          disabled={cargando}
          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs border border-gray-200 rounded-lg text-gray-600 hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className="w-3 h-3" />
          {cargando ? 'Cargando...' : 'Actualizar'}
        </button>
      </div>

      {error && <p className="text-xs text-red-600 mb-2">{error}</p>}

      {!cargando && !error && imagenes.length === 0 && (
        <p className="text-sm text-gray-500">Todavía no hay imágenes subidas para este artículo.</p>
      )}

      {imagenes.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {imagenes.map((img) => {
            const esPortada = portadaUrl === img.url;
            const enGaleria = galeriaUrls.includes(img.url);
            return (
              <div key={img.nombre} className="border border-gray-200 rounded-lg overflow-hidden bg-white">
                <a href={img.url} target="_blank" rel="noreferrer">
                  <img src={versionarImagen(img.url)} alt="" loading="lazy" className="w-full h-28 object-cover" />
                </a>
                <div className="px-2 py-1 text-[11px] text-gray-500 flex justify-between">
                  <span>{img.creado ? new Date(img.creado).toLocaleDateString('es-PE') : ''}</span>
                  <span>{img.tamano || ''}</span>
                </div>
                <div className="flex border-t border-gray-100 text-[11px]">
                  <button
                    type="button"
                    onClick={() => onUsarPortada(img.url)}
                    disabled={esPortada}
                    className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 text-gray-600 hover:bg-gray-50 disabled:text-brand disabled:font-semibold"
                    title="Usar como portada"
                  >
                    <ImageIcon className="w-3 h-3" />
                    {esPortada ? 'Es portada' : 'Portada'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAgregarGaleria(img.url)}
                    disabled={enGaleria}
                    className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 border-l border-gray-100 text-gray-600 hover:bg-gray-50 disabled:text-brand disabled:font-semibold"
                    title="Agregar a la galería"
                  >
                    <Plus className="w-3 h-3" />
                    {enGaleria ? 'En galería' : 'Galería'}
                  </button>
                  <button
                    type="button"
                    onClick={() => copiar(img.url)}
                    className="px-2 inline-flex items-center justify-center border-l border-gray-100 text-gray-600 hover:bg-gray-50"
                    title="Copiar URL (para un bloque de imagen)"
                  >
                    {copiada === img.url ? <Check className="w-3 h-3 text-brand" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
