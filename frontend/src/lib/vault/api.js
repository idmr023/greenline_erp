/**
 * Capa de datos de la bóveda — Bóveda Segura V5 §10, §21, §22, §23.
 *
 * Va directamente a Supabase, igual que el resto de datos del panel
 * (`AdminBlog`, `AdminProductos`): la autorización la impone el RLS de la
 * fila (§20), no el cliente. Aquí SÓLO se mueven ciphertext y metadatos —
 * ningún byte descifrado pasa por este módulo.
 *
 * Esquema (migración única `20260930120000_boveda_segura_v5_completa.sql`
 * en el repo hermano `greenline`):
 *
 *   greenline_vaults        salt + parámetros KDF del propietario
 *   greenline_vault_keys    DEKs envueltas (envelope, §7)
 *   greenline_vault_items   items cifrados + revisión anti-replay (§8.3)
 *   greenline_vault_events  auditoría append-only sin secretos (§23)
 */

import { supabase } from '../supabase';
import { aBase64Url, desdeBase64Url } from './random';
import { ARGON2 } from './params';

export const TABLAS = Object.freeze({
  bovedas: 'greenline_vaults',
  claves: 'greenline_vault_keys',
  items: 'greenline_vault_items',
  eventos: 'greenline_vault_events',
  // --- Fase 5.1 (§6.2, §26) ---
  clavesPar: 'greenline_vault_user_keys',
  pubs: 'greenline_vault_user_pubs',
  shares: 'greenline_vault_shares',
  // --- Acceso por usuario sin maestra (solicitud + concesión) ---
  acceso: 'greenline_vault_acceso',
  // --- Equipo (§40): catálogo de categorías de la bóveda ---
  categorias: 'boveda_categorias',
});

/** Errores que la UI debe tratar como «la migración no está aplicada». */
export class ErrorSinMigracion extends Error {
  constructor(tabla) {
    super(
      `La tabla «${tabla}» no existe todavía en Supabase. ` +
        'Aplica la migración de bóveda en el repo hermano (supabase/migrations).',
    );
    this.name = 'ErrorSinMigracion';
    this.tabla = tabla;
  }
}

export class ErrorRls extends Error {
  constructor(mensaje = 'RLS denegó la operación sobre la bóveda') {
    super(mensaje);
    this.name = 'ErrorRls';
  }
}

/**
 * §40 — la columna `greenline_vault_items.roles_visibles` (qué roles ven la
 * contraseña de cada secreto) es opcional: existe desde la migración del
 * repo hermano y puede no estar aplicada todavía.
 *
 * Se sondea en vez de asumirla para que la bóveda siga funcionando (guardar,
 * editar, eliminar) aunque la restricción por rol no esté disponible: la
 * función de acceso es unaMejora, no un requisito. Cuando la columna no
 * existe, el panel la oculta y avisa — nunca se guarda un secreto con una
 * restricción que la base de datos no va a honorar (fail-open silencioso).
 */
let rolesVisiblesDisponibles = null;

export async function soportaRolesVisibles() {
  if (rolesVisiblesDisponibles !== null) return rolesVisiblesDisponibles;
  try {
    const { error } = await supabase
      .from(TABLAS.items)
      .select('id, roles_visibles')
      .limit(1);
    rolesVisiblesDisponibles = !error;
  } catch {
    rolesVisiblesDisponibles = false;
  }
  return rolesVisiblesDisponibles;
}

/** ¿El error viene de que la columna `roles_visibles` no existe todavía? */
function esColumnaRolesVisiblesAusente(error) {
  const codigo = error?.code || '';
  const texto = String(error?.message || '');
  return (
    codigo === 'PGRST204' ||
    /column .*roles_visibles.* does not exist/i.test(texto) ||
    /roles_visibles/i.test(texto) && /does not exist|no existe/i.test(texto)
  );
}

function traducir(error, tabla) {
  const codigo = error?.code || '';
  const texto = String(error?.message || '');
  if (codigo === 'PGRST205' || /does not exist|no existe|schema cache/i.test(texto)) {
    return new ErrorSinMigracion(tabla);
  }
  if (codigo === '42501' || codigo === 'PGRST301' || /row-level security|permission denied/i.test(texto)) {
    return new ErrorRls(texto);
  }
  return new Error(texto || 'Error de la bóveda');
}

async function consultar(tabla, operacion) {
  const { data, error } = await operacion();
  if (error) throw traducir(error, tabla);
  return data;
}

function aTexto(bytes) {
  return aBase64Url(bytes);
}

function aBytes(texto) {
  return desdeBase64Url(texto);
}

/** Reconstruye una envoltura almacenada (item o clave) a su forma en memoria. */
function envolturaDeFila(fila) {
  return {
    algorithm: fila.algorithm,
    nonce: aBytes(fila.nonce),
    ciphertext: aBytes(fila.ciphertext),
    tag: aBytes(fila.tag),
  };
}

function filaDeEnvoltura(envoltura) {
  return {
    algorithm: envoltura.algorithm,
    nonce: aTexto(envoltura.nonce),
    ciphertext: aTexto(envoltura.ciphertext),
    tag: aTexto(envoltura.tag),
  };
}

/**
 * `auth.uid()` de la sesión de Supabase. Es el `owner_id` del AAD (§8.1)
 * y el que exigen las políticas RLS (§20): el cliente no puede inventarlo.
 */
export async function obtenerOwnerId() {
  const { data } = await supabase.auth.getSession();
  const id = data?.session?.user?.id;
  if (!id) {
    throw new ErrorRls('No hay sesión de Supabase activa: la bóveda necesita auth.uid().');
  }
  return id;
}

/**
 * §10 — bootstrap: parámetros de derivación, envoltorio de la DEK e items.
 * Todo llega cifrado; el descifrado ocurre en el worker (§9).
 *
 * Se piden las envolturas `proposito='dek'` (vigentes) y, aparte, las
 * `dek_previa` de §27 R117, que sólo existen durante la ventana de
 * migración tras un cambio de maestra.
 *
 * §11 — con la KEK por usuario cada quién guarda SU envoltura:
 * `clave` es la que abre para MÍ (propia si existe; si no, la maestra
 * legado), `clavePropia` es la mía bajo mi contraseña de panel y
 * `migracionPendiente` avisa de que todavía no la tengo (modo migración).
 *
 * @returns {Promise<{boveda:object, propiaSinClave:boolean, propiaId:string|null, propiaReparable:boolean, clave:object|null, clavePropia:object|null, migracionPendiente:boolean, claves:Array, clavesPrevias:Array, items:Array, salt:Uint8Array|null}>}
 */
