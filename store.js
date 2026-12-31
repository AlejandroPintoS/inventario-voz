// Datos del inventario: se guardan en el propio teléfono (localStorage).

const CLAVE_DATOS = 'inv.datos.v1';
const CLAVE_AJUSTES = 'inv.ajustes.v1';

export function datosVacios() {
  return { productos: [], historial: [], deshacer: null };
}

export function cargarDatos() {
  try {
    const crudo = localStorage.getItem(CLAVE_DATOS);
    if (crudo) {
      const d = limpiarDatos(JSON.parse(crudo));
      d.deshacer = null;
      return d;
    }
  } catch { /* datos dañados o almacenamiento bloqueado */ }
  return datosVacios();
}

// Revisa y repara datos que vienen de fuera (respaldo o almacenamiento): descarta lo que no sirve,
// une productos repetidos y deja todo con el formato que espera la app. Lanza error si no hay productos.
export function limpiarDatos(d) {
  if (!d || !Array.isArray(d.productos)) throw new Error('formato');
  const texto = (v, def) => (typeof v === 'string' && v.trim() ? v.trim() : def);
  const productos = [];
  for (const crudo of d.productos) {
    if (!crudo || typeof crudo !== 'object') continue;
    const nombre = texto(crudo.nombre, '');
    if (!nombre) continue;
    const lotes = (Array.isArray(crudo.lotes) ? crudo.lotes : [])
      .filter((l) => l && Number.isFinite(Number(l.cantidad)) && Number(l.cantidad) > 0)
      .map((l) => ({
        id: texto(l.id, uid()),
        cantidad: redondear(Number(l.cantidad)),
        caducidad: fechaValida(l.caducidad) ? l.caducidad : '',
      }));
    const repetido = productos.find((p) => normalizar(p.nombre) === normalizar(nombre));
    if (repetido) {
      for (const l of lotes) sumarALote(repetido, l.cantidad, l.caducidad);
      continue;
    }
    const p = {
      id: texto(crudo.id, uid()),
      nombre,
      categoria: texto(crudo.categoria, 'Otros'),
      unidad: texto(crudo.unidad, 'pza'),
      minimo: Number.isFinite(Number(crudo.minimo)) && Number(crudo.minimo) > 0 ? Number(crudo.minimo) : 0,
      lotes: [],
    };
    for (const l of lotes) sumarALote(p, l.cantidad, l.caducidad);
    productos.push(p);
  }
  const historial = (Array.isArray(d.historial) ? d.historial : [])
    .filter((h) => h && typeof h.producto === 'string' && !Number.isNaN(Date.parse(h.fecha)) && Number.isFinite(Number(h.cantidad)))
    .map((h) => ({ ...h, cantidad: Number(h.cantidad), caducidad: fechaValida(h.caducidad) ? h.caducidad : '' }))
    .slice(0, MAX_HISTORIAL);
  return { productos, historial, deshacer: null };
}

export function guardarDatos(datos) {
  try {
    localStorage.setItem(CLAVE_DATOS, JSON.stringify(datos));
    return true;
  } catch {
    return false;
  }
}

export function cargarAjustes() {
  const base = { apiKey: '', idioma: 'es-MX', diasAviso: 7, leerEnVoz: true };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(CLAVE_AJUSTES)) };
  } catch {
    return base;
  }
}

export function guardarAjustes(ajustes) {
  try { localStorage.setItem(CLAVE_AJUSTES, JSON.stringify(ajustes)); } catch { /* ignorar */ }
}

// ---------- utilidades ----------

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const normalizar = (s) =>
  String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

export function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function diasHasta(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const objetivo = new Date(y, m - 1, d);
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  return Math.round((objetivo - hoy) / 86400000);
}

export const redondear = (n) => Math.round(n * 1000) / 1000;

// true solo si es una fecha YYYY-MM-DD que existe en el calendario (rechaza 2027-02-30)
export function fechaValida(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const f = new Date(y, m - 1, d);
  return f.getFullYear() === y && f.getMonth() === m - 1 && f.getDate() === d;
}

export const totalProducto = (p) => redondear(p.lotes.reduce((s, l) => s + l.cantidad, 0));

export function buscarProducto(datos, nombre) {
  const n = normalizar(nombre);
  return datos.productos.find((p) => normalizar(p.nombre) === n) ?? null;
}

