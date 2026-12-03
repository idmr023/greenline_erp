import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAbility } from '@casl/react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { conectarPanelDatos } from '../../lib/supabaseLink';
import { authAPI } from '../../lib/api';
import { PANEL_ROLES, rolesDe } from '../../lib/roles';
import { navVisibleDe, resolverVista } from '../../lib/nav';
import { loginDesdeLocation } from '../../lib/nextRoute';
import AdminDashboard from './AdminDashboard';
import AdminDashboardHub from './AdminDashboardHub';
import DashboardEmbedded from '../../pages/DashboardEmbedded';
import AdminProductos from './AdminProductos';
import AdminProductoForm from './AdminProductoForm';
import AdminColores from './AdminColores';
import AdminTestimonios from './AdminTestimonios';
import AdminPedidos from './AdminPedidos';
import AdminBlog from './AdminBlog';
import AdminMetrics from './AdminMetrics';
import AdminDecisiones from './AdminDecisiones';
import AdminOperaciones from './AdminOperaciones';
import AdminLeads from './AdminLeads';
import AdminCampanas from './AdminCampanas';
import AdminReputacion from './AdminReputacion';
import AdminAutomatizaciones from './AdminAutomatizaciones';
import AdminDistribuidores from './AdminDistribuidores';
import AdminPuntosCarga from './AdminPuntosCarga';
import AdminGuia from './AdminGuia';
import AdminContactos from './AdminContactos';
import AdminReclamaciones from './AdminReclamaciones';
import AdminCitas from './AdminCitas';
import AdminAgendaCitas from './AdminAgendaCitas';
import AdminPrestamosVehiculo from './AdminPrestamosVehiculo';
import AdminEvaluaciones from './AdminEvaluaciones';
import AdminGarantias from './AdminGarantias';
import AdminEnsamblado from './AdminEnsamblado';
import AdminEmails from './AdminEmails';
import AdminBoveda from './AdminBoveda';
import AdminUsuarios from './AdminUsuarios';
import AdminRoles from './AdminRoles';
import AdminAjustes from './AdminAjustes';
import { LayoutDashboard, Package, Palette, MessageSquareQuote, ShoppingCart, LogOut, ShieldCheck, Lock, Mail, Loader2, Activity, FileText, MapPin, Users, Wrench, SlidersHorizontal, Settings, Car, Award, Calendar, Menu, X, ChevronLeft, ChevronRight, TrendingUp, Clipboard, Target, Radio, Star, Zap, BatteryCharging } from '../../lib/icons';

const VIEWS = {
  DASHBOARD: 'dashboard',
  DECISIONES: 'toma-de-decisiones',
  OPERACIONES: 'operaciones',
  LEADS: 'leads',
  CAMPANAS: 'campanas',
  REPUTACION: 'reputacion',
  AUTOMATIZACIONES: 'automatizaciones',
  SERVICIO_TECNICO: 'servicio_tecnico',
  SERVICIO_TECNICO_HUB: 'servicio_tecnico_hub',
  PRODUCTOS: 'productos',
  PRODUCTO_FORM: 'producto_form',
  COLORES: 'colores',
  TESTIMONIOS: 'testimonios',
  PEDIDOS: 'pedidos',
  METRICAS: 'metricas',
  BLOG: 'blog',
  DISTRIBUIDORES: 'distribuidores',
  PUNTOS_CARGA: 'puntos-carga',
  GUIA: 'guia',
  CONTACTOS: 'contactos',
  RECLAMACIONES: 'reclamaciones',
  CITAS: 'citas',
  AGENDA_CITAS: 'agenda_citas',
  PRESTAMOS_VEHICULO: 'prestamos_vehiculo',
  EVALUACIONES: 'evaluaciones',
  GARANTIAS: 'garantias',
  ENSAMBLADO: 'ensamblado',
  EMAILS: 'emails',
  BOVEDA: 'boveda',
  USUARIOS: 'usuarios',
  ROLES: 'roles',
  AJUSTES: 'ajustes',
};