export async function cargarBoveda({ vaultId = null } = {}) {
  // Con bóvedas de equipo el RLS devuelve varias filas (la propia y las
  // donde soy miembro): elegir con `limit(1)` era arbitrario y podía no
  // coincidir con los items/claves de abajo. La propia tiene prioridad.
  let uid = null;
  try {
    uid = await obtenerOwnerId();
  } catch {
    // Sin sesión Supabase: las consultas de vuelven vacías igualmente.
  }

  const [{ data: bovedas, error: e1 }, { data: claves, error: e2 }, { data: previas, error: e2b }, { data: items, error: e3 }] =
    await Promise.all([
      supabase.from(TABLAS.bovedas).select('*').order('created_at', { ascending: true }),
      supabase.from(TABLAS.claves).select('*').is('revoked_at', null).eq('proposito', 'dek'),
      supabase.from(TABLAS.claves).select('*').is('revoked_at', null).eq('proposito', 'dek_previa'),
      supabase.from(TABLAS.items).select('*').is('deleted_at', null).order('created_at', { ascending: false }),
    ]);

//   console.log('[DIAGNÓSTICO BÓVEDA]', {
//   uid,
//   bovedas: (bovedas || []).map(v => ({
//     id: v.id,
//     owner_id: v.owner_id,
//   })),
//   claves: (claves || []).map(k => ({
//     vault_id: k.vault_id,
//     user_id: k.user_id,
//     fuente: k.fuente,
//     key_version: k.key_version,
//     revoked_at: k.revoked_at,
//   })),
//   errorBovedas: e1,
//   errorClaves: e2,
//   errorItems: e3,
// });

  if (e1) throw traducir(e1, TABLAS.bovedas);
  if (e2) throw traducir(e2, TABLAS.claves);
  if (e2b) throw traducir(e2b, TABLAS.claves);
  if (e3) throw traducir(e3, TABLAS.items);

  const visibles = bovedas || [];

  // Si la propia bóveda no tiene envoltorio de DEK vigente (creación que se
  // cortó a mitad: se insertó la fila y `guardarClave()` falló), elegirla deja
  // el desbloqueo sin salida — `clave` sale null y el panel no puede abrir
  // nada. En ese caso caemos a la primera visible que sí tenga clave; si no
  // hay ninguna, se mantiene la propia para que el aviso apunte a ella.
  const conClave = (v) => (claves || []).some((k) => k.vault_id === v.id);
  const propia = uid ? visibles.find((v) => v.owner_id === uid) : null;
  const propiaSinClave = Boolean(propia) && !conClave(propia);

  // «Reparable» = la propia existe pero no tiene NINGUNA clave (ni de este
  // propósito ni de otro, ni vigente ni revocada: si quedara una envoltura de
  // recuperación el material sigue siendo recuperable) y tampoco ningún item
  // (los borrados lógicos cuentan). Sólo se consulta si hace falta, así el
  // caso sano no paga ninguna petición extra.
  let propiaReparable = false;
  if (propiaSinClave && propia) {
    const [{ count: nClaves, error: eClaves }, { count: nItems, error: eItems }] = await Promise.all([
      supabase.from(TABLAS.claves).select('id', { count: 'exact', head: true }).eq('vault_id', propia.id),
      supabase.from(TABLAS.items).select('id', { count: 'exact', head: true }).eq('vault_id', propia.id),
    ]);
    propiaReparable = !eClaves && !eItems && nClaves === 0 && nItems === 0;
  }
  // La bóveda seleccionada debe compartir la misma DEK que las envolturas e
  // ítems que se cargan debajo. Elegir sólo la primera fila puede seleccionar
  // una bóveda vacía o sin una clave visible y provocar una creación paralela.
  const bovedaPreferida = vaultId ? visibles.find((v) => v.id === vaultId) : null;
  const boveda =
    (bovedaPreferida || null) ||
    (propia && conClave(propia) ? propia : null) ||
    visibles.find(conClave) ||
    propia ||
    visibles[0] ||
    null;

  const delVault = (fila) => Boolean(boveda) && fila.vault_id === boveda.id;
  const clavesVisibles = (claves || []).filter(
    (fila) => delVault(fila) && (fila.user_id === uid || fila.fuente === 'maestra'),
  );
  const previasVisibles = (previas || []).filter(delVault);
  const itemsVisibles = (items || []).filter(delVault);

  const aEnvoltura = (fila) => ({
    keyVersion: fila.key_version,
    envoltura: envolturaDeFila(fila),
    contexto: { vaultId: fila.vault_id, keyVersion: fila.key_version },
  });

  // §11 — con la envoltura POR USUARIO conviven dos familias de fila en la
  // misma bóveda:
  //  • PROPIA (user_id == yo, fuente='usuario'): se abre con MI contraseña
  //    de panel. Es la que desbloquea.
  //  • LEGADO (fuente='maestra'): la maestra de la bóveda. Sólo se usa en
  //    el modo de migración: tras un reset de contraseña se borran las
  //    envolturas propias y esta fila permite re-crearlas con la maestra.
  const esPropia = (fila) => fila.user_id === uid && fila.fuente === 'usuario';
  const mayorVersion = (filas) => filas.slice().sort((a, b) => b.key_version - a.key_version)[0] || null;
  const propias = clavesVisibles.filter(esPropia);
  const legado = clavesVisibles.filter((f) => f.fuente === 'maestra');
  const filaPropia = mayorVersion(propias);
  const filaLegado = mayorVersion(legado);
  const ownerId = boveda?.owner_id || null;
  const duenoSinClave = Boolean(ownerId)
    && !(clavesVisibles.some((fila) => fila.user_id === ownerId));
  // La que se usa para desbloquear: la propia si existe; si no, el legado.
  const filaClave = filaPropia || filaLegado;

  // console.log('[DIAGNÓSTICO SELECCIÓN DEK]', {
  //   uid,
  //   bovedaSeleccionada: boveda?.id,
  //   ownerBoveda: boveda?.owner_id,

  //   clavesVisibles: clavesVisibles.map(k => ({
  //     id: k.id,
  //     vault_id: k.vault_id,
  //     user_id: k.user_id,
  //     fuente: k.fuente,
  //     key_version: k.key_version,
  //     proposito: k.proposito,
  //     revoked_at: k.revoked_at,
  //   })),

  //   propias: propias.length,
  //   legado: legado.length,

  //   filaPropia: filaPropia?.id ?? null,
  //   filaLegado: filaLegado?.id ?? null,
  //   filaClave: filaClave?.id ?? null,

  //   clavePropiaEncontrada: Boolean(filaPropia),
  //   claveEncontrada: Boolean(filaClave),
  // });

  // `claves` es el conjunto que se reenvuelve bajo la recovery key (§25):
  // UNA envoltura por keyVersion (la propia pisa a la legado — envuelven la
  // MISMA DEK), para no chocar con el índice único de la tabla.
  const porVersion = new Map();
  for (const fila of clavesVisibles) {
    const previa = porVersion.get(fila.key_version);
    if (!previa || (esPropia(fila) && !esPropia(previa))) porVersion.set(fila.key_version, fila);
  }
  const clavesVigentes = [...porVersion.values()].map(aEnvoltura).sort((a, b) => a.keyVersion - b.keyVersion);
  const clavesPrevias = previasVisibles.map(aEnvoltura).sort((a, b) => a.keyVersion - b.keyVersion);

  return {
    boveda,
    bovedas: visibles.map(({ id, owner_id, created_at, nombre }) => ({ id, owner_id, created_at, nombre: nombre ?? null })),
    // La propia existe pero no tiene DEK vigente y se ha usado otra bóveda.
    propiaSinClave,
    // id de la propia (puede no ser la seleccionada) y si está vacía y sin
    // clave, con lo que el panel ofrece «Reparar bóveda» (borrarla).
    propiaId: propia?.id ?? null,
    propiaReparable,
    ownerId,
    duenoSinClave,
    // auth.uid() del que llama. Permite distinguir en UI si la bóveda es
    // suya (rekey §27 y recovery §25 son de propiedad en RLS).
    yo: uid,
    clave: filaClave ? aEnvoltura(filaClave) : null,
    // Mi envoltura bajo MI contraseña de panel (null = todavía no existe).
    clavePropia: filaPropia ? aEnvoltura(filaPropia) : null,
    // §11 — true = no tengo envoltura propia y sólo está la maestra legado:
    // el desbloqueo se ofrece en modo migración (maestra + contraseña de
    // panel) UNA sola vez; después se guarda la fila propia.
    migracionPendiente: Boolean(filaLegado) && !filaPropia,
    claves: clavesVigentes,
    clavesPrevias,
    items: itemsVisibles.map((fila) => ({
      id: fila.id,
      vaultId: fila.vault_id,
      revision: fila.revision,
      keyVersion: fila.key_version,
      creado: fila.created_at,
      actualizado: fila.updated_at,
      contexto: {
        vaultId: fila.vault_id,
        itemId: fila.id,
        ownerId: fila.owner_id,
        tenantId: fila.tenant_id,
        revision: fila.revision,
        keyVersion: fila.key_version,
      },
      envoltura: envolturaDeFila(fila),
      // roles_visibles: roles del servidor que pueden ver esta contraseña.
      // rolesVisibles: Array.isArray(fila.roles_visibles) ? fila.roles_visibles : null,
    })),
    parametros: boveda
      ? {
          nombre: boveda.kdf_name,
          m: boveda.kdf_m,
          t: boveda.kdf_t,
          p: boveda.kdf_p,
          dkLen: boveda.kdf_dklen,
          saltBytes: 16,
          version: boveda.kdf_version,
        }
      : null,
    /**
     * §27 R117 — snapshot de los parámetros ANTERIORES. Un cliente que
     * aún no ha recibido la maestra nueva puede abrir `clavesPrevias`
     * con esto hasta que expire la ventana y se ejecute
     * `revocarClavesPrevias()`.
     */
    parametrosPrevios:
      boveda?.prev_kdf_salt
        ? {
            nombre: boveda.kdf_name,
            m: boveda.prev_kdf_m,
            t: boveda.prev_kdf_t,
            p: boveda.prev_kdf_p,
            dkLen: boveda.prev_kdf_dklen,
            saltBytes: 16,
            version: boveda.kdf_version,
            vence: boveda.prev_kdf_expires_at,
            salt: aBytes(boveda.prev_kdf_salt),
          }
        : null,
    salt: boveda ? aBytes(boveda.kdf_salt) : null,
    bovedaId: boveda?.id ?? null,
    rekeyCount: boveda?.rekey_count ?? 0,

  };

}