// Lotes ordenados: primero los que caducan antes; los que no tienen fecha, al final.
export function lotesPorCaducidad(p) {
  return [...p.lotes].sort((a, b) => {
    if (!a.caducidad && !b.caducidad) return 0;
    if (!a.caducidad) return 1;
    if (!b.caducidad) return -1;
    return a.caducidad.localeCompare(b.caducidad);
  });
}

export function proximaCaducidad(p) {
  const l = lotesPorCaducidad(p).find((x) => x.caducidad && x.cantidad > 0);
  return l ? l.caducidad : null;
}

function limpiarLotes(p) {
  p.lotes = p.lotes.filter((l) => l.cantidad > 0.0001);
}

function sumarALote(p, cantidad, caducidad) {
  if (!(cantidad > 0)) return;
  const cad = caducidad || '';
  const lote = p.lotes.find((l) => (l.caducidad || '') === cad);
  if (lote) lote.cantidad = redondear(lote.cantidad + cantidad);
  else p.lotes.push({ id: uid(), cantidad: redondear(cantidad), caducidad: cad });
}

// Quita unidades empezando por el lote indicado (si hay) y luego por lo que caduca antes.
function restarDeLotes(p, cantidad, caducidad) {
  let pendiente = cantidad;
  const orden = lotesPorCaducidad(p);
  if (caducidad) {
    const i = orden.findIndex((l) => l.caducidad === caducidad);
    if (i > 0) orden.unshift(orden.splice(i, 1)[0]);
  }
  for (const lote of orden) {
    if (pendiente <= 0) break;
    const q = Math.min(lote.cantidad, pendiente);
    lote.cantidad = redondear(lote.cantidad - q);
    pendiente = redondear(pendiente - q);
  }
  limpiarLotes(p);
  return redondear(cantidad - pendiente); // lo que realmente se quitó
}

// ---------- acciones ----------
// accion: { tipo: 'agregar'|'quitar'|'ajustar'|'eliminar', producto, cantidad, unidad, caducidad, categoria }
// Devuelve un texto con advertencias, o '' si todo salió bien.

export function aplicarAccion(datos, accion, frase = '') {
  let p = buscarProducto(datos, accion.producto);
  let aviso = '';
  let cantidadReal = accion.cantidad;
  let delta = 0;
  let caducidad = fechaValida(accion.caducidad) ? accion.caducidad : '';

  if (!Number.isFinite(accion.cantidad) || accion.cantidad < 0) return `Cantidad inválida para ${accion.producto}.`;
  if ((accion.tipo === 'agregar' || accion.tipo === 'quitar') && accion.cantidad === 0) {
    return `No se registró ${accion.producto}: la cantidad es 0.`;
  }

  switch (accion.tipo) {
    case 'agregar': {
      if (!p) {
        p = {
          id: uid(),
          nombre: accion.producto.trim(),
          categoria: accion.categoria?.trim() || 'Otros',
          unidad: accion.unidad?.trim() || 'pza',
          minimo: 0,
          lotes: [],
        };
        datos.productos.push(p);
      }
      sumarALote(p, accion.cantidad, caducidad);
      delta = accion.cantidad;
      break;
    }
    case 'quitar': {
      if (!p) return `"${accion.producto}" no está en el inventario.`;
      const disponible = totalProducto(p);
      if (caducidad && !p.lotes.some((l) => l.caducidad === caducidad)) {
        aviso = `No había ${p.nombre} con esa fecha; se quitó de lo que vence antes.`;
        caducidad = '';
      }
      cantidadReal = restarDeLotes(p, accion.cantidad, caducidad);
      if (cantidadReal < accion.cantidad) {
        aviso = `Solo había ${disponible} de ${p.nombre}; quedó en 0.`;
      }
      delta = -cantidadReal;
      break;
    }
    case 'ajustar': {
      if (!p) {
        if (accion.cantidad === 0) return `${accion.producto} no está en el inventario.`;
        return aplicarAccion(datos, { ...accion, tipo: 'agregar', motivo: 'otro' }, frase);
      }
      // Con fecha, el conteo se refiere solo a ese lote ("quedan 5 que caducan en marzo").
      if (caducidad) {
        const lote = p.lotes.find((l) => l.caducidad === caducidad);
        const actual = lote ? lote.cantidad : 0;
        const diferencia = redondear(accion.cantidad - actual);
        if (lote) lote.cantidad = redondear(accion.cantidad);
        else sumarALote(p, accion.cantidad, caducidad);
        limpiarLotes(p);
        delta = diferencia;
      } else {
        const actual = totalProducto(p);
        const diferencia = redondear(accion.cantidad - actual);
        if (diferencia > 0) sumarALote(p, diferencia, '');
        else if (diferencia < 0) restarDeLotes(p, -diferencia, '');
        delta = diferencia;
      }
      break;
    }
    case 'eliminar': {
      if (!p) return `"${accion.producto}" no está en el inventario.`;
      delta = -totalProducto(p);
      datos.productos = datos.productos.filter((x) => x !== p);
      break;
    }
    default:
      return 'Acción desconocida.';
  }

  registrarMovimiento(datos, {
    tipo: accion.tipo,
    producto: p.nombre,
    cantidad: cantidadReal,
    delta,
    motivo: motivoValido(accion.tipo, accion.motivo),
    unidad: p.unidad,
    caducidad,
    frase,
  });
  return aviso;
}