/**
 * Secciones del panel. `perm` es el asunto CASL de la sección: la ability
 * llega de `GET /auth/permissions` (matriz única del backend) y aquí sólo se
 * pregunta `can('read', item.perm)`. Ni listas de roles ni casos por rol.
 */
const NAV_ITEMS = [
  { key: VIEWS.DASHBOARD, label: 'Dashboard', icon: LayoutDashboard, perm: 'menu:dashboard' },
  // Toma de Decisiones (Sprint 5): agregados de pedidos, zonas y postventa.
  // Solo ADMIN y DESARROLLADOR_WEB (menu:decisiones:read); el backend
  // repite la verificación con decisiones:read.
  { key: VIEWS.DECISIONES, label: 'Toma de Decisiones', icon: TrendingUp, perm: 'menu:decisiones' },
  // Operación diaria (/api/operaciones): alertas de stock, plazos de
  // reclamos, ranking de tiendas y checklist. Las pestañas se filtran por
  // permiso dentro de AdminOperaciones; los roles de tienda solo ven el
  // checklist de su sede.
  { key: VIEWS.OPERACIONES, label: 'Operaciones', icon: Clipboard, perm: 'menu:operaciones' },
  // Bandeja de leads: muestra datos de contacto (menu:leads, ADMIN y
  // DESARROLLADOR_WEB); el backend exige leads:read / leads:write.
  { key: VIEWS.LEADS, label: 'Leads', icon: Target, perm: 'menu:leads' },
  // Campañas: tablero en vivo (decisiones:read) y generador de piezas.
  { key: VIEWS.CAMPANAS, label: 'Campañas', icon: Radio, perm: 'menu:campanas' },
  // Sprint 6: reputación en redes (reputacion:read) e historial de webhooks
  // y alertas (automatizaciones:read). Solo ADMIN y DESARROLLADOR_WEB.
  { key: VIEWS.REPUTACION, label: 'Reputación', icon: Star, perm: 'menu:reputacion' },
  { key: VIEWS.AUTOMATIZACIONES, label: 'Automatizaciones', icon: Zap, perm: 'menu:automatizaciones' },
  // Servicio Técnico: dashboard Flask embebido con slug fijo. Sin `href` a
  // propósito: se navega con `navigateTo` para no salir del layout con sidebar
  // (un `href` + window.location.href recargaría a una ruta sin sidebar).
  { key: VIEWS.SERVICIO_TECNICO, label: 'Servicio Técnico', icon: Wrench, perm: 'menu:servicio_tecnico', onClickToHub: true },
  { key: VIEWS.PRODUCTOS, label: 'Productos', icon: Package, perm: 'menu:productos' },
  { key: VIEWS.COLORES, label: 'Colores', icon: Palette, perm: 'menu:colores' },
  { key: VIEWS.BLOG, label: 'Blog', icon: FileText, perm: 'menu:blog' },
  { key: VIEWS.DISTRIBUIDORES, label: 'Distribuidores', icon: MapPin, perm: 'menu:distribuidores' },
  { key: VIEWS.TESTIMONIOS, label: 'Testimonios', icon: MessageSquareQuote, perm: 'menu:testimonios' },
  // Sprint 7 F4: puntos de carga de la Guía del dueño (/guia/carga del sitio).
  { key: VIEWS.GUIA, label: 'Guía del dueño', icon: FileText, perm: 'menu:guia' },
  { key: VIEWS.PUNTOS_CARGA, label: 'Puntos de carga', icon: BatteryCharging, perm: 'menu:puntos-carga' },
  { key: VIEWS.PEDIDOS, label: 'Pedidos', icon: ShoppingCart, perm: 'menu:pedidos' },
  { key: VIEWS.CONTACTOS, label: 'Contactos', icon: Mail, perm: 'menu:contactos' },
  { key: VIEWS.RECLAMACIONES, label: 'Reclamaciones', icon: FileText, perm: 'menu:reclamaciones' },
  // Citas de servicio técnico (§10): la agenda por tienda; las tiendas
  // se enteran por correo, aquí sólo administra el equipo central.
  { key: VIEWS.CITAS, label: 'Citas', icon: Wrench, perm: 'menu:citas' },
  // Agenda semanal por vacantes (sin horas): la gestiona cada tienda de su
  // propia agenda; el jefe/admin filtra por tienda. Menú distinto al de la
  // tabla central (`menu:citas`), concedido aparte (menu:agenda-citas).
  { key: VIEWS.AGENDA_CITAS, label: 'Agenda de citas', icon: Calendar, perm: 'menu:agenda-citas' },
  { key: VIEWS.PRESTAMOS_VEHICULO, label: 'Préstamos Vehículos', icon: Car, perm: 'menu:prestamos-vehiculo' },
  // Taller operativo (sustituye las hojas de evaluación/garantías/ensamblado):
  //   · Evaluación de incentivos de armadores (historial + puntaje general)
  //   · Registro de garantías (editable celda a celda, con copiar)
  //   · Reporte de ensamblado (registro → dashboard)
  { key: VIEWS.EVALUACIONES, label: 'Evaluación Incentivos', icon: Award, perm: 'menu:evaluacion-armadores' },
  { key: VIEWS.GARANTIAS, label: 'Garantías', icon: ShieldCheck, perm: 'menu:garantias' },
  { key: VIEWS.ENSAMBLADO, label: 'Reporte Ensamblado', icon: Package, perm: 'menu:ensamblado' },
  { key: VIEWS.EMAILS, label: 'Email Logs', icon: Activity, perm: 'menu:emails' },
  { key: VIEWS.METRICAS, label: 'Métricas', icon: Activity, perm: 'menu:metricas' },
  // Bóveda Segura V5: la ABRE todo el staff (§40 — ver y copiar es de todos);
  // escribir dentro la decide AdminBoveda con `boveda:write`, que es lo que
  // el RLS acepta en greenline_vault_items.
  { key: VIEWS.BOVEDA, label: 'Bóveda', icon: Lock, perm: 'menu:boveda' },
  // Usuarios (backend /api/users, RBAC usuarios:*): ver y gestionar cuentas,
  // rol (permisos), alta/baja y el correo con el que cada quien fija su clave.
  { key: VIEWS.USUARIOS, label: 'Usuarios', icon: Users, perm: 'menu:usuarios' },
  // Roles del panel (RBAC): catálogo editable desde la UI. Sólo lo ve quien
  // tiene menu:roles:read; escribir lo decide además usuarios:manage-roles.
  { key: VIEWS.ROLES, label: 'Roles', icon: SlidersHorizontal, perm: 'menu:roles' },
  // Ajustes del SITIO PÚBLICO (site_config): lo que el visitante ve sin
  // redeploy — tema Halloween, banners. Escribir exige config:update.
  { key: VIEWS.AJUSTES, label: 'Gestor de temas', icon: Settings, perm: 'menu:ajustes' },
];