/** §22 — crea la bóveda con su DEK recién envuelta (un solo paso atómico de cliente). */
export async function crearBoveda({
  id,
  salt,
  parametros,
  envolturaClave,
  keyVersion = 1,
  fuente = 'usuario',
  nombre = null,
}) {
  const nombreLimpio = typeof nombre === 'string' ? nombre.trim().slice(0, 80) : '';
  const fila = {
    ...(id ? { id } : {}),
    ...(nombreLimpio ? { nombre: nombreLimpio } : {}),
    kdf_name: ARGON2.nombre,
    kdf_salt: aTexto(salt),
    kdf_m: parametros.m,
    kdf_t: parametros.t,
    kdf_p: parametros.p,
    kdf_dklen: parametros.dkLen,
    kdf_version: parametros.version ?? 1,
    crypto_version: 1,
  };

  // supabase-js v2 devuelve un OBJETO { data, error }: destructurarlo como
  // array lanza «(intermediate value) is not iterable» DESPUÉS de ejecutarse
  // el INSERT, y eso dejaba bóvedas huérfanas sin su envoltorio de DEK.
  const { data: creada, error } = await supabase
    .from(TABLAS.bovedas)
    .insert(fila)
    .select()
    .single();
  if (error) throw traducir(error, TABLAS.bovedas);

  const idBoveda = creada?.id ?? id;
  try {
    if (!idBoveda) throw new Error('La bóveda se insertó pero no se devolvió su id.');
    await guardarClave(idBoveda, keyVersion, envolturaClave, { fuente });
  } catch (claveError) {
    // Compensación: una bóveda sin envoltorio no se puede abrir nunca
    // (§22). Si el borrado tampoco llega, queda la reparación manual.
    if (idBoveda) await supabase.from(TABLAS.bovedas).delete().eq('id', idBoveda);
    throw claveError;
  }
  return { boveda: creada, bovedaId: creada.id };
}

/** C1 — renombra la bóveda (sólo el dueño: RLS `vault_owner`). */
export async function renombrarBoveda(vaultId, nombre) {
  const limpio = String(nombre ?? '').trim().slice(0, 80);
  if (!limpio) throw new Error('El nombre no puede estar vacío.');
  const { error } = await supabase.from(TABLAS.bovedas).update({ nombre: limpio }).eq('id', vaultId);
  if (error) throw traducir(error, TABLAS.bovedas);
  return limpio;
}

/** §7 + §11 — guarda una DEK envuelta. `AAD` ya lleva `key_version` (R10). */
export async function guardarClave(vaultId, keyVersion, envoltura, { fuente = 'usuario' } = {}) {
  const fila = {
    vault_id: vaultId,
    key_version: keyVersion,
    proposito: 'dek',
    // §11 — por defecto, envuelta bajo la contraseña de PANEL del que
    // inserta (user_id es DEFAULT auth.uid()). `fuente='maestra'` sólo lo
    // escriben las migraciones legado.
    fuente,
    ...filaDeEnvoltura(envoltura),
  };
  return consultar(TABLAS.claves, () =>
    supabase.from(TABLAS.claves).insert(fila).select().single(),
  );
}

/**
 * §11 — guarda (o ACTUALIZA) la envoltura PROPIA de la DEK: la envuelta
 * bajo MI contraseña de panel.
 *
 * Es un upsert sobre el índice único (vault_id, user_id, key_version,
 * proposito, fuente): si ya existía mi fila (cambio de contraseña o recuperación)
 * se reemplaza el envoltorio; si no (migración, primera vez), se inserta.
 * `user_id` se envía explícitamente desde la sesión actual y el RLS de miembro
 * sólo admite filas con `user_id = auth.uid()` y `proposito='dek'`.
 *
 * @param {object} args
 * @param {string} args.vaultId
 * @param {number} args.keyVersion
 * @param {object} args.envoltura
 */
export async function guardarClavePropia({ vaultId, keyVersion, envoltura }) {
  if (!vaultId || !Number.isInteger(keyVersion)) {
    throw new Error('guardarClavePropia: faltan vaultId o keyVersion');
  }

  const userId = await obtenerOwnerId();
  const fila = {
    vault_id: vaultId,
    user_id: userId,
    key_version: keyVersion,
    proposito: 'dek',
    fuente: 'usuario',
    ...filaDeEnvoltura(envoltura),
  };
  const { error } = await supabase
    .from(TABLAS.claves)
    .upsert(fila, { onConflict: 'vault_id,user_id,key_version,proposito,fuente' });
  if (error) throw traducir(error, TABLAS.claves);
  return true;
}