const MAX_HISTORIAL = 5000;

export function motivoValido(tipo, motivo) {
  if (tipo === 'agregar') return motivo === 'otro' ? 'otro' : 'compra';
  if (tipo === 'quitar') return ['venta', 'merma', 'otro'].includes(motivo) ? motivo : 'venta';
  return 'ajuste';
}

export function registrarMovimiento(datos, mov) {
  datos.historial.unshift({ id: uid(), fecha: new Date().toISOString(), ...mov });
  if (datos.historial.length > MAX_HISTORIAL) datos.historial.length = MAX_HISTORIAL;
}

// Cambio real en existencias de un movimiento (los registros antiguos no guardaban delta).
export function deltaDe(h) {
  if (Number.isFinite(h.delta)) return h.delta;
  if (h.tipo === 'agregar') return h.cantidad;
  if (h.tipo === 'quitar') return -h.cantidad;
  return 0;
}

// Aplica varias acciones como un solo cambio que se puede deshacer.
export function aplicarAcciones(datos, acciones, frase = '') {
  const copia = JSON.stringify({ productos: datos.productos, historial: datos.historial });
  const avisos = acciones.map((a) => aplicarAccion(datos, a, frase)).filter(Boolean);
  datos.deshacer = copia;
  return avisos;
}

export function deshacer(datos) {
  if (!datos.deshacer) return false;
  const previo = JSON.parse(datos.deshacer);
  datos.productos = previo.productos;
  datos.historial = previo.historial;
  datos.deshacer = null;
  return true;
}

// ---------- perfil del negocio ----------
// Respuestas al cuestionario inicial. Se envían a la IA como contexto.

const CLAVE_PERFIL = 'inv.perfil.v1';

export function perfilVacio() {
  return { nombre: '', tipo: '', productos: '', empaques: '', notas: '', completado: false, omitido: false };
}

export function limpiarPerfil(p) {
  const base = perfilVacio();
  if (!p || typeof p !== 'object') return base;
  const texto = (v) => (typeof v === 'string' ? v.trim().slice(0, 2000) : '');
  return {
    nombre: texto(p.nombre).slice(0, 120),
    tipo: texto(p.tipo).slice(0, 120),
    productos: texto(p.productos),
    empaques: texto(p.empaques),
    notas: texto(p.notas),
    completado: p.completado === true,
    omitido: p.omitido === true,
  };
}

export function cargarPerfil() {
  try { return limpiarPerfil(JSON.parse(localStorage.getItem(CLAVE_PERFIL))); } catch { return perfilVacio(); }
}

export function guardarPerfil(perfil) {
  try { localStorage.setItem(CLAVE_PERFIL, JSON.stringify(limpiarPerfil(perfil))); return true; } catch { return false; }
}

// Texto para la IA (vacío si no hay nada que contar)
export function perfilParaIA(p) {
  const lineas = [
    p.nombre && `Nombre: ${p.nombre}`,
    p.tipo && `Tipo de negocio: ${p.tipo}`,
    p.productos && `Productos y marcas que vende: ${p.productos}`,
    p.empaques && `Cómo le llega y cómo vende la mercancía: ${p.empaques}`,
    p.notas && `Otros datos: ${p.notas}`,
  ].filter(Boolean);
  return lineas.join('\n');
}
