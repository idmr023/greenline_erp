import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Plus, ShieldCheck, Trash2, ArrowLeft, Pencil } from '../../lib/icons';
import { useVault } from '../../contexts/VaultContext';
import { useAuth } from '../../contexts/AuthContext';
import { useAbility } from '@casl/react';
import { useStepUp } from '../../hooks/useStepUp';
import SecretField from '../vault/SecretField';
import { authAPI, rolesAPI } from '../../lib/api';
import {
  ErrorSinMigracion,
  cargarBoveda,
  cargarRecuperacion,
  contarEventos,
  crearBoveda,
  eliminarBovedaPropia,
  eliminarBovedaAdministrativa,
  eliminarItem,
  guardarClavePropia,
  cargarMiAcceso,
  guardarSolicitudAcceso,
  accesosPendientes,
  guardarConcesion,
  renombrarBoveda,
  repararClaveDueno,
  guardarItem,
  guardarRecuperacion,
  listarCategorias,
  categoriasEscribibles,
  rolesSinCategorias,
  obtenerOwnerId,
  registrarEvento,
  revocarOtrasSesiones,
  revocarRecuperacion,
  actualizarItem,
  soportaRolesVisibles,
} from '../../lib/vault/api';
import {
  ARGON2,
  ErrorExport,
  FORMATO_EXPORT,
  MAX_EXPORTS_POR_HORA,
  MAX_INTENTOS_STEPUP,
  alternarRolVisible,
  borrar,
  detalleAuditoriaExport,
  extraerVaultIdExport,
  etiquetaVisibilidad,
  generarRecoveryKey,
  generarPassphraseExport,
  normalizarRolesVisibles,
  parametrosUsados,
  parsearRecoveryKey,
  puedeExportar,
  saltAleatorio,
} from '../../lib/vault';
import { ROLES_RESPALDO, ROLES_GESTORES_BOVEDA, rolesDe } from '../../lib/roles';