export async function repararClaveDueno({ vaultId, keyVersion, envoltura }) {
  if (!vaultId || !Number.isInteger(keyVersion)) {
    throw new Error('repararClaveDueno: faltan vaultId o keyVersion');
  }
  const { data, error } = await supabase.rpc('boveda_reparar_clave_dueno', {
    p_vault_id: vaultId,
    p_key_version: keyVersion,
    p_algorithm: envoltura.algorithm,
    p_nonce: aTexto(envoltura.nonce),
    p_ciphertext: aTexto(envoltura.ciphertext),
    p_tag: aTexto(envoltura.tag),
  });
  if (error) throw traducir(error, TABLAS.claves);
  return data;
}

/** §10 — alta de item cifrado. */
export async function guardarItem({ vaultId, contexto, envoltura, tipo, categoria = null, rolesVisibles = null }) {
  const fila = {
    // §8.1: `itemId` va DENTRO del AAD con el que se cifró. Si la BD
    // asignara otro id, el AAD reconstruido al descifrar no coincidiría y el
    // ítem quedaría cifrado para siempre (ErrorDescifrado).
    id: contexto.itemId,
    vault_id: vaultId,
    owner_id: contexto.ownerId,
    tenant_id: contexto.tenantId,
    revision: contexto.revision,
    key_version: contexto.keyVersion,
    item_type: tipo || null,
    // §40: el RLS de miembros sólo muestra items con categoría asignada.
    // Si no llega, la columna aplica su DEFAULT de BD ('general').
    ...(categoria ? { categoria } : {}),
    // roles_visibles: roles que pueden ver la contraseña de este ítem.
    // null = sin restricción de rol (todo el que ve la categoría la ve).
    ...(rolesVisibles !== null ? { roles_visibles: rolesVisibles } : {}),
    ...filaDeEnvoltura(envoltura),
  };
  try {
    const creada = await consultar(TABLAS.items, () =>
      supabase.from(TABLAS.items).insert(fila).select().single(),
    );
    return { id: creada.id };
  } catch (err) {
    // La columna puede no existir todavía. Se reintenta SIN la restricción
    // para no dejar al usuario sin poder guardar, pero sólo si NO restrictive:
    // si el usuario pidió restringir y no se puede, se avisa en vez de
    // guardar un secreto que queda abierto sin que nadie lo note.
    if (rolesVisibles !== null && esColumnaRolesVisiblesAusente(err)) {
      throw new Error(
        'Este servidor todavía no admite la restricción de contraseñas por rol ' +
          '(falta la columna `roles_visibles`). El secreto NO se ha guardado: ' +
          'aplica la migración en el repo hermano o guárdalo sin restricción.',
      );
    }
    throw err;
  }
}

/**
 * §8.3 R23 — la revisión sólo puede subir. Se envía el valor esperado en la
 * condición: si otra sesión ya escribió una revisión más alta, no hay filas
 * afectadas y se lanza en lugar de sobrescribir a ciegas.
 */
export async function actualizarItem({ id, contexto, envoltura, tipo, categoria = undefined, rolesVisibles = undefined }) {
  const fila = {
    revision: contexto.revision,
    key_version: contexto.keyVersion,
    item_type: tipo ?? null,
    ...(categoria ? { categoria } : {}),
    // roles_visibles: null = quitar restricción, [] = sólo los gestores,
    // array = esos roles. `undefined` = no tocar la columna.
    ...(rolesVisibles !== undefined ? { roles_visibles: rolesVisibles } : {}),
    ...filaDeEnvoltura(envoltura),
  };
  try {
    const { data, error } = await supabase
      .from(TABLAS.items)
      .update(fila)
      .eq('id', id)
      .eq('revision', contexto.revision - 1)
      .select();
    if (error) throw traducir(error, TABLAS.items);
    if (!data || data.length === 0) {
      throw new Error('La revisión del item cambió en el servidor: recarga antes de guardar.');
    }
    return data[0];
  } catch (err) {
    // Igual que en `guardarItem`: si la restricción no se puede guardar, no
    // se guarda el secreto en abierto. Se avisa y se deja el item como
    // estaba.
    if (rolesVisibles !== undefined && esColumnaRolesVisiblesAusente(err)) {
      throw new Error(
        'Este servidor todavía no admite la restricción de contraseñas por rol ' +
          '(falta la columna `roles_visibles`). El cambio NO se ha guardado.',
      );
    }
    throw err;
  }
}

/** §19 — borrado lógico: el ciphertext histórico sigue para auditoría. */
export async function eliminarItem(id) {
  const { error } = await supabase
    .from(TABLAS.items)
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .is('deleted_at', null);
  if (error) throw traducir(error, TABLAS.items);
}

/**
 * Reparación de una bóveda propia vacía y sin envoltorio de DEK (el estado
 * que deja un `crearBoveda()` interrumpido a mitad de camino).
 *
 * Se niega si existe cualquier fila: una envoltura de otro propósito o ya
 * revocada significa que el material sigue siendo recuperable, y cualquier
 * item (vivo o borrado lógicamente) es material que no se destruye jamás.
 * El RLS sólo permite borrar la propia bóveda (`vault_owner` FOR ALL).
 */
export async function eliminarBovedaPropia(vaultId) {
  const [{ count: nClaves, error: eClaves }, { count: nItems, error: eItems }] = await Promise.all([
    supabase.from(TABLAS.claves).select('id', { count: 'exact', head: true }).eq('vault_id', vaultId),
    supabase.from(TABLAS.items).select('id', { count: 'exact', head: true }).eq('vault_id', vaultId),
    
  ]);

  if (eClaves) throw traducir(eClaves, TABLAS.claves);
  if (eItems) throw traducir(eItems, TABLAS.items);
  if (nClaves > 0 || nItems > 0) {
    throw new Error('La bóveda tiene claves o items: no se puede reparar borrándola.');
  }
  const { error } = await supabase.from(TABLAS.bovedas).delete().eq('id', vaultId);
  if (error) throw traducir(error, TABLAS.bovedas);
  return true;
}

/** Elimina una bóveda completa sólo cuando el RLS administrativo lo permite. */
export async function eliminarBovedaAdministrativa(vaultId) {
  if (!vaultId) throw new Error('Falta el identificador de la bóveda.');
  const { data, error } = await supabase
    .from(TABLAS.bovedas)
    .delete()
    .eq('id', vaultId)
    .select('id')
    .single();
  if (error) throw traducir(error, TABLAS.bovedas);
  if (!data?.id) throw new Error('La bóveda no fue eliminada.');
  return true;
}

/**
 * §40 — catálogo de categorías de la bóveda. El nombre es lo único que se
 * muestra en claro (junto a `greenline_vault_items.categoria`); el
 * título/usuario/contraseña siguen cifrados. El mapa rol → categoría lo
 * decide el servidor en el RLS (`boveda_categoria_permitida`).
 */
export async function listarCategorias() {
  const { data, error } = await supabase
    .from(TABLAS.categorias)
    .select('clave, nombre')
    .eq('activa', true)
    .order('nombre');
  if (error) throw traducir(error, TABLAS.categorias);
  return (data || []).map((c) => ({ clave: c.clave, nombre: c.nombre }));
}