/**
 * Subvistas que sólo existen dentro de una sección de la nav: no aparecen
 * en la lista lateral, pero se abren desde ella (editar un producto).
 * `resolverVista` sólo las deja pasar si la sección contenedora es visible.
 */
const SUBVISTAS = {
  [VIEWS.PRODUCTO_FORM]: VIEWS.PRODUCTOS,
};

export default function AdminPanel() {
  const { logout, accessToken, user } = useAuth();
  const ability = useAbility();
  const roles = rolesDe(user);
  const navigate = useNavigate();
  // `can` es la ability de CASL de ESTA sesión; el bypass de Servicio
  // Técnico (ADMIN/DESARROLLADOR_WEB) lo resuelve `seccionVisible` de
  // lib/nav.js. Ni listas de roles ni casos por rol dentro de este archivo.
  const can = (perm) => ability.can('read', perm);

  const getInitialView = () => {
    const path = window.location.pathname;
    const search = window.location.search;
    let candidata = VIEWS.DASHBOARD;
    if (path.includes('/admin/dashboard-embed') && search.includes('servicio-tecnico')) candidata = VIEWS.SERVICIO_TECNICO;
    else if (path.includes('/admin/toma-de-decisiones')) candidata = VIEWS.DECISIONES;
    else if (path.includes('/admin/operaciones')) candidata = VIEWS.OPERACIONES;
    else if (path.includes('/admin/leads')) candidata = VIEWS.LEADS;
    else if (path.includes('/admin/campanas')) candidata = VIEWS.CAMPANAS;
    else if (path.includes('/admin/reputacion')) candidata = VIEWS.REPUTACION;
    else if (path.includes('/admin/automatizaciones')) candidata = VIEWS.AUTOMATIZACIONES;
    else if (path.includes('/admin/distribuidores')) candidata = VIEWS.DISTRIBUIDORES;
    else if (path.includes('/admin/blog')) candidata = VIEWS.BLOG;
    else if (path.includes('/admin/productos')) candidata = VIEWS.PRODUCTOS;
    else if (path.includes('/admin/colores')) candidata = VIEWS.COLORES;
    else if (path.includes('/admin/testimonios')) candidata = VIEWS.TESTIMONIOS;
    else if (path.includes('/admin/puntos-carga')) candidata = VIEWS.PUNTOS_CARGA;
    else if (path.includes('/admin/guia')) candidata = VIEWS.GUIA;
    else if (path.includes('/admin/pedidos')) candidata = VIEWS.PEDIDOS;
    else if (path.includes('/admin/contactos')) candidata = VIEWS.CONTACTOS;
    else if (path.includes('/admin/reclamaciones')) candidata = VIEWS.RECLAMACIONES;
    else if (path.includes('/admin/citas')) candidata = VIEWS.CITAS;
    else if (path.includes('/admin/agenda_citas')) candidata = VIEWS.AGENDA_CITAS;
    else if (path.includes('/admin/prestamos-vehiculo')) candidata = VIEWS.PRESTAMOS_VEHICULO;
    else if (path.includes('/admin/evaluaciones')) candidata = VIEWS.EVALUACIONES;
    else if (path.includes('/admin/garantias')) candidata = VIEWS.GARANTIAS;
    else if (path.includes('/admin/ensamblado')) candidata = VIEWS.ENSAMBLADO;
    else if (path.includes('/admin/emails')) candidata = VIEWS.EMAILS;
    else if (path.includes('/admin/metricas')) candidata = VIEWS.METRICAS;
    else if (path.includes('/admin/usuarios')) candidata = VIEWS.USUARIOS;
    else if (path.includes('/admin/roles')) candidata = VIEWS.ROLES;
    else if (path.includes('/admin/ajustes')) candidata = VIEWS.AJUSTES;
    else if (path.includes('/admin/dashboard')) candidata = VIEWS.DASHBOARD;

    // Una URL directa no debe abrir una sección que la sesión no ve (§40).
    // La primera visible además resuelve la landing de quien sólo ve blog
    // o distribuidores, sin casos especiales por rol.
    return resolverVista(NAV_ITEMS, can, roles, candidata, SUBVISTAS, VIEWS.DASHBOARD);
  };

  const [view, setView] = useState(getInitialView);
  const [editingId, setEditingId] = useState(null);
  const [supabaseReady, setSupabaseReady] = useState(false);
  const [supabaseError, setSupabaseError] = useState('');
  const [hasSupabaseSession, setHasSupabaseSession] = useState(false);
  const [grants, setGrants] = useState([]);
  const [grantsLoading, setGrantsLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const canGrant = ability.can('acceso', 'panel');

  const visibleNav = navVisibleDe(NAV_ITEMS, can, roles);
  const activeNav = NAV_ITEMS.find((item) => item.key === view)
    || NAV_ITEMS.find((item) => view === VIEWS.PRODUCTO_FORM && item.key === VIEWS.PRODUCTOS);

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [sidebarOpen]);

  // Rótulo del sidebar según el perfil de permisos de la sesión.
  const subtitulo = canGrant
    ? 'Admin Panel'
    : ability.can('read', 'menu:blog')
      ? 'Editar Blog'
      : ability.can('read', 'menu:distribuidores')
        ? 'Distribuidores'
        : 'Admin Panel';

  const refreshGrants = useCallback(async () => {
    setGrantsLoading(true);
    try {
      const res = await authAPI.panelGrants(accessToken);
      setGrants(res.roles.map((r) => r.rol));
    } catch {
      // El administrador no puede leer los accesos: ignorar
    } finally {
      setGrantsLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    let cancelado = false;
    // Sesión de DATOS del panel (Supabase, rol `authenticated`): sin ella el
    // RLS no deja leer nada. Si falta, se pide al backend en vez de dejar al
    // usuario en el callejón sin salida ("No se pudo conectar el panel").
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session) {
        if (!cancelado) {
          setHasSupabaseSession(true);
          setSupabaseReady(true);
        }
        return;
      }
      try {
        await conectarPanelDatos(accessToken);
        if (!cancelado) {
          setHasSupabaseSession(true);
          setSupabaseReady(true);
        }
      } catch {
        if (!cancelado) {
          setSupabaseError('No se pudo crear la sesión de datos. Verifica que el backend tenga configurada la conexión de Supabase.');
          setHasSupabaseSession(false);
          setSupabaseReady(true);
        }
      }
    })();
    return () => { cancelado = true; };
  }, [accessToken]);

  useEffect(() => {
    if (canGrant) refreshGrants();
  }, [canGrant, refreshGrants]);

  const toggleGrant = async (rol, activo) => {
    try {
      await authAPI.setPanelGrant({ rol, activo }, accessToken);
      await refreshGrants();
    } catch {
      // Error de red o sin permisos: ignorar
    }
  };

  const navigateTo = (target, id = null) => {
    // Una sección que la sesión no ve no se abre ni se refleja en la URL:
    // `resolverVista` la cambia por la primera visible (o por la reserva).
    // Así el hub, los botones y los enlaces internos dejan de ser un
    // atajo a vistas sin permiso.
    const vista = resolverVista(NAV_ITEMS, can, roles, target, SUBVISTAS, VIEWS.DASHBOARD);
    if (!vista) return;
    setEditingId(vista === target ? id : null);
    setView(vista);
    setSidebarOpen(false);
    let newPath = '/admin/dashboard-embed';
    if (vista === VIEWS.SERVICIO_TECNICO) {
      newPath = '/admin/dashboard-embed?slug=servicio-tecnico';
    } else if (vista === VIEWS.DASHBOARD) {
      newPath = '/admin/dashboard-embed';
    } else {
      newPath = `/admin/${vista}`;
    }
    // `navigate` del router (y no `window.history.pushState` a pelo): el
    // router se entera del cambio de URL y su `location` deja de ir
    // atrasado. Sin esto, al caducar la sesión el guard de las rutas
    // protegidas devolvía al usuario a la vista anterior y no a la que
    // tenía delante en pantalla.
    navigate(newPath);
  };

  if (!supabaseReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="w-6 h-6 text-brand animate-spin" />
      </div>
    );
  }

  if (!hasSupabaseSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="w-full max-w-sm bg-white rounded-xl shadow-sm border border-gray-100 p-8 text-center">
          <div className="text-2xl mb-3">!</div>
          <h1 className="text-lg font-bold text-gray-900">No se pudo conectar el panel</h1>
          <p className="text-sm text-gray-500 mt-2">
            Cierra sesión y vuelve a ingresar. La conexión con el panel de datos
            se realiza automáticamente durante el inicio de sesión.
          </p>
          {supabaseError && <p className="text-xs text-red-600 mt-3">{supabaseError}</p>}
          <button
            type="button"
            onClick={() => window.location.assign(loginDesdeLocation(window.location))}
            className="mt-5 w-full py-2.5 bg-brand text-white font-semibold rounded-lg hover:bg-brand-dark transition-colors"
          >
            Volver a iniciar sesión
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-gray-50 md:flex">
      {sidebarOpen && (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-gray-950/40 md:hidden"
          aria-label="Cerrar menú"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      {/* Sidebar */}
      <aside
        id="erp-sidebar"
        aria-label="Navegación principal"
        className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-72 max-w-[85vw] flex-col border-r border-gray-200 bg-white transition-transform duration-200 md:sticky md:top-0 md:h-screen md:max-w-none md:translate-x-0 md:shrink-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } ${sidebarCollapsed ? 'md:w-16' : 'md:w-56'}`}
      >
        <div className={`flex items-center justify-between gap-2 border-b border-gray-100 p-4 ${sidebarCollapsed ? 'md:justify-center md:px-2' : ''}`}>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-brand rounded-lg flex items-center justify-center">
              <span className="text-white text-xs font-bold">GL</span>
            </div>
            <div className={sidebarCollapsed ? 'md:hidden' : ''}>
              <p className="text-sm font-bold text-gray-900">GreenLine</p>
              <p className="text-[10px] text-gray-400">{subtitulo}</p>
            </div>
          </div>
          <button
            type="button"
            className="inline-flex items-center justify-center rounded-lg p-2 text-gray-500 hover:bg-gray-100 md:hidden"
            aria-label="Cerrar menú"
            onClick={() => setSidebarOpen(false)}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = view === item.key || (item.key === VIEWS.PRODUCTOS && view === VIEWS.PRODUCTO_FORM);
            return (
          <button
            key={item.key}
            onClick={() => navigateTo(item.key)}
            title={sidebarCollapsed ? item.label : undefined}
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${sidebarCollapsed ? 'md:justify-center md:px-2' : ''} ${
              active
                ? 'bg-brand/10 text-brand font-semibold'
                : 'text-gray-600 hover:bg-gray-50'
            }`}
          >
                <Icon className="w-4 h-4 shrink-0" />
                <span className={sidebarCollapsed ? 'md:hidden' : ''}>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {canGrant && (
          <div className={`mx-3 mb-3 rounded-lg border border-gray-100 bg-gray-50 p-3 ${sidebarCollapsed ? 'md:hidden' : ''}`}>
            <div className="flex items-center gap-2 mb-1">
              <ShieldCheck className="w-4 h-4 text-brand" />
              <p className="text-xs font-bold text-gray-700">Acceso al panel</p>
            </div>
            <p className="text-[10px] text-gray-400 mb-2">Roles con permiso de escritura</p>
            <div className="space-y-1">
              {PANEL_ROLES.map((rol) => {
                const active = grants.includes(rol);
                const locked = rol === 'ADMIN';
                return (
                  <div key={rol} className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-gray-600">{rol}</span>
                    <button
                      type="button"
                      disabled={grantsLoading || locked}
                      onClick={() => toggleGrant(rol, !active)}
                      className={`relative w-9 h-5 rounded-full transition-colors ${
                        active ? 'bg-brand' : 'bg-gray-300'
                      } ${locked ? 'opacity-60 cursor-not-allowed' : 'hover:opacity-80'}`}
                      title={locked ? 'El administrador siempre tiene acceso' : (active ? 'Revocar acceso' : 'Conceder acceso')}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                          active ? 'translate-x-4' : ''
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="border-t border-gray-100 p-3">
          <button
            type="button"
            onClick={logout}
            aria-label="Cerrar sesión"
            title={sidebarCollapsed ? 'Cerrar sesión' : undefined}
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600 ${sidebarCollapsed ? 'md:justify-center md:px-2' : ''}`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span className={sidebarCollapsed ? 'md:hidden' : ''}>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main className="erp-main min-w-0 flex-1 overflow-auto">
        <header className="sticky top-0 z-20 flex min-h-14 items-center gap-3 border-b border-gray-200 bg-white/95 px-4 py-2 backdrop-blur sm:px-6">
          <button
            type="button"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 md:hidden"
            aria-label="Abrir menú"
            aria-controls="erp-sidebar"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </button>
          <button
            type="button"
            className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 md:inline-flex"
            aria-label={sidebarCollapsed ? 'Expandir menú' : 'Contraer menú'}
            aria-controls="erp-sidebar"
            aria-expanded={!sidebarCollapsed}
            title={sidebarCollapsed ? 'Expandir menú' : 'Contraer menú'}
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
          >
            {sidebarCollapsed
              ? <ChevronRight className="h-5 w-5" />
              : <ChevronLeft className="h-5 w-5" />}
          </button>
          <h1 className="min-w-0 truncate text-sm font-semibold text-gray-800">
            {activeNav?.label || 'GreenLine ERP'}
          </h1>
        </header>
        {view === VIEWS.DASHBOARD && (
          <AdminDashboardHub onNavigate={navigateTo} />
        )}
        {view === VIEWS.DECISIONES && <AdminDecisiones />}
        {view === VIEWS.OPERACIONES && <AdminOperaciones />}
        {view === VIEWS.LEADS && <AdminLeads />}
        {view === VIEWS.REPUTACION && <AdminReputacion />}
        {view === VIEWS.AUTOMATIZACIONES && <AdminAutomatizaciones />}
        {view === VIEWS.CAMPANAS && <AdminCampanas />}
        {view === VIEWS.SERVICIO_TECNICO && (
          <DashboardEmbedded key="servicio-tecnico" slugInicial="servicio-tecnico" />
        )}
        {view === VIEWS.PRODUCTOS && (
          <AdminProductos
            onEdit={(id) => navigateTo(VIEWS.PRODUCTO_FORM, id)}
            onNew={() => navigateTo(VIEWS.PRODUCTO_FORM)}
          />
        )}
        {view === VIEWS.PRODUCTO_FORM && (
          <AdminProductoForm
            productoId={editingId}
            onBack={() => navigateTo(VIEWS.PRODUCTOS)}
            onSaved={() => navigateTo(VIEWS.PRODUCTOS)}
          />
        )}
        {view === VIEWS.COLORES && <AdminColores />}
        {view === VIEWS.BLOG && <AdminBlog />}
        {view === VIEWS.DISTRIBUIDORES && <AdminDistribuidores />}
        {view === VIEWS.TESTIMONIOS && <AdminTestimonios />}
        {view === VIEWS.PUNTOS_CARGA && <AdminPuntosCarga />}
        {view === VIEWS.GUIA && <AdminGuia />}
        {view === VIEWS.PEDIDOS && <AdminPedidos />}
        {view === VIEWS.CONTACTOS && <AdminContactos />}
        {view === VIEWS.RECLAMACIONES && <AdminReclamaciones />}
        {view === VIEWS.CITAS && <AdminCitas />}
        {view === VIEWS.AGENDA_CITAS && <AdminAgendaCitas />}
        {view === VIEWS.PRESTAMOS_VEHICULO && <AdminPrestamosVehiculo />}
        {view === VIEWS.EVALUACIONES && <AdminEvaluaciones />}
        {view === VIEWS.GARANTIAS && <AdminGarantias />}
        {view === VIEWS.ENSAMBLADO && <AdminEnsamblado />}
        {view === VIEWS.EMAILS && <AdminEmails />}
        {view === VIEWS.METRICAS && <AdminMetrics />}
        {view === VIEWS.BOVEDA && <AdminBoveda />}
        {view === VIEWS.USUARIOS && <AdminUsuarios />}
        {view === VIEWS.ROLES && <AdminRoles />}
        {view === VIEWS.AJUSTES && <AdminAjustes />}
      </main>
    </div>
  );
}