/** §28.1 R123 — la descarga sólo nace del clic del usuario, nunca antes. */
function descargar(nombre, contenido, mime = 'application/json') {
  const blob = new Blob([contenido], { type: mime });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const ITEM_VACIO = {
  title: '',
  username: '',
  password: '',
  url: '',
  notes: '',
  categoria: 'general',
  rolesVisibles: null,
};

/**
 * §40 — dos límites distintos, no los confundas:
 *
 *  • ESCRIBIR secretos: sólo con el permiso `boveda:write` (ADMIN/DESARROLLADOR_WEB). El
 *    resto del staff abre la bóveda, ve y copia, pero no crea ni cambia nada.
 *  • REKEY (§27) y RECOVERY (§25): sólo el DUEÑO de la bóveda, porque en
 *    `greenline_vault_keys` el RLS es de propiedad y el miembro con
 *    privilegio máximo sólo tiene SELECT sobre esas filas.
 */
const esDuenoDe = (b) => Boolean(b && (!b.boveda || b.boveda.owner_id === b.yo));

const NOMBRE_POR_DEFECTO = 'Bóveda del equipo';

/** C1 — etiqueta de una bóveda: su nombre o, si no tiene, «Mi bóveda» / «Bóveda del equipo». */
const etiquetaBoveda = (vault, yo) =>
  vault?.nombre || (vault && yo && vault.owner_id === yo ? 'Mi bóveda' : NOMBRE_POR_DEFECTO);

/** §40 — D1: ver y copiar es de todo el staff; escribir, no. */
const SOLO_ESCRITURA = 'Sólo ADMIN y DESARROLLADOR_WEB pueden hacer esto en la bóveda (§40).';

/** §28 — techo de secretos por importación: nada de ingesta masiva. */
const MAX_IMPORT_POR_FICHERO = 500;
/** Tope por campo: un fichero hostil no debe poder escribir megabytes en una fila. */
const MAX_LARGO_CAMPO = 5_000;

/**
 * Reduce un secreto leído de un export a la lista blanca de campos del
 * formulario. Cualquier campo extra del JSON se descarta y los tipos no
 * string se vuelven cadena vacía: el fichero lo ha escrito el disco, no
 * el usuario, y §16 no permite que alcance el DOM sin pasar por aquí.
 *
 * @param {unknown} bruto
 * @returns {typeof ITEM_VACIO}
 */
function normalizarImportado(bruto) {
  const origen = typeof bruto === 'object' && bruto !== null ? bruto : {};
  const salida = {};
  for (const campo of Object.keys(ITEM_VACIO)) {
    const valor = origen[campo];
    salida[campo] =
      typeof valor === 'string' ? valor.slice(0, MAX_LARGO_CAMPO) : '';
  }
  // La restricción por rol NO se importa: un fichero de disco no puede
  // decidir quién ve un secreto en esta bóveda. El importado nace sin
  // restricción y el gestor la asigna desde el panel.
  salida.rolesVisibles = null;
  return salida;
}

/**
 * Bóveda Segura V5 en el panel — Fase 3.
 *
 * Todo lo sensible se resuelve en el worker (§9): este componente sólo
 * mueve ciphertext y decide cuándo pedir la maestra (§13) y cuándo
 * ocultar (§12). El RLS de `greenline_vault_*` es la autorización real
 * (§20); aquí no se comprueban permisos, se asumen denegados por defecto.
 */
export default function AdminBoveda() {
  const { estado, ocupado, generacion, desbloquear, bloquear, obtenerCliente } = useVault();
  const { accessToken, user } = useAuth();
  const desbloqueada = estado === 'activa';
  const [rolSinCategorias, setRolSinCategorias] = useState(null);
  // §40 — D1: el RLS sólo acepta escritura de ADMIN/DESARROLLADOR_WEB; la UI
  // no debe ni ofrecerla a los demás roles (permiso único: boveda:write).
  const ability = useAbility();
  const puedeEscribir = ability.can('write', 'boveda');
  // Gestores (ADMIN/DESARROLLADOR_WEB): crear/borrar bóvedas, importar y
  // limpiar. Las categorías en que cada uno escribe las decide el RLS
  // (`boveda_categorias_escribibles`): ADMIN todas menos las reservadas
  // (servicio técnico), JEFE_DE_ALMACEN sólo `servicio_tecnico`.
  const esGestor = rolesDe(user).some((rol) => ROLES_GESTORES_BOVEDA.includes(rol));
  const [escribibles, setEscribibles] = useState([]);
  useEffect(() => {
    if (!puedeEscribir) return undefined;
    let vivo = true;
    categoriasEscribibles().then((lista) => { if (vivo) setEscribibles(lista); });
    return () => { vivo = false; };
  }, [puedeEscribir]);
  const puedeEscribirEn = (categoria) => puedeEscribir && escribibles.includes(categoria);

  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState(null);
  const [sinMigracion, setSinMigracion] = useState(null);
  const [bootstrap, setBootstrap] = useState(null);
  const [vaultIdPreferida, setVaultIdPreferida] = useState(null);
  const [creandoNueva, setCreandoNueva] = useState(false);
  const [nombreNueva, setNombreNueva] = useState(NOMBRE_POR_DEFECTO);
  const [editandoNombre, setEditandoNombre] = useState(null);
  const [bovedaAEliminar, setBovedaAEliminar] = useState('');
  const [passwordEliminarBloqueada, setPasswordEliminarBloqueada] = useState('');
  const [confirmacionEliminarBloqueada, setConfirmacionEliminarBloqueada] = useState('');
  const [errorEliminarBloqueada, setErrorEliminarBloqueada] = useState(null);

  const [master, setMaster] = useState('');
  const [master2, setMaster2] = useState('');
  /** Sin envoltura propia, la maestra legado sólo se usa si el usuario lo elige. */
  const [usarMaestra, setUsarMaestra] = useState(false);
  const [errorMaestra, setErrorMaestra] = useState(null);

  const [datos, setDatos] = useState(null);
  const [form, setForm] = useState(ITEM_VACIO);
  const [editando, setEditando] = useState(null);
  const [abriendoForm, setAbriendoForm] = useState(false);
  // El formulario va encima de la lista: al editar un secreto de más abajo
  // quedaba fuera de la pantalla y parecía que el botón no hacía nada.
  const formRef = useRef(null);
  useEffect(() => {
    if (abriendoForm) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [abriendoForm, editando]);
  const [mensaje, setMensaje] = useState(null);
  /** «Reparar bóveda»: borrado de la propia vacía y sin clave. */
  const [reparando, setReparando] = useState(false);
  /** §40 — catálogo de categorías (SÓLO el nombre viaja en claro). */
  const [categorias, setCategorias] = useState([]);
  /**
   * Catálogo de roles para elegir «quién ve esta contraseña» (columna
   * `roles_visibles`). Viene del backend (`GET /auth/roles`) y, si no
   * contesta, se usa la lista de respaldo — igual que el formulario de
   * usuarios. El backend valida el alta, así que un rol desconocido acaba
   * en un error visible.
   */
  const [catalogoRoles, setCatalogoRoles] = useState(ROLES_RESPALDO);
  /**
   * ¿El servidor soporta la columna `roles_visibles`? Mientras no se sepa,
   * el selector de roles se oculta (fail-closed: no se ofrece una
   * restricción que quizá no se pueda guardar).
   */
  const [rolesVisiblesSoportados, setRolesVisiblesSoportados] = useState(false);

  // --- Fase 4 (§25, §27, §28) ---
  const [panel, setPanel] = useState(null); // 'recovery' | 'export' | 'import'
  const [trabajando, setTrabajando] = useState(false);
  /** §25.1 — se muestra UNA vez y no se guarda en ningún estado persistente. */
  const [recoveryTexto, setRecoveryTexto] = useState(null);
  const [activaRecovery, setActivaRecovery] = useState(false);
  /** §25 + §11 — recuperar reenvuelve MI fila bajo MI contraseña de panel. */
  const [formRecovery, setFormRecovery] = useState({ key: '', password: '' });
  const [viendoRecuperacion, setViendoRecuperacion] = useState(false);
  /** Contraseña de usuario tecleada para el step-up del panel (§13/§28). */
  const [masterPanel, setMasterPanel] = useState('');
  /** §28.1 R122 — fichero de export elegido, ya parseado en memoria. */
  const [ficheroImport, setFicheroImport] = useState(null);
  const [passImport, setPassImport] = useState('');
  const [formReparacion, setFormReparacion] = useState({ passwordActual: '', passwordDueno: '', confirmacion: '' });
  const [errorReparacion, setErrorReparacion] = useState(null);

  // §28 exige step-up para exportar; §13 lo exige igual para activar una
  // recovery key, que es una puerta trasera permanente si alguien con la
  // sesión abierta la rota en silencio. Sólo un panel está abierto cada vez,
  // por eso comparten el mismo campo.
  const pasoExport = useStepUp({ proposito: 'export' });
  const pasoRecovery = useStepUp({ proposito: 'recovery' });
  const pasoEliminar = useStepUp({ proposito: 'delete-vault' });

  // Los items descifrados sólo se muestran si corresponden a ESTE
  // desbloqueo: si la bóveda se bloquea, `desbloqueada` ya es false y al
  // reabrir la `generacion` habrá cambiado (§9 R25). Memoizado para que la
  // identidad sea estable entre renders.
  const items = useMemo(
    () => (desbloqueada && datos?.gen === generacion ? datos.lista : []),
    [desbloqueada, datos, generacion],
  );
  // Ítems que NO superan la verificación de integridad (AAD). Se quedan
  // fuera de `items` para que uno corrupto no bloquee el desbloqueo, pero se
  // enseñan aparte para poder eliminarlos desde el panel.
  const itemsRotos = useMemo(
    () => (desbloqueada && datos?.gen === generacion ? datos.rotos || [] : []),
    [desbloqueada, datos, generacion],
  );
  const creada = Boolean(bootstrap && !bootstrap.boveda) || creandoNueva;
  const soyDueno = esDuenoDe(bootstrap);

  const sinItemsVisibles = desbloqueada && items.length === 0;
  useEffect(() => {
    let vivo = true;
    if (!sinItemsVisibles) {
      setRolSinCategorias(null);
      return undefined;
    }
    rolesSinCategorias(rolesDe(user))
      .then((r) => { if (vivo) setRolSinCategorias(r); })
      .catch(() => { if (vivo) setRolSinCategorias(null); });
    return () => { vivo = false; };
  }, [sinItemsVisibles, user]);

  // Bóveda visible pero sin envoltorio de DEK vigente: `cargarBoveda()`
  // devuelve `clave: null` (api.js) y `bootstrap.clave.envoltura` revienta
  // con un TypeError en vez de dar un mensaje. Suele quedar así si la
  // creación se cortó a mitad (fila de bóveda insertada, `guardarClave()`
  // falló) o si RLS no devuelve ninguna clave para tu usuario.
  const sinClave = Boolean(bootstrap?.boveda) && !bootstrap?.clave;
  const avisoSinClave =
    'Esta bóveda existe pero no tiene ninguna clave activa que desbloquear: ' +
    'no se puede abrir. Avisa a sistemas (falta el envoltorio de la DEK).';

  /**
   * Bootstrap + envolturas de recuperación SIEMPRE juntos (§25 R107).
   *
   * `cargarBoveda()` no las trae, así que quien haga `setBootstrap()` con su
   * resultado a secas dejaría `bootstrap.recuperacion` en `undefined` y el
   * panel de recuperación se rompería la próxima vez que se abriera. Toda
   * actualización del bootstrap pasa por aquí.
   */
  
const leerBootstrap = useCallback(async (vaultId = vaultIdPreferida) => {
  console.log('[DEBUG BOOTSTRAP] Iniciando cargarBoveda');

  const b = await cargarBoveda({ vaultId });

  console.log('[DEBUG BOVEDA]', {
    bovedaId: b?.bovedaId,
    tieneBoveda: Boolean(b?.boveda),
    tieneClave: Boolean(b?.clave),
    tieneClavePropia: Boolean(b?.clavePropia),
    migracionPendiente: b?.migracionPendiente,
    cantidadClaves: b?.claves?.length,
    claveVersion: b?.clave?.keyVersion,
    clavePropiaVersion: b?.clavePropia?.keyVersion,
    usuario: b?.yo,

    // usuario: (await supabase.auth.getUser()).data.user?.id,
  });

  let recuperacion = [];

  if (b.bovedaId) {
    try {
      recuperacion = await cargarRecuperacion(b.bovedaId);

      console.log('[DEBUG RECUPERACION]', {
        cantidad: recuperacion.length,
        tieneRecuperacion: recuperacion.length > 0,
      });
    } catch (err) {
      console.error('[ERROR RECUPERACION]', err);
      recuperacion = [];
    }
  }

  console.log('[DEBUG BOOTSTRAP] Finalizado');

  return { ...b, recuperacion };
}, [vaultIdPreferida]);

const recargar = useCallback(async () => {
  console.log('[DEBUG RECARGAR] Iniciando lectura');

  setCargando(true);
  setErrorCarga(null);
  setSinMigracion(null);

  try {
    const b = await leerBootstrap();

    console.log('[DEBUG RECARGAR] Bootstrap recibido', {
      bovedaId: b?.bovedaId,
      tieneClave: Boolean(b?.clave),
      tieneClavePropia: Boolean(b?.clavePropia),
      migracionPendiente: b?.migracionPendiente,
      cantidadClaves: b?.claves?.length,
    });

    setBootstrap(b);
    setActivaRecovery(b.recuperacion.length > 0);

  } catch (err) {
    console.error('[ERROR RECARGAR BÓVEDA]', err);

    if (err instanceof ErrorSinMigracion) {
      setSinMigracion(err);
    } else {
      setErrorCarga(err);
    }

  } finally {
    setCargando(false);
    console.log('[DEBUG RECARGAR] Finalizado');
  }
}, [leerBootstrap]);

useEffect(() => {
  console.log('[DEBUG EFFECT] Ejecutando recargar');

  void recargar();
}, [recargar]);

// El RLS de miembros sólo devuelve items con categoria asignada.
useEffect(() => {
  let vivo = true;

  listarCategorias()
    .then((lista) => {
      if (vivo) setCategorias(lista);
    })
    .catch((err) => {
      console.error('[ERROR CATEGORIAS]', err);
      if (vivo) setCategorias([]);
    });

  return () => {
    vivo = false;
  };
}, []);

  // El RLS de miembros sólo devuelve items con `categoria` asignada: sin
  // este catálogo la bóveda de equipo se vería vacía para los demás.
  useEffect(() => {
    let vivo = true;
    listarCategorias()
      .then((lista) => { if (vivo) setCategorias(lista); })
      .catch(() => { if (vivo) setCategorias([]); });
    return () => { vivo = false; };
  }, []);

  /**
   * Catálogo de roles para el selector «quién ve esta contraseña». Si el
   * backend no contesta se queda la lista de respaldo: es preferible
   * ofrecer los roles conocidos que dejar el selector vacío.
   */
  useEffect(() => {
    let vivo = true;
    if (!accessToken) return undefined;
    rolesAPI
      .listar(accessToken)
      .then((res) => {
        if (!vivo) return;
        const lista = Array.isArray(res?.roles) ? res.roles : [];
        setCatalogoRoles(lista.length > 0 ? lista : ROLES_RESPALDO);
      })
      .catch(() => { if (vivo) setCatalogoRoles(ROLES_RESPALDO); });
    return () => { vivo = false; };
  }, [accessToken]);

  /**
   * §40 — ¿el servidor tiene la columna `roles_visibles`? Si no, el
   * selector se oculta: ofrecer una restricción que la base de datos no
   * va a honorar sería peor que no ofrecerla.
   */
  useEffect(() => {
    let vivo = true;
    soportaRolesVisibles()
      .then((ok) => { if (vivo) setRolesVisiblesSoportados(ok); })
      .catch(() => { if (vivo) setRolesVisiblesSoportados(false); });
    return () => { vivo = false; };
  }, []);

  /**
   * Descifra todos los items visibles de la bóveda.
   *
   * Un ítem cuya autenticación falle (el AAD reconstruido no coincide con
   * el autenticado) NO bloquea el desbloqueo del resto: se separa en `rotos`
   * para poder enseñarlo y eliminarlo desde el panel. Devuelve
   * `{ lista, rotos }`.
   */
  const descifrarTodo = useCallback(async (cliente, lista) => {
    const resultados = await Promise.allSettled(
      lista.map(async (registro) => {
        const bytes = await cliente.descifrarItem(registro.envoltura, registro.contexto);
        return { ...registro, datos: await cliente.deserializarItem(bytes) };
      }),
    );
    const ok = [];
    const rotos = [];
    resultados.forEach((resultado, i) => {
      if (resultado.status === 'fulfilled') ok.push(resultado.value);
      else rotos.push(lista[i]);
    });
    return { lista: ok, rotos };
  }, []);

  /**
   * §11 — valida la contraseña de panel contra el backend ANTES de guardar
   * cualquier envoltura propia (migración / creación / recuperación): si no
   * es la contraseña real, no se llega a escribir nada y no queda la bóveda
   * envuelta bajo una contraseña que no sirve.
   *
   * No se usa en el desbloqueo normal: ahí la corrección la comprueba el
   * worker con R120 y el servidor no tiene por qué estar disponible.
   */
  const verificarPasswordPanel = useCallback(
    async (password) => {
      try {
        const r = await authAPI.verifyPassword(password, accessToken);
        if (!r?.valid) {
          setErrorMaestra('La contraseña de usuario no es correcta.');
          return false;
        }
        return true;
      } catch (err) {
        if (err?.status === 401) {
          setErrorMaestra('Tu sesión expiró. Vuelve a entrar para verificar la contraseña de usuario.');
          return false;
        }
        setErrorMaestra(
          `No se pudo verificar la contraseña de usuario: ${err?.error || err?.message || 'error del servidor'}`,
        );
        return false;
      }
    },
    [accessToken],
  );

  /**
   * Un admin (o el dueño) con la DEK abierta concede el acceso a cada
   * miembro que lo haya solicitado. Best-effort: si falla, la bóveda sigue
   * abierta y se reintenta en el próximo desbloqueo.
   */
  const concederPendientes = useCallback(async (b) => {
    try {
      const keyVersion = b.clave.keyVersion;
      const pendientes = await accesosPendientes({ vaultId: b.bovedaId, keyVersion });
      let concedidos = 0;
      for (const p of pendientes) {
        const r = await obtenerCliente().concederAcceso({ userId: p.userId, publica: p.bytes });
        const ok = await guardarConcesion({
          vaultId: b.bovedaId,
          userId: p.userId,
          publica: p.publica,
          keyVersion,
          efimera: r.efimera,
          envoltura: r.envoltura,
        });
        if (ok) concedidos += 1;
      }
      if (concedidos > 0) {
        setMensaje({ tipo: 'ok', texto: `Se activó el acceso a la bóveda de ${concedidos} persona(s).` });
      }
    } catch (err) {
      console.warn('[bóveda] no se pudieron conceder los accesos pendientes', err);
    }
  }, [obtenerCliente]);

  /** Desbloqueo normal: la envoltura de `b.clave` se abre con `password`. */
  const abrirCon = useCallback(async (b, password) => {
    const r = await desbloquear({ masterPassword: password, salt: b.salt, parametros: b.parametros });
    const cliente = obtenerCliente();
    await cliente.abrirDEK(b.clave.envoltura, b.clave.contexto);
    const { lista, rotos } = await descifrarTodo(cliente, b.items);
    setDatos({ gen: r.generacion, lista, rotos });
    setMaster('');
    setMaster2('');
    await registrarEvento({ evento: 'BOVED_UNLOCK', vaultId: b.bovedaId });
    await concederPendientes(b);
  }, [concederPendientes, descifrarTodo, desbloquear, obtenerCliente]);

  /**
   * Acceso sin maestra: si un admin ya concedió mi solicitud, la convierto
   * en mi envoltura propia y abro; si no, publico (o renuevo) la solicitud.
   * Devuelve true si la bóveda quedó abierta.
   */
  const accederSinMaestra = useCallback(async (password) => {
    if (!(await verificarPasswordPanel(password))) return false;
    const cliente = obtenerCliente();
    const vaultId = bootstrap.bovedaId;
    const base = { password, salt: bootstrap.salt, parametros: bootstrap.parametros, vaultId };
    const mio = await cargarMiAcceso(vaultId);

    if (mio?.concesion) {
      let propia = null;
      try {
        propia = await cliente.abrirAccesoConcedido({
          ...base,
          userId: mio.userId,
          solicitud: mio.solicitud,
          concesion: mio.concesion,
        });
      } catch {
        // La solicitud quedó bajo una contraseña anterior: se renueva abajo.
      }
      if (propia) {
        await guardarClavePropia({ vaultId, keyVersion: propia.keyVersion, envoltura: propia.envoltura });
        const b = await leerBootstrap();
        setBootstrap(b);
        await abrirCon(b, password);
        return true;
      }
    }

    const solicitud = await cliente.crearSolicitudAcceso(base);
    await guardarSolicitudAcceso({ vaultId, publica: solicitud.publica, envoltura: solicitud.envoltura });
    setMaster('');
    setMensaje({
      tipo: 'ok',
      texto:
        'Tu acceso a la bóveda quedó solicitado. Se activa solo la próxima vez que un administrador ' +
        'abra la bóveda; después entra aquí con tu contraseña de panel.',
    });
    return false;
  }, [abrirCon, bootstrap, leerBootstrap, obtenerCliente, verificarPasswordPanel]);

  const alDesbloquear = useCallback(
    async (e) => {
      e?.preventDefault?.();
      setErrorMaestra(null);
      setMensaje(null);
      if (!bootstrap?.boveda) {
        setErrorMaestra('No se pudo cargar la bóveda. Recarga la página.');
        return;
      }
      const migrando = usarMaestra && Boolean(bootstrap.migracionPendiente);
      try {
        // Sin envoltura propia (usuario nuevo, reset de contraseña, cuenta
        // re-enlazada): acceso por solicitud, sin la maestra.
        if (!migrando && !bootstrap.clavePropia) {
          await accederSinMaestra(master);
          return;
        }
        if (migrando) {
          // la contraseña de panel se verifica en el backend ANTES de derivar
          // nada: la fila propia se guarda bajo una contraseña que abre el panel.
          if (!(await verificarPasswordPanel(master2))) return;
          const r = await desbloquear({ masterPassword: master, salt: bootstrap.salt, parametros: bootstrap.parametros });
          const cliente = obtenerCliente();
          await cliente.abrirDEK(bootstrap.clave.envoltura, bootstrap.clave.contexto);
          const nueva = await cliente.migrarClaveUsuario({ passwordUsuario: master2 });
          await guardarClavePropia({
            vaultId: bootstrap.bovedaId,
            keyVersion: nueva.contexto.keyVersion,
            envoltura: nueva.envoltura,
          });
          const b = await leerBootstrap();
          setBootstrap(b);
          setUsarMaestra(false);
          const { lista, rotos } = await descifrarTodo(cliente, b.items);
          setDatos({ gen: r.generacion, lista, rotos });
          setMaster('');
          setMaster2('');
          await registrarEvento({ evento: 'BOVED_UNLOCK', vaultId: b.bovedaId });
          await concederPendientes(b);
          return;
        }
        try {
          await abrirCon(bootstrap, master);
        } catch (err) {
          if (err?.name !== 'ErrorDescifrado') throw err;
          bloquear();
          // Mi envoltura no abre: o la contraseña es incorrecta (lo dice el
          // backend) o quedó bajo una contraseña anterior y se pide acceso.
          await accederSinMaestra(master);
        }
      } catch (err) {
        setErrorMaestra(
          err?.name === 'ErrorDescifrado'
            ? 'No se pudo abrir la bóveda con esa contraseña.'
            : err?.message || 'No se pudo desbloquear.',
        );
        bloquear();
      }
    },
    [
      abrirCon,
      accederSinMaestra,
      bootstrap,
      bloquear,
      concederPendientes,
      descifrarTodo,
      desbloquear,
      leerBootstrap,
      master,
      master2,
      obtenerCliente,
      usarMaestra,
      verificarPasswordPanel,
    ],
  );

  const alRepararClaveDueno = useCallback(async (e) => {
    e?.preventDefault?.();
    setErrorReparacion(null);
    if (!bootstrap?.duenoSinClave || !bootstrap?.clavePropia) return;
    if (!formReparacion.passwordActual || !formReparacion.passwordDueno) {
      setErrorReparacion('Completa ambas contraseñas.');
      return;
    }
    if (formReparacion.passwordDueno !== formReparacion.confirmacion) {
      setErrorReparacion('La contraseña del dueño no coincide.');
      return;
    }
    setTrabajando(true);
    try {
      // Antes de reenvolver: comprobar que la contraseña escrita es
      // REALMENTE la del dueño. Sin esto, un error de tipeo le deja una
      // envoltura que no puede abrir y el mensaje de "ya podés abrir la
      // bóveda con tu contraseña" sería falso.
      const delDueno = await authAPI.verifyUserPassword(
        bootstrap.ownerId,
        formReparacion.passwordDueno,
        accessToken,
      );
      if (!delDueno?.valid) {
        setErrorReparacion('La contraseña del dueño no es correcta.');
        return;
      }

      const nueva = await obtenerCliente().reenvolverConPassword({
        passwordActual: formReparacion.passwordActual,
        passwordNueva: formReparacion.passwordDueno,
        salt: bootstrap.salt,
        parametros: bootstrap.parametros,
        envoltura: bootstrap.clavePropia.envoltura,
        contexto: bootstrap.clavePropia.contexto,
      });
      await repararClaveDueno({
        vaultId: bootstrap.bovedaId,
        // `reenvolverConPassword` devuelve SÓLO la envoltura nueva (no el
        // contexto): la versión vigente de la DEK se toma del contexto de
        // la envoltura propia, que es la que se acaba de reenvolver.
        keyVersion: bootstrap.clavePropia.keyVersion,
        envoltura: nueva.envoltura,
      });
      setFormReparacion({ passwordActual: '', passwordDueno: '', confirmacion: '' });
      await recargar();
      setMensaje({ tipo: 'ok', texto: 'Acceso del dueño reparado. Ya puede abrir la bóveda con su contraseña.' });
    } catch (err) {
      setErrorReparacion(err?.message || 'No se pudo reparar el acceso del dueño.');
    } finally {
      setTrabajando(false);
    }
  }, [bootstrap, formReparacion, obtenerCliente, recargar]);

  const alCrear = useCallback(
    async (e) => {
      e?.preventDefault?.();
      setErrorMaestra(null);
      if (!master || !master2) {
        setErrorMaestra('Completa la contraseña maestra y tu contraseña de panel.');
        return;
      }
      if (!(await verificarPasswordPanel(master2))) return;
      try {
        const ownerId = await obtenerOwnerId();
        const vaultId = crypto.randomUUID();
        const salt = saltAleatorio();

        const r = await desbloquear({ masterPassword: master, salt, parametros: ARGON2 });
        const cliente = obtenerCliente();

        const contextoDEK = { vaultId, keyVersion: 1 };
        const contextoItem = {
          vaultId,
          itemId: crypto.randomUUID(),
          ownerId,
          tenantId: null,
          revision: 1,
          keyVersion: 1,
        };

        const creada = await cliente.crearBoveda(ITEM_VACIO, contextoItem, contextoDEK);
        await crearBoveda({
          id: vaultId,
          salt,
          parametros: parametrosUsados(ARGON2),
          envolturaClave: creada.dek.envoltura,
          fuente: 'maestra',
          nombre: nombreNueva,
        });
        const propia = await cliente.migrarClaveUsuario({ passwordUsuario: master2 });
        await guardarClavePropia({
          vaultId,
          keyVersion: propia.contexto.keyVersion,
          envoltura: propia.envoltura,
        });
        await guardarItem({
          vaultId,
          contexto: contextoItem,
          envoltura: creada.envoltura,
          tipo: null,
        });
        await registrarEvento({ evento: 'BOVED_CREATE', vaultId });

        setVaultIdPreferida(vaultId);
        const recienCreada = await leerBootstrap(vaultId);
        setBootstrap(recienCreada);
        setActivaRecovery(false);
        setDatos({
          gen: r.generacion,
          lista: [{ ...recienCreada.items[0], datos: ITEM_VACIO }],
          rotos: [],
        });
        setMaster('');
        setMaster2('');
        setCreandoNueva(false);
        setMensaje('Bóveda creada. Guarda la contraseña maestra para migrar a los demás usuarios.');
      } catch (err) {
        setErrorMaestra(err?.message || 'No se pudo crear la bóveda.');
        bloquear();
      }
    },
    [bloquear, desbloquear, leerBootstrap, master, master2, nombreNueva, obtenerCliente, verificarPasswordPanel],
  );


  /**
   * Borra la propia bóveda cuando está vacía y sin envoltorio de DEK (el
   * estado que deja una creación interrumpida a mitad de camino). Al
   * recargar, sin ninguna bóveda la pantalla ofrece «Crear bóveda segura».
   */
  const alReparar = useCallback(async () => {
    setErrorMaestra(null);
    setReparando(true);
    try {
      await eliminarBovedaPropia(bootstrap?.propiaId);
      await recargar();
    } catch (err) {
      setErrorMaestra(err?.message || 'No se pudo reparar la bóveda.');
    } finally {
      setReparando(false);
    }
  }, [bootstrap, recargar]);

  const alEliminarBoveda = useCallback(async () => {
    const vaultId = bootstrap?.bovedaId;
    if (!esGestor || !vaultId) return;
    const confirmacion = window.prompt(
      `Esta acción elimina la bóveda y todos sus secretos.\n\nEscribe ELIMINAR para continuar:`,
    );
    if (confirmacion !== 'ELIMINAR') return;
    if (!(await pasoEliminar.autorizar(masterPanel))) return;
    if (!window.confirm('Confirma por última vez: la eliminación no se puede deshacer.')) return;

    setTrabajando(true);
    try {
      await registrarEvento({
        evento: 'BOVED_DELETE',
        vaultId,
        detalle: JSON.stringify({ alcance: 'boveda_completa' }),
      });
      await eliminarBovedaAdministrativa(vaultId);
      bloquear();
      setDatos(null);
      setBootstrap(await leerBootstrap());
      setMensaje({ tipo: 'ok', texto: 'Bóveda eliminada correctamente.' });
      setMasterPanel('');
      setPanel(null);
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err?.message || 'No se pudo eliminar la bóveda.' });
    } finally {
      setTrabajando(false);
    }
  }, [bloquear, bootstrap, leerBootstrap, masterPanel, pasoEliminar, esGestor]);

  const alEliminarBovedaBloqueada = useCallback(async (e) => {
    e?.preventDefault?.();
    const vaultId = bovedaAEliminar || bootstrap?.boveda?.id;
    if (!esGestor || !vaultId) return;
    setErrorEliminarBloqueada(null);
    if (confirmacionEliminarBloqueada !== 'ELIMINAR') {
      setErrorEliminarBloqueada('Escribe ELIMINAR para confirmar.');
      return;
    }
    if (!(await verificarPasswordPanel(passwordEliminarBloqueada))) return;
    if (!window.confirm('Confirma por última vez: la eliminación no se puede deshacer.')) return;

    setTrabajando(true);
    try {
      await registrarEvento({
        evento: 'BOVED_DELETE',
        vaultId,
        detalle: JSON.stringify({ alcance: 'boveda_completa' }),
      });
      await eliminarBovedaAdministrativa(vaultId);
      setVaultIdPreferida(null);
      setBovedaAEliminar('');
      setPasswordEliminarBloqueada('');
      setConfirmacionEliminarBloqueada('');
      await recargar();
      setMensaje({ tipo: 'ok', texto: 'Bóveda eliminada correctamente.' });
    } catch (err) {
      setErrorEliminarBloqueada(err?.message || 'No se pudo eliminar la bóveda.');
    } finally {
      setTrabajando(false);
    }
  }, [
    bovedaAEliminar,
    bootstrap,
    confirmacionEliminarBloqueada,
    passwordEliminarBloqueada,
    esGestor,
    recargar,
    registrarEvento,
    eliminarBovedaAdministrativa,
    verificarPasswordPanel,
  ]);

  const alGuardar = useCallback(
    async (e) => {
      e?.preventDefault();
      setMensaje(null);
      if (!puedeEscribir) {
        setMensaje({ tipo: 'error', texto: SOLO_ESCRITURA });
        return;
      }
      const cliente = obtenerCliente();
      // La restricción por rol viaja en la COLUMNA (metadato en claro, como
      // `categoria`) para que el RLS pueda aplicarla sin descifrar nada.
      // Si el servidor no tiene la columna, no se manda: el selector está
      // oculto, así que `form.rolesVisibles` sería null de todas formas.
      // `undefined` (no `null`): actualizarItem sólo omite la columna con
      // undefined; con null la manda y PostgREST falla si no existe.
      const rolesVisibles = rolesVisiblesSoportados
        ? normalizarRolesVisibles(form.rolesVisibles)
        : undefined;
      try {
        if (editando) {
          const registro = items.find((i) => i.id === editando);
          const contexto = { ...registro.contexto, revision: registro.revision + 1 };
          const envoltura = await cliente.cifrarItem(form, contexto);
          await actualizarItem({
            id: registro.id,
            contexto,
            envoltura,
            tipo: null,
            categoria: form.categoria || null,
            rolesVisibles,
          });
          await registrarEvento({ evento: 'BOVED_UPDATE', itemId: registro.id });
        } else {
          const ownerId = await obtenerOwnerId();
          const contexto = {
            vaultId: bootstrap.bovedaId,
            itemId: crypto.randomUUID(),
            ownerId,
            tenantId: null,
            revision: 1,
            keyVersion: 1,
          };
          const envoltura = await cliente.cifrarItem(form, contexto);
          await guardarItem({
            vaultId: bootstrap.bovedaId,
            contexto,
            envoltura,
            tipo: null,
            categoria: form.categoria || null,
            rolesVisibles,
          });
          await registrarEvento({ evento: 'BOVED_CREATE', itemId: contexto.itemId });
        }
        const b = await leerBootstrap();
        setBootstrap(b);
        setActivaRecovery(b.recuperacion.length > 0);
        const { lista, rotos } = await descifrarTodo(cliente, b.items);
        setDatos({ gen: generacion, lista, rotos });
        setForm(ITEM_VACIO);
        setEditando(null);
        setAbriendoForm(false);
      } catch (err) {
        setMensaje({ tipo: 'error', texto: err?.message || 'No se pudo guardar.' });
      }
    },
    [bootstrap, descifrarTodo, editando, form, generacion, items, leerBootstrap, obtenerCliente, puedeEscribir, rolesVisiblesSoportados],
  );

  const alEliminar = useCallback(
    async (registro) => {
      setMensaje(null);
      if (!puedeEscribir) {
        setMensaje({ tipo: 'error', texto: SOLO_ESCRITURA });
        return;
      }
      try {
        await eliminarItem(registro.id);
        await registrarEvento({ evento: 'BOVED_DELETE', itemId: registro.id });
        setDatos({
          gen: generacion,
          lista: items.filter((i) => i.id !== registro.id),
          rotos: (datos?.rotos || []).filter((r) => r.id !== registro.id),
        });
      } catch (err) {
        setMensaje({ tipo: 'error', texto: err?.message || 'No se pudo eliminar.' });
      }
    },
    [datos, generacion, items, puedeEscribir],
  );

  /**
   * Borra (lógicamente) los ítems que no pasan la verificación de
   * integridad. Su ciphertext va ligado a un `itemId` que ya no coincide con
   * el de su fila, así que no son descifrables por nadie: sólo estorban.
   */
  const alEliminarRotos = useCallback(async () => {
    setMensaje(null);
    if (!esGestor) {
      setMensaje({ tipo: 'error', texto: SOLO_ESCRITURA });
      return;
    }
    const total = itemsRotos.length;
    try {
      for (const registro of itemsRotos) {
        await eliminarItem(registro.id);
        await registrarEvento({ evento: 'BOVED_DELETE', itemId: registro.id });
      }
      setDatos({ gen: generacion, lista: items, rotos: [] });
      setMensaje({ tipo: 'ok', texto: `${total} secreto(s) dañado(s) eliminado(s).` });
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err?.message || 'No se pudieron eliminar los ítems dañados.' });
    }
  }, [generacion, items, itemsRotos, esGestor]);

  // ---------------------------------------------------------------------
  // Fase 4 — §25 recuperación, §27 cambio de maestra, §28 exportación.
  // ---------------------------------------------------------------------

  const fallo = (err, porDefecto) =>
    setMensaje({ tipo: 'error', texto: err?.message || porDefecto });

  /**
   * §25.3 R105/R106 — genera la recovery key EN cliente y reenvuelve las
   * DEKs bajo ella. Ni la key ni la KEK de recuperación salen de este
   * navegador (§25.1 anti-escrow): a servidor sólo va ciphertext.
   *
   * Antes, step-up con la maestra (§13): reenvolver todas las DEKs bajo una
   * clave nueva equivale a instalar una puerta trasera, y eso no puede
   * hacerse sólo con la sesión abierta.
   */
  const alGenerarRecovery = useCallback(async () => {
    setMensaje(null);
    if (!soyDueno) {
      return fallo(null, 'Sólo el dueño de la bóveda puede crear o renovar la recovery key (§25).');
    }
    if (!(await pasoRecovery.autorizar(masterPanel))) {
      setMasterPanel('');
      return;
    }
    setTrabajando(true);
    try {
      const { bytes, texto } = generarRecoveryKey();
      const cliente = obtenerCliente();
      const r = await cliente.activarRecuperacion({
        recoveryKey: bytes,
        salt: bootstrap.salt,
        vaultId: bootstrap.bovedaId,
        envolturas: bootstrap.claves.map((c) => ({ keyVersion: c.keyVersion, envoltura: c.envoltura })),
      });
      borrar(bytes);
      await guardarRecuperacion({ vaultId: bootstrap.bovedaId, envolturas: r.envolturas });
      await registrarEvento({ evento: 'BOVED_RECOVERY_ACTIVATE', vaultId: bootstrap.bovedaId });
      setRecoveryTexto(texto);
      setActivaRecovery(true);
      setBootstrap({ ...bootstrap, recuperacion: r.envolturas });
      setMasterPanel('');
    } catch (err) {
      fallo(err, 'No se pudo activar la recuperación.');
    } finally {
      setTrabajando(false);
    }
  }, [bootstrap, masterPanel, obtenerCliente, pasoRecovery, soyDueno]);

  /**
   * §28 — export cifrado versionado con passphrase propia (R121), límite
   * por hora (R125), step-up (§28 «requerir step-up authentication») y
   * auditoría con recuento, nunca con contenido (R124).
   */
  const alExportar = useCallback(
    async (e) => {
      e?.preventDefault?.();
      setMensaje(null);
      // Sin secretos descifrados no hay nada que exportar: si la bóveda
      // está bloqueada o la generación cambió, `items` está vacío y un
      // export en silencio de 0 items es un fallo, no un resultado.
      if (items.length === 0) {
        return fallo(null, 'No hay secretos descifrados: desbloquea la bóveda antes de exportar.');
      }
      if (!(await pasoExport.autorizar(masterPanel))) {
        setMasterPanel('');
        return;
      }
      setTrabajando(true);
      try {
        const desde = new Date(Date.now() - 60 * 60 * 1000).toISOString();
        puedeExportar(await contarEventos({ evento: 'BOVED_EXPORT', desdeIso: desde }));

        const passphrase = generarPassphraseExport();
        const fichero = await obtenerCliente().crearExport({
          items: items.map((i) => i.datos),
          passphrase,
          vaultId: bootstrap.bovedaId,
        });
        await registrarEvento({
          evento: 'BOVED_EXPORT',
          vaultId: bootstrap.bovedaId,
          detalle: detalleAuditoriaExport(fichero),
        });
        descargar(`greenline-boveda-${fichero.created_at.slice(0, 10)}.json`, JSON.stringify(fichero, null, 2));
        setMensaje({
          tipo: 'ok',
          texto: `Exportado (${fichero.item_count} secretos). Passphrase de apertura: ${passphrase} — guárdala en un sitio distinto del fichero: no se puede recuperar.`,
        });
        setPanel(null);
        setMasterPanel('');
      } catch (err) {
        fallo(err, err instanceof ErrorExport ? err.message : 'No se pudo exportar.');
      } finally {
        setTrabajando(false);
      }
    },
    [bootstrap, items, masterPanel, obtenerCliente, pasoExport],
  );

  // ---------------------------------------------------------------------
  // §28.1 R122 — importar un export cifrado.
  // ---------------------------------------------------------------------

  /**
   * El fichero llega de disco y por tanto es un fichero HOSTIL: se acepta
   * sólo el formato conocido y cada secreto se reduce a la lista blanca de
   * campos de `ITEM_VACIO` antes de cifrarlo. Así un JSON con campos
   * raros no acaba ni en la base de datos ni, más tarde, en el DOM (§16).
   */
  const alElegirFichero = useCallback(async (e) => {
    const archivo = e?.target?.files?.[0];
    if (!archivo) return;
    setMensaje(null);
    setFicheroImport(null);
    try {
      const texto = await archivo.text();
      const datos = JSON.parse(texto);
      // Etiqueta de formato; la validación estricta (versión, cifrado,
      // AAD…) la hace `abrirExport` dentro del worker.
      if (datos?.format !== FORMATO_EXPORT || typeof datos?.format_version !== 'number') {
        return fallo(null, `«${archivo.name}» no es un export de bóveda de GreenLine.`);
      }
      setFicheroImport({ nombre: archivo.name, datos, sourceVaultId: extraerVaultIdExport(datos) });
    } catch {
      fallo(null, `No se pudo leer «${archivo.name}»: no es JSON válido.`);
    } finally {
      // El input no se queda con el fichero: nada se conserva en memoria
      // más allá de lo que el usuario está importando ahora mismo.
      if (e?.target) e.target.value = '';
    }
  }, []);

  const alImportar = useCallback(
    async (ev) => {
      ev?.preventDefault?.();
      setMensaje(null);
      if (!esGestor) return fallo(null, SOLO_ESCRITURA);
      if (!ficheroImport) return fallo(null, 'Elige primero un fichero de export.');

      setTrabajando(true);
      try {
        const cliente = obtenerCliente();
        // R52: el Argon2id de apertura va al worker, no a la página.
        const secretos = await cliente.abrirExport({
          exportacion: ficheroImport.datos,
          passphrase: passImport.trim(),
          vaultId: bootstrap.bovedaId,
          sourceVaultId: ficheroImport.sourceVaultId,
        });

        if (!Array.isArray(secretos) || secretos.length === 0) {
          return fallo(null, 'El fichero no contiene secretos.');
        }
        if (secretos.length > MAX_IMPORT_POR_FICHERO) {
          return fallo(
            null,
            `El fichero declara ${secretos.length} secretos y el máximo por importación es ${MAX_IMPORT_POR_FICHERO}.`,
          );
        }
        // Doble confirmación explícita (§28: «mostrar advertencia»).
        const seguro = window.confirm(
          `Se añadirán ${secretos.length} secretos a ESTA bóveda.\n\n` +
            'No se sustituye nada: si un secreto ya existe con el mismo título, ' +
            'quedará como una entrada aparte. ¿Continuar?',
        );
        if (!seguro) return;

        const ownerId = await obtenerOwnerId();
        let importados = 0;
        for (const bruto of secretos) {
          const itemImportado = normalizarImportado(bruto);
          if (!categorias.some((categoria) => categoria.clave === itemImportado.categoria)) {
            throw new Error(
              `El secreto «${itemImportado.title || 'sin título'}» no tiene una categoría válida para esta bóveda.`,
            );
          }
          const contexto = {
            vaultId: bootstrap.bovedaId,
            itemId: crypto.randomUUID(),
            ownerId,
            tenantId: null,
            revision: 1,
            keyVersion: 1,
          };
          const envoltura = await cliente.cifrarItem(itemImportado, contexto);
          await guardarItem({
            vaultId: bootstrap.bovedaId,
            contexto,
            envoltura,
            tipo: null,
            categoria: itemImportado.categoria,
          });
          importados += 1;
        }

        await registrarEvento({
          evento: 'BOVED_IMPORT',
          vaultId: bootstrap.bovedaId,
          detalle: JSON.stringify({ formato: FORMATO_EXPORT, items: importados }),
        });

        const b = await leerBootstrap();
        setBootstrap(b);
        setActivaRecovery(b.recuperacion.length > 0);
        const { lista, rotos } = await descifrarTodo(cliente, b.items);
        setDatos({ gen: generacion, lista, rotos });
        setFicheroImport(null);
        setPassImport('');
        setPanel(null);
        setMensaje({ tipo: 'ok', texto: `Importados ${importados} secretos.` });
      } catch (err) {
        fallo(err, 'No se pudo importar el fichero.');
      } finally {
        setTrabajando(false);
      }
    },
    [bootstrap, descifrarTodo, ficheroImport, generacion, leerBootstrap, obtenerCliente, passImport, esGestor],
  );

  /**
   * §25.3 R107/R109 + §11 — usar la recovery key: abre las DEKs con ella,
   * las reenvuelve bajo MI contraseña de panel (MISMO salt: no rota),
   * guarda mi fila con upsert, REVOCA la recovery key y cierra el resto
   * de sesiones. La contraseña de panel se verifica en el backend ANTES de
   * escribir nada — si se teclea mal, no queda la fila propia envuelta
   * bajo una contraseña inútil. Sólo se hace desde la pantalla de
   * desbloqueo.
   */
  const alUsarRecovery = useCallback(
    async (e) => {
      e?.preventDefault?.();
      setErrorMaestra(null);
      if (!soyDueno) {
        setErrorMaestra('Sólo el dueño de la bóveda puede usar la recovery key (§25).');
        return;
      }
      if (!formRecovery.password) {
        setErrorMaestra('Escribe tu contraseña de panel.');
        return;
      }
      if (!(await verificarPasswordPanel(formRecovery.password))) return;
      setTrabajando(true);
      try {
        const bytes = parsearRecoveryKey(formRecovery.key);
        const cliente = obtenerCliente();
        const r = await cliente.reenvolverDesdeRecuperacion({
          recoveryKey: bytes,
          salt: bootstrap.salt,
          vaultId: bootstrap.bovedaId,
          passwordUsuario: formRecovery.password,
          parametros: bootstrap.parametros,
          envolturas: bootstrap.recuperacion,
        });
        borrar(bytes);

        for (const { keyVersion, envoltura } of r.envolturas) {
          await guardarClavePropia({
            vaultId: bootstrap.bovedaId,
            keyVersion,
            envoltura,
          });
        }
        // R107 — un solo uso: la recovery key queda revocada.
        await revocarRecuperacion(bootstrap.bovedaId);
        await registrarEvento({ evento: 'BOVED_RECOVERY', vaultId: bootstrap.bovedaId });
        // R109 — todas las sesiones, fuera.
        await revocarOtrasSesiones();

        setFormRecovery({ key: '', password: '' });
        setViendoRecuperacion(false);
        setActivaRecovery(false);
        await recargar();
        setErrorMaestra(null);
        setMensaje(null);
        alert(
          'Bóveda recuperada con tu contraseña de panel. La recovery key ha quedado revocada ' +
            'y las demás sesiones cerradas. Desbloquea ahora con tu contraseña de usuario.',
        );
      } catch (err) {
        setErrorMaestra(err?.message || 'La recovery key no es válida.');
      } finally {
        setTrabajando(false);
      }
    },
    [bootstrap, formRecovery, obtenerCliente, recargar, soyDueno, verificarPasswordPanel],
  );

  if (cargando) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-gray-500">
        <ShieldCheck className="h-4 w-4 animate-pulse" /> Cargando bóveda…
      </div>
    );
  }

  if (sinMigracion) {
    return (
      <div className="m-6 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="font-semibold">Falta la migración de la bóveda</p>
        <p className="mt-1">{sinMigracion.message}</p>
        <p className="mt-3 text-xs">
          Tablas requeridas: greenline_vaults, greenline_vault_keys, greenline_vault_items,
          greenline_vault_events.
        </p>
      </div>
    );
  }

  if (errorCarga) {
    return (
      <div className="m-6 rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
        <p className="font-semibold">No se pudo leer la bóveda</p>
        <p className="mt-1">{errorCarga.message}</p>
        <button
          type="button"
          onClick={() => void recargar()}
          className="mt-3 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white"
        >
          Reintentar
        </button>
      </div>
    );
  }

  if (!desbloqueada) {
    // §11 — sin envoltura propia todavía: se ofrece la maestra legado UNA
    // vez, junto a la contraseña de panel, y al guardarla la siguiente
    // apertura es sólo con la contraseña de usuario.
    const migrando = !creada && usarMaestra && Boolean(bootstrap?.migracionPendiente);
    const pidiendoAcceso = !creada && !migrando && Boolean(bootstrap?.boveda) && !bootstrap?.clavePropia;
    return (
      <div className="m-6 max-w-lg rounded-xl border border-gray-200 bg-white p-6">
        <div className="flex items-center gap-2">
          <Lock className="h-5 w-5 text-brand" />
          <h2 className="text-lg font-bold text-gray-900">
            {creada ? 'Crear bóveda segura' : 'Desbloquear bóveda'}
          </h2>
        </div>
        <p className="mt-2 text-sm text-gray-500">
          {creada
            ? 'Define una contraseña maestra para esta bóveda y una contraseña de panel para tu acceso. La maestra se necesitará para migrar a cada usuario.'
            : 'Se deriva la clave en tu equipo (Argon2id) con tu contraseña de usuario y sólo se envía material cifrado.'}
        </p>

        {bootstrap?.bovedas?.length > 0 && !creandoNueva && (
          <div className="mt-4">
            <label className="block">
              <span className="text-xs font-medium text-gray-600">Bóveda</span>
              <select
                value={bootstrap.boveda?.id || ''}
                onChange={(e) => {
                  const id = e.target.value;
                  setVaultIdPreferida(id || null);
                  setBovedaAEliminar(id || '');
                  setErrorEliminarBloqueada(null);
                  void leerBootstrap(id || null).then((b) => {
                    setBootstrap(b);
                    setActivaRecovery(b.recuperacion.length > 0);
                  }).catch((err) => setErrorCarga(err));
                }}
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              >
                {bootstrap.bovedas.map((vault) => (
                  <option key={vault.id} value={vault.id}>
                    {etiquetaBoveda(vault, bootstrap.yo)}
                  </option>
                ))}
              </select>
            </label>
            {esGestor && (
              <form onSubmit={alEliminarBovedaBloqueada} className="mt-3 space-y-2 rounded-lg border border-red-100 bg-red-50 p-3">
                <p className="text-xs font-semibold text-red-800">Eliminar la bóveda seleccionada</p>
                <input
                  type="password"
                  value={passwordEliminarBloqueada}
                  onChange={(e) => setPasswordEliminarBloqueada(e.target.value)}
                  placeholder="Contraseña de usuario"
                  autoComplete="current-password"
                  required
                  className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs focus:border-red-400 focus:outline-none"
                />
                <input
                  value={confirmacionEliminarBloqueada}
                  onChange={(e) => setConfirmacionEliminarBloqueada(e.target.value)}
                  placeholder="Escribe ELIMINAR"
                  autoComplete="off"
                  required
                  className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs focus:border-red-400 focus:outline-none"
                />
                {errorEliminarBloqueada && (
                  <p className="text-xs font-medium text-red-700" role="alert">
                    {errorEliminarBloqueada}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={trabajando || !passwordEliminarBloqueada || confirmacionEliminarBloqueada !== 'ELIMINAR'}
                  className="rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                >
                  Eliminar definitivamente
                </button>
              </form>
            )}
          </div>
        )}

        {esGestor && !creada && !creandoNueva && (
          <button
            type="button"
            onClick={() => {
              setCreandoNueva(true);
              setMaster('');
              setMaster2('');
              setErrorMaestra(null);
            }}
            className="mt-4 inline-flex items-center gap-2 rounded-lg border border-brand/30 px-3 py-2 text-xs font-semibold text-brand hover:bg-brand/5"
          >
            <Plus className="h-4 w-4" />
            Crear otra bóveda
          </button>
        )}

        {creandoNueva && (
          <button
            type="button"
            onClick={() => {
              setCreandoNueva(false);
              setMaster('');
              setMaster2('');
              setErrorMaestra(null);
            }}
            className="mt-4 text-xs font-medium text-gray-500 underline hover:text-gray-700"
          >
            Cancelar creación
          </button>
        )}

        {creada && !esGestor && (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Sólo ADMIN y DESARROLLADOR_WEB pueden crear bóvedas.
          </p>
        )}

        {sinClave && !pidiendoAcceso && !bootstrap?.propiaReparable && (
          <p
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
            role="alert"
          >
            {avisoSinClave}
          </p>
        )}

        {bootstrap?.propiaSinClave && !sinClave && !bootstrap?.propiaReparable && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Tu bóveda propia no tiene una clave activa, así que se está abriendo otra bóveda a la
            que tienes acceso. Avisa a sistemas para regenerar la clave de tu usuario.
          </p>
        )}

        {soyDueno && bootstrap?.propiaReparable && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
            <p className="text-xs text-amber-800">
              Tu bóveda propia está vacía y sin clave: no se puede abrir (una creación se cortó a
              mitad de camino). Puedes eliminarla y crear una nueva.
            </p>
            <button
              type="button"
              onClick={alReparar}
              disabled={reparando || ocupado}
              className="mt-2 text-xs font-semibold text-amber-700 underline hover:text-amber-900 disabled:opacity-50"
            >
              {reparando ? 'Reparando…' : 'Reparar bóveda (eliminar la vacía)'}
            </button>
          </div>
        )}

        <form onSubmit={creada ? alCrear : alDesbloquear} className="mt-5 space-y-3">
          {pidiendoAcceso && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Primera vez (o cambiaste tu contraseña): escribe tu contraseña de panel. Si un
              administrador ya activó tu acceso, la bóveda se abre; si no, queda solicitado y se
              activa la próxima vez que un administrador la abra.
            </p>
          )}

          {migrando && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Primera apertura con clave por usuario: introduce la maestra legado y, además, tu
              contraseña de panel. Al guardar, la bóveda queda envuelta bajo TÚ contraseña y después
              sólo pedirá ésta.
            </p>
          )}

          {creada && (
            <label className="block">
              <span className="text-xs font-medium text-gray-600">Nombre de la bóveda</span>
              <input
                type="text"
                value={nombreNueva}
                onChange={(e) => setNombreNueva(e.target.value)}
                maxLength={80}
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
          )}

          <label className="block">
            <span className="text-xs font-medium text-gray-600">
              {creada
                ? 'Contraseña maestra de la bóveda (guárdala)'
                : migrando
                  ? 'Contraseña maestra (legado)'
                  : 'Tu contraseña de usuario (contraseña de panel)'}
            </span>
            <input
              type="password"
              value={master}
              onChange={(e) => setMaster(e.target.value)}
              autoComplete={migrando ? 'off' : 'current-password'}
              autoCorrect="off"
              spellCheck={false}
              required
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </label>

          {creada && (
            <label className="block">
              <span className="text-xs font-medium text-gray-600">Tu contraseña de panel</span>
              <input
                type="password"
                value={master2}
                onChange={(e) => setMaster2(e.target.value)}
                autoComplete="new-password"
                required
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
          )}

          {migrando && !creada && (
            <label className="block">
              <span className="text-xs font-medium text-gray-600">Tu contraseña de panel</span>
              <input
                type="password"
                value={master2}
                onChange={(e) => setMaster2(e.target.value)}
                autoComplete="current-password"
                required
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
          )}

          {errorMaestra && (
            <p className="text-xs font-medium text-red-600" role="alert">{errorMaestra}</p>
          )}

          {mensaje && !errorMaestra && (
            <p
              className={`text-xs ${mensaje.tipo === 'error' ? 'text-red-600' : 'text-emerald-700'}`}
              role="status"
            >
              {mensaje.texto}
            </p>
          )}

          <button
            type="submit"
            disabled={
              ocupado ||
              master.length === 0 ||
              (sinClave && !migrando && !pidiendoAcceso) ||
              (creada && !esGestor) ||
              ((creada || migrando) && master2.length === 0)
            }
            className="w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-dark disabled:opacity-50"
          >
            {ocupado
              ? 'Derivando clave…'
              : creada
                ? 'Crear bóveda'
                : migrando
                  ? 'Migrar y desbloquear'
                  : pidiendoAcceso
                    ? 'Entrar a la bóveda'
                    : 'Desbloquear'}
          </button>
        </form>

        {!creada && bootstrap?.migracionPendiente && (
          <button
            type="button"
            onClick={() => { setUsarMaestra((v) => !v); setErrorMaestra(null); }}
            className="mt-2 text-xs font-medium text-gray-500 underline hover:text-gray-700"
          >
            {usarMaestra ? 'Entrar sin la contraseña maestra' : 'Tengo la contraseña maestra'}
          </button>
        )}

        {ocupado && (
          <p className="mt-3 text-xs text-gray-400">
            Argon2id tarda ~1 s a propósito: se ejecuta en un worker y no bloquea la página.
          </p>
        )}

        {!creada && soyDueno && bootstrap?.recuperacion?.length > 0 && (
          <div className="mt-5 border-t border-gray-100 pt-4">
            {!viendoRecuperacion ? (
              <button
                type="button"
                onClick={() => setViendoRecuperacion(true)}
                className="text-xs font-medium text-amber-600 hover:text-amber-700"
              >
                ¿Olvidaste tu contraseña de usuario? Usa tu recovery key
              </button>
            ) : (
              <form onSubmit={alUsarRecovery} className="space-y-3">
                <p className="text-xs text-gray-500">
                  Se reenvuelven las claves con tu contraseña de panel (si no la recuerdas,
                  restablécela primero con «Olvidé mi contraseña»). Después, la recovery key queda
                  <strong> revocada</strong> y las demás sesiones se cierran (§25 R107/R109).
                </p>
                <label className="block">
                  <span className="text-xs font-medium text-gray-600">Recovery key</span>
                  <textarea
                    value={formRecovery.key}
                    onChange={(e) => setFormRecovery({ ...formRecovery, key: e.target.value })}
                    rows={2}
                    spellCheck={false}
                    autoComplete="off"
                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 font-mono text-xs focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-gray-600">Tu contraseña de panel</span>
                  <input
                    type="password"
                    value={formRecovery.password}
                    onChange={(e) => setFormRecovery({ ...formRecovery, password: e.target.value })}
                    autoComplete="current-password"
                    required
                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                </label>
                {errorMaestra && (
                  <p className="text-xs font-medium text-red-600" role="alert">{errorMaestra}</p>
                )}
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={ocupado || trabajando}
                    className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    {trabajando ? 'Recuperando…' : 'Recuperar bóveda'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setViendoRecuperacion(false); setErrorMaestra(null); }}
                    className="text-xs text-gray-400 hover:text-gray-600"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-gray-900">
            {editandoNombre === null ? (
              <>
                {etiquetaBoveda(bootstrap?.boveda, bootstrap?.yo)}
                {soyDueno && bootstrap?.boveda && (
                  <button
                    type="button"
                    onClick={() => setEditandoNombre(bootstrap.boveda.nombre || '')}
                    className="ml-2 text-xs font-medium text-gray-400 underline hover:text-gray-600"
                  >
                    Renombrar
                  </button>
                )}
              </>
            ) : (
              <form
                className="flex items-center gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await renombrarBoveda(bootstrap.boveda.id, editandoNombre);
                    setEditandoNombre(null);
                    await recargar();
                  } catch (err) {
                    setMensaje({ tipo: 'error', texto: err?.message || 'No se pudo renombrar la bóveda.' });
                  }
                }}
              >
                <input
                  value={editandoNombre}
                  onChange={(e) => setEditandoNombre(e.target.value)}
                  maxLength={80}
                  autoFocus
                  className="rounded-lg border border-gray-200 px-2 py-1 text-sm font-normal"
                />
                <button type="submit" className="text-xs font-semibold text-brand">Guardar</button>
                <button type="button" onClick={() => setEditandoNombre(null)} className="text-xs text-gray-400">
                  Cancelar
                </button>
              </form>
            )}
          </h2>
          <p className="text-xs text-gray-500">
            {items.length} secreto(s) · descifrado local con AES-256-GCM + AAD
            {!puedeEscribir && ' · sólo lectura: ver y copiar (§40)'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {puedeEscribir && escribibles.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setAbriendoForm(true);
                setEditando(null);
                setForm({
                  ...ITEM_VACIO,
                  categoria: escribibles.includes(ITEM_VACIO.categoria) ? ITEM_VACIO.categoria : (escribibles[0] || ITEM_VACIO.categoria),
                });
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              <Plus className="h-3.5 w-3.5" /> Nuevo
            </button>
          )}
          <button
            type="button"
            onClick={() => { bloquear(); setDatos(null); }}
            className="rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50"
          >
            Bloquear
          </button>
        </div>
      </div>

      {mensaje && (
        <p className={`text-xs ${mensaje.tipo === 'error' ? 'text-red-600' : 'text-emerald-700'}`}>
          {mensaje.texto}
        </p>
      )}

      {bootstrap?.duenoSinClave && (
        <form onSubmit={alRepararClaveDueno} className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-amber-900">Reparar acceso del dueño</p>
          <p className="mt-1 text-xs text-amber-800">
            Esta bóveda no tiene envoltura para el dueño. Reenvuelve la DEK desde tu sesión y
            escribe dos veces la contraseña de panel del dueño.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <input type="password" placeholder="Tu contraseña" value={formReparacion.passwordActual}
              onChange={(e) => setFormReparacion((f) => ({ ...f, passwordActual: e.target.value }))}
              className="rounded-lg border border-amber-300 px-3 py-2 text-xs" />
            <input type="password" placeholder="Contraseña del dueño" value={formReparacion.passwordDueno}
              onChange={(e) => setFormReparacion((f) => ({ ...f, passwordDueno: e.target.value }))}
              className="rounded-lg border border-amber-300 px-3 py-2 text-xs" />
            <input type="password" placeholder="Confirmar contraseña" value={formReparacion.confirmacion}
              onChange={(e) => setFormReparacion((f) => ({ ...f, confirmacion: e.target.value }))}
              className="rounded-lg border border-amber-300 px-3 py-2 text-xs" />
          </div>
          {errorReparacion && <p className="mt-2 text-xs text-red-700">{errorReparacion}</p>}
          <button type="submit" disabled={trabajando}
            className="mt-3 rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
            {trabajando ? 'Reparando…' : 'Reparar acceso'}
          </button>
        </form>
      )}

      {itemsRotos.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="text-xs text-amber-800">
            {itemsRotos.length === 1
              ? '1 secreto no supera'
              : `${itemsRotos.length} secretos no superan`}{' '}
            la verificación de integridad, así que no se pueden descifrar (se crearon ligados a
            un id que ya no es el de su fila). El resto de la bóveda funciona con normalidad.
          </p>
          {esGestor && (
            <button
              type="button"
              onClick={alEliminarRotos}
              className="mt-2 text-xs font-semibold text-amber-700 underline hover:text-amber-900"
            >
              Eliminar los dañados
            </button>
          )}
        </div>
      )}

      {/* --- Fase 4: mantenimiento (§25, §27, §28) --- */}
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-gray-800">Mantenimiento de la bóveda</p>
            <p className="text-xs text-gray-500">
              {activaRecovery ? 'Recovery key activa' : 'Sin recovery key'} ·{' '}
              {MAX_EXPORTS_POR_HORA} exportaciones/hora máx. · Contraseña maestra retirada: la
              bóveda se desbloquea y se reenvuelve con tu contraseña de panel (§11)
              {!soyDueno && ' · La recovery key es sólo del dueño'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPanel(panel === 'recovery' ? null : 'recovery')}
              disabled={trabajando || !soyDueno}
              title={
                soyDueno
                  ? undefined
                  : 'Sólo el dueño de la bóveda puede crear o renovar la recovery key (§25).'
              }
              className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              {activaRecovery ? 'Renovar recovery key' : 'Crear recovery key'}
            </button>
            <button
              type="button"
              onClick={() => setPanel(panel === 'export' ? null : 'export')}
              disabled={trabajando}
              className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              Exportar cifrado
            </button>
            {esGestor && (
              <button
                type="button"
                onClick={() => setPanel(panel === 'import' ? null : 'import')}
                disabled={trabajando}
                className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                Importar export
              </button>
            )}
            {esGestor && (
              <button
                type="button"
                onClick={() => setPanel(panel === 'delete' ? null : 'delete')}
                disabled={trabajando}
                className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                Eliminar bóveda
              </button>
            )}
          </div>
        </div>

        {panel === 'recovery' && (
          <div className="mt-4 space-y-3 border-t border-gray-100 pt-4">
            {!recoveryTexto ? (
              <form onSubmit={(e) => { e.preventDefault(); void alGenerarRecovery(); }} className="space-y-3">
                <p className="text-xs text-gray-600">
                  Se genera <strong>en tu navegador</strong>, se guarda cifrada en tu bóveda y no se
                  envía al servidor (§25.1). Si la pierdes junto con tu contraseña de usuario,
                  nadie podrá abrir tus secretos — ni siquiera el administrador del sistema.
                </p>
                <label className="block">
                  <span className="text-xs font-medium text-gray-600">
                    Tu contraseña de usuario (step-up §13)
                  </span>
                  <input
                    type="password"
                    value={masterPanel}
                    onChange={(e) => setMasterPanel(e.target.value)}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                </label>
                {pasoRecovery.error && (
                  <p className="text-xs font-medium text-red-600" role="alert">
                    {pasoRecovery.error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={trabajando || pasoRecovery.verificando || masterPanel.length === 0}
                  className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                >
                  {trabajando || pasoRecovery.verificando
                    ? 'Envolviendo claves…'
                    : activaRecovery
                      ? 'Renovar (revoca la anterior)'
                      : 'Generar y activar'}
                </button>
              </form>
            ) : (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                <p className="text-xs font-semibold text-amber-900">
                  Guarda esta recovery key. Se muestra una sola vez.
                </p>
                <p className="mt-2 break-all rounded-lg bg-white p-3 font-mono text-sm text-gray-900">
                  {recoveryTexto}
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      descargar(
                        `greenline-recovery-${new Date().toISOString().slice(0, 10)}.txt`,
                        recoveryTexto,
                        'text/plain',
                      )
                    }
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    Descargar
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecoveryTexto(null)}
                    className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    Ya la he guardado
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {panel === 'export' && (
          <form onSubmit={alExportar} className="mt-4 space-y-3 border-t border-gray-100 pt-4">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-semibold">Advertencia (§28)</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                <li>
                  Se descargará un fichero JSON <strong>cifrado</strong> con los{' '}
                  {items.length} secretos que están descifrados ahora mismo.
                </li>
                <li>
                  La passphrase de apertura sólo aparece una vez. Si la pierdes, el fichero no se
                  puede abrir; nadie puede recuperarla por ti.
                </li>
                <li>Guárda la passphrase en un sitio distinto del fichero.</li>
              </ul>
            </div>
            <label className="block">
              <span className="text-xs font-medium text-gray-600">
                Tu contraseña de usuario (step-up §28)
              </span>
              <input
                type="password"
                value={masterPanel}
                onChange={(e) => setMasterPanel(e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                required
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
            {pasoExport.error && (
              <p className="text-xs font-medium text-red-600" role="alert">
                {pasoExport.error}
              </p>
            )}
            <p className="text-xs text-gray-500">
              Tope de {MAX_EXPORTS_POR_HORA} exportaciones por hora (R125) y{' '}
              {pasoExport.intentosRestantes ?? MAX_INTENTOS_STEPUP} intentos de verificación por
              minuto (§52).
            </p>
            <button
              type="submit"
              disabled={trabajando || pasoExport.verificando || masterPanel.length === 0}
              className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {trabajando || pasoExport.verificando ? 'Exportando…' : 'Exportar cifrado'}
            </button>
          </form>
        )}

        {panel === 'import' && (
          <form onSubmit={alImportar} className="mt-4 space-y-3 border-t border-gray-100 pt-4">
            <p className="text-xs text-gray-600">
              Abre un fichero <code className="font-mono">GL-VAULT-EXPORT</code> y vuelve a cifrar
              sus secretos con la clave de <strong>esta</strong> bóveda, incluso si procede de
              otra bóveda (R122). El contenido pasa
              por tu navegador: el servidor nunca ve la passphrase de apertura.
            </p>
            <label className="block">
              <span className="text-xs font-medium text-gray-600">Fichero de export</span>
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => void alElegirFichero(e)}
                className="mt-1 block w-full text-xs text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-gray-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-gray-700 hover:file:bg-gray-200"
              />
            </label>
            {ficheroImport && (
              <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
                {ficheroImport.nombre} · {ficheroImport.datos.item_count} secretos · versión{' '}
                {ficheroImport.datos.format_version} ·{' '}
                {ficheroImport.datos.created_at?.slice(0, 19).replace('T', ' ')}
              </p>
            )}
            <label className="block">
              <span className="text-xs font-medium text-gray-600">
                Passphrase de apertura del fichero
              </span>
              <input
                type="password"
                value={passImport}
                onChange={(e) => setPassImport(e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                required
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
            <p className="text-xs text-gray-500">
              Los secretos se <strong>añaden</strong>: nada existente se borra ni se sobrescribe.
              Techo de {MAX_IMPORT_POR_FICHERO} secretos por importación.
            </p>
            <button
              type="submit"
              disabled={trabajando || !ficheroImport || passImport.length === 0}
              className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              {trabajando ? 'Descifrando e importando…' : 'Importar en esta bóveda'}
            </button>
          </form>
        )}

        {panel === 'delete' && (
          <form
            onSubmit={(e) => { e.preventDefault(); void alEliminarBoveda(); }}
            className="mt-4 space-y-3 border-t border-red-100 pt-4"
          >
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
              <p className="font-semibold">Eliminar bóveda completa</p>
              <p className="mt-1">
                Se eliminarán la bóveda, sus envolturas, secretos y membresías. Esta acción no se
                puede deshacer. Exporta antes si necesitas conservar los datos.
              </p>
            </div>
            <label className="block">
              <span className="text-xs font-medium text-gray-600">
                Tu contraseña de usuario (step-up)
              </span>
              <input
                type="password"
                value={masterPanel}
                onChange={(e) => setMasterPanel(e.target.value)}
                autoComplete="current-password"
                required
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-red-400 focus:outline-none focus:ring-2 focus:ring-red-200"
              />
            </label>
            {pasoEliminar.error && (
              <p className="text-xs font-medium text-red-600" role="alert">
                {pasoEliminar.error}
              </p>
            )}
            <button
              type="submit"
              disabled={trabajando || pasoEliminar.verificando || masterPanel.length === 0}
              className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
            >
              {trabajando || pasoEliminar.verificando ? 'Eliminando…' : 'Eliminar definitivamente'}
            </button>
          </form>
        )}
      </section>

      {abriendoForm && (
        <form ref={formRef} onSubmit={alGuardar} className="scroll-mt-4 space-y-3 rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-gray-800">
              {editando ? 'Editar secreto' : 'Nuevo secreto'}
            </p>
            <button
              type="button"
              onClick={() => { setAbriendoForm(false); setEditando(null); }}
              className="text-xs text-gray-400 hover:text-gray-600"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
          </div>
          {[
            ['title', 'Título', 'Correo corporativo'],
            ['username', 'Usuario', 'ana@ejemplo.com'],
            ['password', 'Contraseña', ''],
            ['url', 'URL', 'https://example.com'],
          ].map(([campo, etiqueta, placeholder]) => (
            <label key={campo} className="block">
              <span className="text-xs font-medium text-gray-600">{etiqueta}</span>
              <input
                value={form[campo]}
                onChange={(e) => setForm({ ...form, [campo]: e.target.value })}
                placeholder={placeholder}
                autoComplete="off"
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
          ))}
          <label className="block">
            <span className="text-xs font-medium text-gray-600">Categoría</span>
            <select
              value={form.categoria}
              onChange={(e) => setForm({ ...form, categoria: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            >
              {categorias.length === 0 && <option value="general">Claves Generales</option>}
              {categorias.filter((c) => escribibles.includes(c.clave)).map((c) => (
                <option key={c.clave} value={c.clave}>
                  {c.nombre}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] text-gray-400">
              Cada secreto sólo lo ve el rol con permiso sobre su categoría (§40).
            </span>
          </label>

          {/*
            Visibilidad por rol. La categoría decide QUIÉN llega a ver el
            secreto; este bloque decide QUIÉN ve además la CONTRASEÑA.
            Sólo los gestores (ADMIN / DESARROLLADOR_WEB) pueden tocarlo, y
            sólo si el servidor tiene la columna `roles_visibles`.
          */}
          {puedeEscribir && rolesVisiblesSoportados && (
            <div className="rounded-lg border border-gray-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-gray-600">
                  Roles que pueden ver la contraseña
                </span>
                <label className="flex items-center gap-1.5 text-[11px] text-gray-500">
                  <input
                    type="checkbox"
                    checked={form.rolesVisibles === null}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        rolesVisibles: e.target.checked ? null : [],
                      })
                    }
                    className="h-3.5 w-3.5 rounded border-gray-300"
                  />
                  Sin restricción
                </label>
              </div>

              {form.rolesVisibles === null ? (
                <p className="mt-2 text-[11px] text-gray-400">
                  Cualquier rol con acceso a la categoría ve la contraseña.
                </p>
              ) : (
                <>
                  <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {catalogoRoles.map((r) => {
                      const nombre = r.nombre;
                      const marcado = (form.rolesVisibles ?? []).includes(nombre);
                      const esGestor = ROLES_GESTORES_BOVEDA.includes(nombre);
                      return (
                        <label
                          key={nombre}
                          className="flex items-center gap-1.5 text-[11px] text-gray-600"
                        >
                          <input
                            type="checkbox"
                            checked={marcado}
                            onChange={() =>
                              setForm({
                                ...form,
                                rolesVisibles: alternarRolVisible(form.rolesVisibles, nombre),
                              })
                            }
                            className="h-3.5 w-3.5 rounded border-gray-300"
                          />
                          <span>{r.etiqueta || nombre}</span>
                          {esGestor && (
                            <span className="text-[10px] text-gray-400">(gestor)</span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-[11px] text-gray-400">
                    ADMIN y DESARROLLADOR_WEB ven siempre la contraseña, aunque no
                    los marques. Si no marcas ninguno, sólo ellos la ven.
                  </p>
                </>
              )}
            </div>
          )}
          <label className="block">
            <span className="text-xs font-medium text-gray-600">Notas</span>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={2}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </label>
          <button
            type="submit"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark"
          >
            Guardar cifrado
          </button>
        </form>
      )}

      <div className="space-y-3">
        {items.length === 0 && rolSinCategorias === true && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            Tu rol no tiene categorías asignadas — pide a un admin que revise Accesos de la Bóveda.
          </p>
        )}
        {items.length === 0 && rolSinCategorias !== true && (
          <p className="rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm text-gray-400">
            Aún no hay secretos. Crea el primero con «Nuevo».
          </p>
        )}

        {items.map((registro) => {
          // La columna es la fuente de verdad de la restricción (el RLS la
          // aplica); el payload cifrado es sólo una copia de cortesía.
          const rolesVisibles = normalizarRolesVisibles(
            registro.rolesVisibles ?? registro.datos?.rolesVisibles,
          );
          return (
          <div key={registro.id} className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-gray-900">
                  {registro.datos.title || '(sin título)'}
                </p>
                <p className="truncate text-xs text-gray-500">{registro.datos.username}</p>
                {registro.datos.url && (
                  <p className="truncate text-xs text-gray-400">{registro.datos.url}</p>
                )}
                {rolesVisibles && (
                  <p className="mt-1 text-[11px] text-amber-700">
                    Contraseña restringida a: {etiquetaVisibilidad(rolesVisibles)}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-1">
                {puedeEscribirEn(registro.categoria ?? registro.datos?.categoria) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setForm({
                          ...ITEM_VACIO,
                          ...registro.datos,
                          rolesVisibles,
                        });
                        setEditando(registro.id);
                        setAbriendoForm(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50 hover:text-gray-800"
                      title="Editar"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => void alEliminar(registro)}
                      className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                      title="Eliminar"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="mt-3">
              <SecretField
                valor={registro.datos.password || ''}
                etiqueta="Contraseña"
                idItem={registro.id}
                proposito="reveal"
                stepUp={false}
                rolesPermitidos={rolesVisibles}
              />
            </div>

            {registro.datos.notes && (
              <p className="mt-3 whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-xs text-gray-600">
                {registro.datos.notes}
              </p>
            )}
          </div>
          );
        })}
      </div>
    </div>
  );
}