/**
 * Categorías en las que la sesión puede escribir secretos (RLS
 * `boveda_puede_escribir`): los gestores, todas; JEFE_DE_ALMACEN, sólo
 * `servicio_tecnico`. Devuelve [] si no se puede saber (fail-closed).
 */
export async function categoriasEscribibles() {
  const { data, error } = await supabase.rpc('boveda_categorias_escribibles');
  if (error) return [];
  return (data || []).map((fila) => (typeof fila === 'string' ? fila : fila?.boveda_categorias_escribibles)).filter(Boolean);
}

/**
 * C2 — ¿ninguno de los roles del usuario tiene categorías en la matriz?
 * Distingue «sin acceso» de «bóveda vacía». ADMIN/DESARROLLADOR_WEB ven todo.
 * Devuelve null si no se puede saber (RLS o red): no se muestra aviso.
 */
export async function rolesSinCategorias(roles) {
  const lista = (roles || []).filter(Boolean);
  if (lista.some((r) => r === 'ADMIN' || r === 'DESARROLLADOR_WEB')) return false;
  if (lista.length === 0) return null;
  // `boveda_rol_categorias` no tiene política SELECT (sólo service_role):
  // leerla desde el navegador da siempre 0 filas. Se pregunta por cada
  // categoría a `boveda_categoria_permitida`, que resuelve por auth.uid().
  let categorias;
  try {
    categorias = await listarCategorias();
  } catch {
    return null;
  }
  const respuestas = await Promise.all(categorias.map((c) =>
    supabase.rpc('boveda_categoria_permitida', { p_categoria: c.clave })));
  if (respuestas.some((r) => r.error)) return null;
  return !respuestas.some((r) => r.data === true);
}

/**
 * §23 — auditoría. Sólo IDs y metadatos: jamás un secreto, jamás un
 * plaintext, jamás la maestra (R97 — allowlist, no denylist).
 */
export async function registrarEvento({ evento, vaultId = null, itemId = null, detalle = null }) {
  const PERMITIDOS = new Set([
        'BOVED_UNLOCK', 'BOVED_LOCK', 'BOVED_REVEAL', 'BOVED_COPY', 'BOVED_CREATE',
        'BOVED_UPDATE', 'BOVED_DELETE', 'BOVED_EXPORT', 'BOVED_STEPUP_OK',
        'BOVED_STEPUP_FAIL', 'BOVED_RECOVERY', 'BOVED_RECOVERY_ACTIVATE',
        'BOVED_IMPORT', 'BOVED_REKEY',
        // --- Fase 5.1 (§26 R113): crear, revocar y abrir un share ---
        'BOVED_PAR_CREATE', 'BOVED_PAR_ROTATE',
        'BOVED_SHARE_CREATE', 'BOVED_SHARE_REVOKE', 'BOVED_SHARE_OPEN',
  ]);
  if (!PERMITIDOS.has(evento)) return null;

  const fila = {
    evento,
    vault_id: vaultId,
    item_id: itemId,
    detalle: detalle ? String(detalle).slice(0, 200) : null,
  };
  const { error } = await supabase.from(TABLAS.eventos).insert(fila);
  // Un fallo de auditoría no debe tumbar la operación del usuario, pero
  // tampoco debe silenciarse del todo.
  if (error && !/row-level security/i.test(String(error.message || ''))) {
    throw traducir(error, TABLAS.eventos);
  }
  return true;
}

/**
 * R125 — cuántas exportaciones (u otro evento) hubo en una ventana.
 * `head: true` sólo cuenta: no baja filas.
 */
export async function contarEventos({ evento, desdeIso }) {
  const { count, error } = await supabase
    .from(TABLAS.eventos)
    .select('id', { count: 'exact', head: true })
    .eq('evento', evento)
    .gte('created_at', desdeIso);
  if (error) throw traducir(error, TABLAS.eventos);
  return count ?? 0;
}

// ---------------------------------------------------------------------------
// §27 — cambio de contraseña maestra (R116–R120)
// ---------------------------------------------------------------------------

/**
 * R116 — TODAS o NADA. La escritura ocurre en UNA transacción de Postgres
 * (`vault_rekey`, repo hermano): la función recibe el salt nuevo y el
 * conjunto COMPLETO de envolturas, comprueba que coincide con las
 * vigentes, rota todo y audita. Si falta una fila, lanza y no cambia nada.
 *
 * La función corre con `SECURITY INVOKER`, así que el RLS de §20 sigue
 * aplicando: no es un bypass, es el mismo camino que cualquier update.
 *
 * @param {object} args
 * @param {string} args.vaultId
 * @param {string} args.salt          base64url del salt nuevo
 * @param {{m:number,t:number,p:number,dkLen:number}} args.parametros
 * @param {Array<{keyVersion:number, envoltura:object}>} args.claves
 * @param {number} [args.ventanaHoras] ventana de R117 (defecto 168 h)
 */
export async function cambiarMasterPassword({ vaultId, salt, parametros, claves, ventanaHoras = 168 }) {
  if (!vaultId) throw new Error('Falta vaultId');
  if (!Array.isArray(claves) || claves.length === 0) {
    throw new Error('R116: el conjunto de envolturas está vacío: no se cambia nada.');
  }

  const p_claves = claves.map(({ keyVersion, envoltura }) => ({
    key_version: keyVersion,
    algorithm: envoltura.algorithm,
    nonce: aTexto(envoltura.nonce),
    ciphertext: aTexto(envoltura.ciphertext),
    tag: aTexto(envoltura.tag),
  }));

  const { data, error } = await supabase.rpc('vault_rekey', {
    p_vault_id: vaultId,
    p_kdf_salt: aTexto(salt),
    p_kdf_m: parametros.m,
    p_kdf_t: parametros.t,
    p_kdf_p: parametros.p,
    p_kdf_dklen: parametros.dkLen,
    p_claves,
    p_ventana_horas: ventanaHoras,
  });

  if (error) {
    // 42P01 = función inexistente (migración de Fase 4 no aplicada).
    if (error.code === '42P01' || /function .*vault_rekey/i.test(String(error.message || ''))) {
      throw new ErrorSinMigracion('vault_rekey');
    }
    throw traducir(error, TABLAS.bovedas);
  }
  return data;
}

/**
 * R117 — cierra la ventana: revoca las envolturas bajo la KEK anterior.
 * Sólo tiene sentido cuando todos los clientes ya usan la maestra nueva.
 */
export async function revocarClavesPrevias(vaultId) {
  const { data, error } = await supabase.rpc('vault_revocar_anteriores', {
    p_vault_id: vaultId,
  });
  if (error) throw traducir(error, TABLAS.claves);
  return data ?? 0;
}

// ---------------------------------------------------------------------------
// §25 — recuperación (R106–R107)
// ---------------------------------------------------------------------------

/**
 * R106 — guarda las DEKs reenvueltes bajo la KEK de recuperación.
 *
 * Sólo viaja ciphertext: la recovery key y la KEK de recuperación se
 * derivan y usan en cliente y NUNCA se envían (§25.1 anti-escrow).
 *
 * @param {object} args
 * @param {string} args.vaultId
 * @param {Array<{keyVersion:number, envoltura:object}>} args.envolturas
 */
export async function guardarRecuperacion({ vaultId, envolturas }) {
  if (!Array.isArray(envolturas) || envolturas.length === 0) {
    throw new Error('No hay envolturas de recuperación que guardar');
  }
  const filas = envolturas.map(({ keyVersion, envoltura }) => ({
    vault_id: vaultId,
    key_version: keyVersion,
    proposito: 'recuperacion',
    ...filaDeEnvoltura(envoltura),
  }));
  // Reemplazo total: si ya había una activa, se revoca antes de escribir
  // la nueva para no dejar dos recovery keys vivas a la vez.
  await revocarRecuperacion(vaultId, { silencioso: true });
  const { error } = await supabase.from(TABLAS.claves).insert(filas);
  if (error) throw traducir(error, TABLAS.claves);
  return true;
}

/**
 * R107 — revoca la recovery key. `silencioso` evita un update inútil en
 * la primera activación.
 */
export async function revocarRecuperacion(vaultId, { silencioso = false } = {}) {
  if (silencioso) return 0;
  const { data, error } = await supabase
    .from(TABLAS.claves)
    .update({ revoked_at: new Date().toISOString() })
    .eq('vault_id', vaultId)
    .eq('proposito', 'recuperacion')
    .is('revoked_at', null)
    .select('id');
  if (error) throw traducir(error, TABLAS.claves);
  return data?.length ?? 0;
}

/** Devuelve las envolturas de recuperación vigentes (para usarlas o revocarlas). */
export async function cargarRecuperacion(vaultId) {
  const { data, error } = await supabase
    .from(TABLAS.claves)
    .select('*')
    .eq('vault_id', vaultId)
    .eq('proposito', 'recuperacion')
    .is('revoked_at', null);
  if (error) throw traducir(error, TABLAS.claves);
  return (data || []).map((fila) => ({
    keyVersion: fila.key_version,
    envoltura: envolturaDeFila(fila),
  }));
}

/**
 * §25.3 R109 — tras recuperar: todas las sesiones distintas de la actual
 * se cierran. `scope:'others'` las revoca en Supabase sin matar la que
 * está haciendo la recuperación.
 */
export async function revocarOtrasSesiones() {
  const { error } = await supabase.auth.signOut({ scope: 'others' });
  // Sin sesión activa o sin permiso no debe impedir la recuperación: el
  // evento queda en auditoría y el paso se puede repetir desde ajustes.
  return !error;
}

// ---------------------------------------------------------------------------
// Fase 5.1 — §6.2 par asimétrico, §26 compartición por elemento.
//
// Igual que el resto de este módulo: por aquí sólo viajan envolturas,
// públicas y metadatos. El snapshot del item NUNCA se sube en claro — va
// re-cifrado con una content key efímera que el worker ya envolvió hacia el
// receptor antes de que esta capa lo vea (R110).
// ---------------------------------------------------------------------------

/** Fila de `greenline_vault_user_keys` → par con la forma del worker. */
function parDeFila(fila) {
  const mitad = (prefijo) => ({
    envoltura: {
      algorithm: fila[`${prefijo}_algorithm`],
      nonce: aBytes(fila[`${prefijo}_nonce`]),
      ciphertext: aBytes(fila[`${prefijo}_ciphertext`]),
      tag: aBytes(fila[`${prefijo}_tag`]),
    },
    publica: aBytes(fila[`${prefijo}_publica`]),
  });
  return { firma: mitad('firma'), canje: mitad('canje') };
}

function mitadDeFila(fila, prefijo) {
  return {
    algorithm: fila[`${prefijo}_algorithm`],
    nonce: aBytes(fila[`${prefijo}_nonce`]),
    ciphertext: aBytes(fila[`${prefijo}_ciphertext`]),
    tag: aBytes(fila[`${prefijo}_tag`]),
  };
}

function camposDeMitad(prefijo, mitad) {
  return {
    [`${prefijo}_algorithm`]: mitad.envoltura.algorithm,
    [`${prefijo}_nonce`]: aTexto(mitad.envoltura.nonce),
    [`${prefijo}_ciphertext`]: aTexto(mitad.envoltura.ciphertext),
    [`${prefijo}_tag`]: aTexto(mitad.envoltura.tag),
    [`${prefijo}_publica`]: aTexto(mitad.publica),
  };
}

/**
 * §6.2 R6/R7 — guarda el par del usuario en dos sitios a propósito:
 * envolturas en `greenline_vault_user_keys` (sólo su dueño las lee) y
 * públicas en `greenline_vault_user_pubs` (directorio, R7/R114).
 *
 * Se hace en dos upserts y no en una transacción: si el segundo falla, el
 * par privado ya está guardado y se puede reintentar sin pérdida — el
 * inverso (públicas sin privadas) dejaría a otros compartiendo claves que
 * el dueño no podría abrir.
 *
 * @param {{vaultId:string, keyVersion:number, par:object}} args
 */
export async function guardarParAsimetrico({ vaultId, keyVersion, par }) {
  if (!vaultId || !Number.isInteger(keyVersion)) throw new Error('Faltan vaultId o keyVersion');
  const userId = await obtenerOwnerId();

  const privada = {
    user_id: userId,
    vault_id: vaultId,
    key_version: keyVersion,
    ...camposDeMitad('firma', par.firma),
    ...camposDeMitad('canje', par.canje),
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from(TABLAS.clavesPar).upsert(privada, { onConflict: 'user_id' });
  if (error) throw traducir(error, TABLAS.clavesPar);

  const publica = {
    user_id: userId,
    key_version: keyVersion,
    firma_publica: aTexto(par.firma.publica),
    canje_publica: aTexto(par.canje.publica),
    updated_at: new Date().toISOString(),
  };
  const { error: errorPub } = await supabase.from(TABLAS.pubs).upsert(publica, { onConflict: 'user_id' });
  if (errorPub) throw traducir(errorPub, TABLAS.pubs);

  return { guardado: true, userId };
}

/**
 * §11 — reenvuelve TODAS las envolturas propias del usuario (todas las
 * bóvedas visibles) y el par asimétrico bajo OTRA contraseña de panel con
 * el MISMO salt de cada bóveda. Es lo que exige el cambio de contraseña
 * del panel: con la KEK por usuario, cambiar la contraseña sin tocar las
 * demás bóvedas las dejaría cifradas para siempre.
 *
 * Guarda-first por fases: primero se reenvuela TODO en el worker (nada
 * escrito) y después se guardan las filas; si un guardado falla se
 * revierten los ya escritos. Una fila que no abre con `passwordActual`
 * (daño histórico) no bloquea el cambio: se omite y se devuelve en
 * `fallidas` para que la UI avise.
 *
 * @param {{passwordActual:string, passwordNueva:string, cliente:object}} args
 * @returns {Promise<{guardadas:number, par:boolean, fallidas:Array<{tipo:string, vaultId:string|null, motivo:string}>}>}
 */
export async function reenvolverTodasLasClavesPropias({ passwordActual, passwordNueva, cliente }) {
  if (!cliente?.reenvolverConPassword) {
    throw new Error('reenvolverTodasLasClavesPropias: falta el cliente de bóveda');
  }

  const uid = await obtenerOwnerId();
  const [{ data: bovedas, error: e1 }, { data: claves, error: e2 }] = await Promise.all([
    supabase.from(TABLAS.bovedas).select('*').order('created_at', { ascending: true }),
    supabase
      .from(TABLAS.claves)
      .select('*')
      .eq('user_id', uid)
      .eq('fuente', 'usuario')
      .eq('proposito', 'dek')
      .is('revoked_at', null),
  ]);
  if (e1) throw traducir(e1, TABLAS.bovedas);
  if (e2) throw traducir(e2, TABLAS.claves);

  const porBoveda = new Map((bovedas || []).map((v) => [v.id, v]));
  const aParametros = (v) => ({
    nombre: v.kdf_name,
    m: v.kdf_m,
    t: v.kdf_t,
    p: v.kdf_p,
    dkLen: v.kdf_dklen,
    saltBytes: 16,
    version: v.kdf_version,
  });
  const fallidas = [];

  // --- Fase de cómputo: NADA se escribe todavía ---
  const plan = [];
  for (const fila of claves || []) {
    const boveda = porBoveda.get(fila.vault_id);
    if (!boveda) {
      fallidas.push({ tipo: 'dek', vaultId: fila.vault_id, motivo: 'la bóveda no es visible para esta sesión' });
      continue;
    }
    try {
      const r = await cliente.reenvolverConPassword({
        passwordActual,
        passwordNueva,
        salt: aBytes(boveda.kdf_salt),
        parametros: aParametros(boveda),
        envoltura: envolturaDeFila(fila),
        contexto: { vaultId: fila.vault_id, keyVersion: fila.key_version },
      });
      plan.push({
        tipo: 'dek',
        vaultId: fila.vault_id,
        keyVersion: fila.key_version,
        envoltura: r.envoltura,
      });
    } catch (err) {
      fallidas.push({
        tipo: 'dek',
        vaultId: fila.vault_id,
        motivo: err?.message || 'no abre con la contraseña actual',
      });
    }
  }

  // El par asimétrico es UNA fila por usuario, protegida con el salt de la
  // bóveda que lo guarda: si no se reenvuelve, cambiar la contraseña deja al
  // usuario sin identidad firmante (§6.2/§26).
  let parOriginal = null;
  try {
    parOriginal = await cargarParAsimetrico();
  } catch (err) {
    // Sin la tabla del par (migración aún no aplicada) no hay nada que
    // re-envular: no se avisa. Cualquier OTRO fallo de lectura sí se avisa
    // (una fila que quede bajo la contraseña vieja se perdería al cambiar).
    if (err?.name !== 'ErrorSinMigracion') {
      fallidas.push({ tipo: 'par', vaultId: null, motivo: err?.message || 'no se pudo leer la fila del par' });
    }
  }
  if (parOriginal) {
    const boveda = porBoveda.get(parOriginal.vaultId);
    if (!boveda) {
      fallidas.push({ tipo: 'par', vaultId: parOriginal.vaultId, motivo: 'la bóveda del par no es visible para esta sesión' });
    } else if (cliente.reenvolverParConPassword) {
      try {
        const par = {
          firma: { ...parOriginal.par.firma, keyVersion: parOriginal.keyVersion },
          canje: { ...parOriginal.par.canje, keyVersion: parOriginal.keyVersion },
        };
        const r = await cliente.reenvolverParConPassword({
          passwordActual,
          passwordNueva,
          salt: aBytes(boveda.kdf_salt),
          parametros: aParametros(boveda),
          vaultId: parOriginal.vaultId,
          par,
        });
        plan.push({ tipo: 'par', vaultId: parOriginal.vaultId, keyVersion: parOriginal.keyVersion, par: r.par });
      } catch (err) {
        fallidas.push({
          tipo: 'par',
          vaultId: parOriginal.vaultId,
          motivo: err?.message || 'no abre con la contraseña actual',
        });
      }
    }
  }

  const filasDek = plan.filter((p) => p.tipo === 'dek');
  if ((claves || []).length > 0 && filasDek.length === 0) {
    // Nada abre con `passwordActual`: contraseña incorrecta o daño previo.
    // NO se escribe nada y el cambio de contraseña no debe continuar.
    throw new Error('Ninguna clave de bóveda abre con la contraseña actual: no se cambia nada.');
  }

  // --- Fase de guardado con rollback ---
  const escritas = [];
  const parPlan = plan.find((p) => p.tipo === 'par');
  try {
    for (const p of filasDek) {
      await guardarClavePropia({ vaultId: p.vaultId, keyVersion: p.keyVersion, envoltura: p.envoltura });
      escritas.push(p);
    }
    if (parPlan) {
      await guardarParAsimetrico({ vaultId: parPlan.vaultId, keyVersion: parPlan.keyVersion, par: parPlan.par });
    }
  } catch (err) {
    // Vuelve a envolver lo ya escrito con la contraseña vieja (best-effort):
    // el error real es el del guardado original.
    for (const p of escritas.reverse()) {
      try {
        const boveda = porBoveda.get(p.vaultId);
        const r = await cliente.reenvolverConPassword({
          passwordActual: passwordNueva,
          passwordNueva: passwordActual,
          salt: aBytes(boveda.kdf_salt),
          parametros: aParametros(boveda),
          envoltura: p.envoltura,
          contexto: { vaultId: p.vaultId, keyVersion: p.keyVersion },
        });
        await guardarClavePropia({ vaultId: p.vaultId, keyVersion: p.keyVersion, envoltura: r.envoltura });
      } catch { /* el error real es el del guardado original */ }
    }
    if (parPlan) {
      try {
        const boveda = porBoveda.get(parPlan.vaultId);
        const r = await cliente.reenvolverParConPassword({
          passwordActual: passwordNueva,
          passwordNueva: passwordActual,
          salt: aBytes(boveda.kdf_salt),
          parametros: aParametros(boveda),
          vaultId: parPlan.vaultId,
          par: parPlan.par,
        });
        await guardarParAsimetrico({ vaultId: parPlan.vaultId, keyVersion: parPlan.keyVersion, par: r.par });
      } catch { /* el error real es el del guardado original */ }
    }
    throw err;
  }

  return { guardadas: filasDek.length, par: Boolean(parPlan), fallidas };
}

/** Devuelve el par ENVIOLTO del usuario actual, o `null` si aún no existe. */
export async function cargarParAsimetrico() {
  const userId = await obtenerOwnerId();
  const { data, error } = await supabase
    .from(TABLAS.clavesPar)
    .select('*')
    .eq('user_id', userId)
    .limit(1);
  if (error) throw traducir(error, TABLAS.clavesPar);
  const fila = data?.[0];
  if (!fila) return null;
  return { vaultId: fila.vault_id, keyVersion: fila.key_version, par: parDeFila(fila) };
}

/**
 * R114 — pública X25519 (y Ed25519) de OTRO usuario, desde el directorio.
 * Sin clave pública no hay compartición posible: no existe ninguna manera
 * alternativa de llegar al receptor (R110 prohíbe pasarle la KEK).
 */
export async function buscarClavePublica(userId) {
  if (!userId) throw new Error('Falta el usuario receptor');
  const { data, error } = await supabase
    .from(TABLAS.pubs)
    .select('*')
    .eq('user_id', userId)
    .limit(1);
  if (error) throw traducir(error, TABLAS.pubs);
  const fila = data?.[0];
  if (!fila) {
    throw new Error(
      'Ese usuario todavía no tiene clave pública en el directorio: no se puede compartir con él.',
    );
  }
  return {
    keyVersion: fila.key_version,
    firma: aBytes(fila.firma_publica),
    canje: aBytes(fila.canje_publica),
  };
}

/** Fila de `greenline_vault_shares` → objeto con bytes, listo para el worker. */
export function shareDeFila(fila) {
  return {
    id: fila.id,
    formato: fila.formato || 'GLV5-SHARE',
    formatVersion: fila.format_version || 1,
    vaultId: fila.vault_id,
    itemId: fila.item_id,
    emisor: fila.emisor,
    receptor: fila.receptor,
    revision: fila.revision,
    claveReceptor: aBytes(fila.clave_receptor),
    claveEfimera: aBytes(fila.clave_efimera),
    wrappedKey: mitadDeFila(fila, 'wrapped'),
    payload: mitadDeFila(fila, 'payload'),
    payloadHash: aBytes(fila.payload_hash),
    expiresAt: new Date(fila.expires_at).toISOString(),
    firma: aBytes(fila.firma),
    revocado: fila.revoked_at != null,
    creadoEn: new Date(fila.creado_en).toISOString(),
  };
}

/** §26 — crea la compartición firmada. Sólo ciphertext y metadatos. */
export async function crearShare({ share, vaultId }) {
  const fila = {
    formato: share.formato,
    format_version: share.formatVersion,
    vault_id: vaultId,
    item_id: share.itemId,
    emisor: share.emisor,
    receptor: share.receptor,
    revision: share.revision,
    clave_receptor: aTexto(share.claveReceptor),
    clave_efimera: aTexto(share.claveEfimera),
    wrapped_algorithm: share.wrappedKey.algorithm,
    wrapped_nonce: aTexto(share.wrappedKey.nonce),
    wrapped_ciphertext: aTexto(share.wrappedKey.ciphertext),
    wrapped_tag: aTexto(share.wrappedKey.tag),
    payload_algorithm: share.payload.algorithm,
    payload_nonce: aTexto(share.payload.nonce),
    payload_ciphertext: aTexto(share.payload.ciphertext),
    payload_tag: aTexto(share.payload.tag),
    payload_hash: aTexto(share.payloadHash),
    firma: aTexto(share.firma),
    expires_at: share.expiresAt,
  };
  const creada = await consultar(TABLAS.shares, () =>
    supabase.from(TABLAS.shares).insert(fila).select('id').single(),
  );
  return { id: creada.id };
}

/** §26 R111/R112 — lo que otros me han compartido (RLS filtra revocados). */
export async function listarSharesRecibidos() {
  const { data, error } = await supabase
    .from(TABLAS.shares)
    .select('*')
    .order('creado_en', { ascending: false });
  if (error) throw traducir(error, TABLAS.shares);
  return (data || []).map(shareDeFila);
}

/** Lo que he compartido yo, con su estado de revocación. */
export async function listarSharesEmitidos(vaultId) {
  const { data, error } = await supabase
    .from(TABLAS.shares)
    .select('*')
    .eq('vault_id', vaultId)
    .order('creado_en', { ascending: false });
  if (error) throw traducir(error, TABLAS.shares);
  return (data || []).map(shareDeFila);
}

/**
 * R112 — marca la compartición como revocada. A partir de aquí el RLS del
 * receptor deja de servirle la fila. NO garantiza que B no la hubiera
 * descifrado antes: es una limitación declarada en §53.
 */
export async function revocarShare(id) {
  const { data, error } = await supabase
    .from(TABLAS.shares)
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id)
    .is('revoked_at', null)
    .select('id');
  if (error) throw traducir(error, TABLAS.shares);
  if (!data || data.length === 0) {
    throw new Error('La compartición ya estaba revocada o no existe.');
  }
  return data[0].id;
}

// ---------------------------------------------------------------------------
// Acceso por usuario sin maestra (acceso.js). Una fila por (bóveda, miembro):
// la solicitud la escribe el miembro; la concesión, un admin por RPC.
// ---------------------------------------------------------------------------

/** Mi solicitud/concesión en esta bóveda, o `null`. */
export async function cargarMiAcceso(vaultId) {
  const userId = await obtenerOwnerId();
  const filas = await consultar(TABLAS.acceso, () =>
    supabase.from(TABLAS.acceso).select('*').eq('vault_id', vaultId).eq('user_id', userId).limit(1),
  );
  const fila = filas?.[0];
  if (!fila) return null;
  const sobre = (prefijo) => ({
    algorithm: fila[`${prefijo}_algorithm`],
    nonce: aBytes(fila[`${prefijo}_nonce`]),
    ciphertext: aBytes(fila[`${prefijo}_ciphertext`]),
    tag: aBytes(fila[`${prefijo}_tag`]),
  });
  return {
    userId,
    solicitud: { publica: aBytes(fila.publica), envoltura: sobre('solicitud') },
    concesion: fila.concedido_at
      ? { keyVersion: fila.key_version, efimera: aBytes(fila.efimera), envoltura: sobre('concesion') }
      : null,
  };
}

/** Publica (o reemplaza) mi solicitud. Reemplazarla invalida la concesión anterior. */
export async function guardarSolicitudAcceso({ vaultId, publica, envoltura }) {
  const userId = await obtenerOwnerId();
  const fila = {
    vault_id: vaultId,
    user_id: userId,
    publica: aTexto(publica),
    solicitud_algorithm: envoltura.algorithm,
    solicitud_nonce: aTexto(envoltura.nonce),
    solicitud_ciphertext: aTexto(envoltura.ciphertext),
    solicitud_tag: aTexto(envoltura.tag),
    key_version: null,
    efimera: null,
    concesion_algorithm: null,
    concesion_nonce: null,
    concesion_ciphertext: null,
    concesion_tag: null,
    concedido_por: null,
    concedido_at: null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from(TABLAS.acceso).upsert(fila, { onConflict: 'vault_id,user_id' });
  if (error) throw traducir(error, TABLAS.acceso);
}

/** Solicitudes de miembros sin concesión vigente. Vacío si no puedo conceder. */
export async function accesosPendientes({ vaultId, keyVersion }) {
  const { data, error } = await supabase.rpc('boveda_accesos_pendientes', {
    p_vault_id: vaultId,
    p_key_version: keyVersion,
  });
  if (error) throw traducir(error, TABLAS.acceso);
  return (data || []).map((f) => ({ userId: f.user_id, publica: f.publica, bytes: aBytes(f.publica) }));
}

export async function guardarConcesion({ vaultId, userId, publica, keyVersion, efimera, envoltura }) {
  const { data, error } = await supabase.rpc('boveda_conceder_acceso', {
    p_vault_id: vaultId,
    p_user_id: userId,
    p_publica: publica,
    p_key_version: keyVersion,
    p_efimera: aTexto(efimera),
    p_algorithm: envoltura.algorithm,
    p_nonce: aTexto(envoltura.nonce),
    p_ciphertext: aTexto(envoltura.ciphertext),
    p_tag: aTexto(envoltura.tag),
  });
  if (error) throw traducir(error, TABLAS.acceso);
  return data === true;
}
