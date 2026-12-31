import {
  cargarDatos, guardarDatos, cargarAjustes, guardarAjustes, datosVacios,
  totalProducto, lotesPorCaducidad, proximaCaducidad, diasHasta, normalizar,
  aplicarAcciones, deshacer, redondear, registrarMovimiento, uid, limpiarDatos,
  cargarPerfil, guardarPerfil, limpiarPerfil,
} from './store.js';
import { vistaTendencias, dibujarGrafica } from './tendencias.js';

let datos = cargarDatos();
let ajustes = cargarAjustes();
let perfil = cargarPerfil();
let vista = 'inventario';
let filtro = '';
const estadoTend = { periodo: 30, producto: '' };
let graficaPendiente = null;

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => (Number.isInteger(n) ? String(n) : String(redondear(n)));

function fecha(iso) {
  if (!iso) return 'sin fecha';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
}

function textoDias(dias) {
  if (dias < 0) return dias === -1 ? 'venció ayer' : `venció hace ${-dias} días`;
  if (dias === 0) return 'vence hoy';
  if (dias === 1) return 'vence mañana';
  return `vence en ${dias} días`;
}

function guardar() {
  if (!guardarDatos(datos)) toast('No se pudo guardar en este dispositivo.');
}

// Si la app está abierta en otra pestaña (o como app instalada y en el navegador a la vez),
// se toma lo que esa otra guardó antes de escribir, para no borrar sus cambios.
function sincronizar() {
  const deshacerLocal = datos.deshacer;
  datos = cargarDatos();
  datos.deshacer = deshacerLocal;
}

window.addEventListener('storage', (e) => {
  if (e.key && !e.key.startsWith('inv.')) return;
  datos = cargarDatos();
  ajustes = cargarAjustes();
  perfil = cargarPerfil();
  // Una hoja abierta podría estar editando datos viejos: se cierra.
  if (!$('#capa').hidden) { cerrarHoja(); toast('El inventario se actualizó desde otra ventana.'); }
  render();
});

// ---------- vistas ----------

function etiquetaCaducidad(iso) {
  if (!iso) return '';
  const d = diasHasta(iso);
  if (d < 0) return `<span class="etiqueta vencido">${textoDias(d)}</span>`;
  if (d <= ajustes.diasAviso) return `<span class="etiqueta pronto">${textoDias(d)}</span>`;
  return '';
}

function vistaInventario() {
  if (!datos.productos.length) {
    return `<div class="vacio">
      <strong>Tu inventario está vacío</strong>
      Toca el micrófono y di lo que tienes, por ejemplo:
      <div class="ejemplos">
        <span>“Llegaron 24 Coca-Colas de 600 que caducan en marzo”</span>
        <span>“Agrega 10 kilos de frijol”</span>
        <span>“Vendí 3 leches Lala”</span>
        <span>“¿Cuántas latas de garbanzos me quedan?”</span>
      </div>
    </div>`;
  }
  const f = normalizar(filtro);
  const lista = datos.productos
    .filter((p) => !f || normalizar(p.nombre).includes(f) || normalizar(p.categoria).includes(f))
    .sort((a, b) => a.categoria.localeCompare(b.categoria) || a.nombre.localeCompare(b.nombre));

  let html = `<input class="buscar" id="buscar" type="search" aria-label="Buscar producto o categoría" placeholder="Buscar producto o categoría" value="${esc(filtro)}">`;
  if (!lista.length) return html + `<p class="vacio">No hay productos que coincidan.</p>`;

  let cat = null;
  for (const p of lista) {
    if (p.categoria !== cat) {
      if (cat !== null) html += '</ul>';
      cat = p.categoria;
      html += `<h3 class="grupo">${esc(cat)}</h3><ul class="lista">`;
    }
    const total = totalProducto(p);
    const lotes = p.lotes.length;
    const bajo = p.minimo > 0 && total <= p.minimo ? '<span class="etiqueta bajo">stock bajo</span> ' : '';
    html += `<li><button class="fila" data-producto="${p.id}">
      <div class="info">
        <div class="nombre">${esc(p.nombre)}</div>
        <div class="detalle">${lotes > 1 ? `${lotes} lotes` : lotes === 1 && p.lotes[0].caducidad ? `cad. ${fecha(p.lotes[0].caducidad)}` : ''}</div>
        ${bajo}${etiquetaCaducidad(proximaCaducidad(p))}
      </div>
      <div class="total">${num(total)}<small>${esc(p.unidad)}</small></div>
    </button></li>`;
  }
  return html + '</ul>';
}

function lotesConFecha() {
  const out = [];
  for (const p of datos.productos) {
    for (const l of p.lotes) if (l.caducidad && l.cantidad > 0) out.push({ p, l, dias: diasHasta(l.caducidad) });
  }
  return out.sort((a, b) => a.dias - b.dias);
}

function vistaCaducidad() {
  const todos = lotesConFecha();
  if (!todos.length) {
    return `<div class="vacio"><strong>Nada con fecha de caducidad</strong>Cuando agregues productos con fecha, aparecerán aquí ordenados por cuál vence primero.</div>`;
  }
  const secciones = [
    ['Vencidos', todos.filter((x) => x.dias < 0)],
    [`Vencen en los próximos ${ajustes.diasAviso} días`, todos.filter((x) => x.dias >= 0 && x.dias <= ajustes.diasAviso)],
    ['Más adelante', todos.filter((x) => x.dias > ajustes.diasAviso)],
  ];
  let html = '';
  for (const [titulo, items] of secciones) {
    if (!items.length) continue;
    html += `<h3 class="grupo">${titulo}</h3><ul class="lista">`;
    for (const { p, l, dias } of items) {
      const clase = dias < 0 ? 'vencido' : dias <= ajustes.diasAviso ? 'pronto' : '';
      html += `<li><button class="fila" data-producto="${p.id}">
        <div class="info">
          <div class="nombre">${esc(p.nombre)}</div>
          <div class="detalle">${fecha(l.caducidad)}</div>
          ${clase ? `<span class="etiqueta ${clase}">${textoDias(dias)}</span>` : `<span class="detalle">${textoDias(dias)}</span>`}
        </div>
        <div class="total">${num(l.cantidad)}<small>${esc(p.unidad)}</small></div>
      </button></li>`;
    }
    html += '</ul>';
  }
  return html;
}

const VERBOS = { agregar: 'Entrada', quitar: 'Salida', ajustar: 'Conteo', eliminar: 'Eliminado' };
const MOTIVOS = { compra: 'Compra', venta: 'Venta', merma: 'Merma', otro: 'Otro' };

function vistaHistorial() {
  let html = '';
  if (datos.deshacer) html += `<button class="btn" id="btn-deshacer" style="width:100%;margin-bottom:8px">Deshacer el último cambio</button>`;
  if (!datos.historial.length) return html + `<div class="vacio"><strong>Sin movimientos</strong>Aquí verás cada entrada y salida que registres.</div>`;
  for (const h of datos.historial.slice(0, 200)) {
    const signo = h.tipo === 'agregar' ? `<span class="signo mas">+${num(h.cantidad)}</span>`
      : h.tipo === 'quitar' ? `<span class="signo menos">−${num(h.cantidad)}</span>`
      : h.tipo === 'ajustar' ? `<span class="signo">=${num(h.cantidad)}</span>`
      : `<span class="signo menos">✕</span>`;
    const cuando = new Date(h.fecha).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    html += `<div class="mov">${signo}<div class="info">
      <div><strong>${esc(h.producto)}</strong> · ${MOTIVOS[h.motivo] ?? VERBOS[h.tipo] ?? h.tipo}${h.caducidad ? ` · cad. ${fecha(h.caducidad)}` : ''}</div>
      ${h.frase ? `<div class="frase">“${esc(h.frase)}”</div>` : ''}
      <div class="cuando">${cuando}</div>
    </div></div>`;
  }
  return html;
}

function render() {
  const main = $('#vista');
  const enfocado = document.activeElement?.id === 'buscar';
  const cursor = enfocado ? document.activeElement.selectionStart : null;
  graficaPendiente = null;
  if (vista === 'tendencias') {
    const r = vistaTendencias(datos, estadoTend);
    if (typeof r === 'string') main.innerHTML = r;
    else { main.innerHTML = r.html; graficaPendiente = r.datosGrafica; dibujarGrafica($('#grafica'), graficaPendiente); }
  } else {
    main.innerHTML = vista === 'inventario' ? vistaInventario() : vista === 'caducidad' ? vistaCaducidad() : vistaHistorial();
  }
  if (enfocado) { const b = $('#buscar'); b?.focus(); b?.setSelectionRange(cursor, cursor); }

  document.querySelectorAll('.pestanas button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.vista === vista)));
  const urgentes = lotesConFecha().filter((x) => x.dias <= ajustes.diasAviso).length;
  const cuenta = $('#cuenta-cad');
  cuenta.hidden = !urgentes;
  cuenta.textContent = urgentes;
  $('#aviso-clave').hidden = !!ajustes.apiKey;
}

// ---------- hoja inferior ----------

let alCerrarHoja = null;
let hojaActual = 0; // cambia cada vez que se abre una hoja; sirve para ignorar respuestas tardías
let focoPrevio = null;

const ICONO_CERRAR = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

function abrirHoja(html, alCerrar = null) {
  if (!$('#capa').hidden) cerrarHoja(false);
  else focoPrevio = document.activeElement;
  hojaActual += 1;
  const hoja = $('#hoja');
  hoja.innerHTML = `<button class="icono cerrar" id="btn-cerrar-hoja" aria-label="Cerrar">${ICONO_CERRAR}</button>${html}`;
  const titulo = hoja.querySelector('h2');
  if (titulo) { titulo.id = 'titulo-hoja'; hoja.setAttribute('aria-labelledby', 'titulo-hoja'); }
  $('#capa').hidden = false;
  alCerrarHoja = alCerrar;
  $('#btn-cerrar-hoja').onclick = () => cerrarHoja();
  $('#btn-cerrar-hoja').focus();
  return hojaActual;
}

function cerrarHoja(devolverFoco = true) {
  hojaActual += 1;
  $('#capa').hidden = true;
  $('#hoja').innerHTML = '';
  const fn = alCerrarHoja;
  alCerrarHoja = null;
  fn?.();
  if (devolverFoco && focoPrevio?.isConnected) focoPrevio.focus();
}

// Cerrar tocando el fondo solo si el toque empezó y terminó en el fondo
// (no al soltar fuera de la hoja después de seleccionar texto).
let toqueEnFondo = false;
$('#capa').addEventListener('pointerdown', (e) => { toqueEnFondo = e.target.id === 'capa'; });
$('#capa').addEventListener('click', (e) => { if (e.target.id === 'capa' && toqueEnFondo) cerrarHoja(); toqueEnFondo = false; });

// Mantener el foco del teclado dentro de la hoja abierta
$('#hoja').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const enfocables = [...$('#hoja').querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!enfocables.length) return;
  const primero = enfocables[0];
  const ultimo = enfocables[enfocables.length - 1];
  if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
  else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
});

let temporizadorToast;
function toast(texto, accion) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(texto)}</span>${accion ? `<button>${esc(accion.texto)}</button>` : ''}`;
  t.hidden = false;
  if (accion) t.querySelector('button').onclick = () => { t.hidden = true; accion.fn(); };
  clearTimeout(temporizadorToast);
  temporizadorToast = setTimeout(() => { t.hidden = true; }, accion ? 6000 : 3500);
}

// ---------- voz ----------

const Reconocimiento = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
let peticion = null; // { id, control } de la frase que se está interpretando

function detenerDictado() {
  if (!rec) return;
  rec.descartar = true; // al terminar no se procesa lo dictado
  rec.abort();
  rec = null;
}

function cancelarPeticion() {
  peticion?.control.abort();
  peticion = null;
}

// ---- lectura en voz alta de las respuestas ----
const sintesis = 'speechSynthesis' in window ? window.speechSynthesis : null;

function callar() { sintesis?.cancel(); }

function hablar(texto, alTerminar) {
  if (!sintesis || !ajustes.leerEnVoz || !texto) { alTerminar?.(); return; }
  callar();
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = ajustes.idioma;
  const idioma = ajustes.idioma.toLowerCase();
  const voces = sintesis.getVoices();
  u.voice = voces.find((v) => v.lang.toLowerCase() === idioma)
    ?? voces.find((v) => v.lang.toLowerCase().startsWith(idioma.slice(0, 2))) ?? null;
  u.onend = () => alTerminar?.();
  u.onerror = () => alTerminar?.();
  sintesis.speak(u);
}

// Preguntas y respuestas de la hoja de voz abierta (para "¿y de atún?")
let conversacion = [];

function pintarConversacion() {
  const caja = $('#conversacion');
  if (!caja) return;
  const respuestas = conversacion.filter((c) => c.mostrar);
  caja.hidden = !respuestas.length;
  caja.innerHTML = respuestas.map((c) => `
    <div class="burbuja usuario">${esc(c.frase)}</div>
    <div class="burbuja app">${esc(c.respuesta)}
      ${sintesis ? `<button class="enlace repetir-voz" data-texto="${esc(c.respuesta)}" aria-label="Escuchar de nuevo">🔊</button>` : ''}
    </div>`).join('');
  caja.querySelectorAll('.repetir-voz').forEach((b) => {
    b.onclick = () => { const v = ajustes.leerEnVoz; ajustes.leerEnVoz = true; hablar(b.dataset.texto); ajustes.leerEnVoz = v; };
  });
  caja.lastElementChild?.scrollIntoView({ block: 'nearest' });
}

function hojaVoz({ titulo, ayuda } = {}) {
  abrirHoja(`
    <h2>${esc(titulo || '¿Qué registramos o qué quieres saber?')}</h2>
    <p class="sub">${ayuda ? esc(ayuda) : `Registra: “Llegaron 2 cajas de 24 Coca-Colas que caducan en marzo”.<br>
      Pregunta: “¿Cuántas latas de garbanzos me quedan?” o “¿Qué se vende más?”`}</p>
    <div id="conversacion" class="conversacion" aria-live="polite" hidden></div>
    <div class="escuchando">
      <button class="onda" id="onda" aria-label="Escuchar">
        <svg viewBox="0 0 24 24" width="38" height="38" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z"/></svg>
      </button>
      <div class="transcripcion" id="transcripcion" aria-live="polite"></div>
      <div class="nota" id="estado-voz" aria-live="polite"></div>
    </div>
    <div id="resultado" aria-live="polite"></div>
    <form class="escribir" id="form-escribir">
      <input id="entrada-texto" aria-label="Escribe el movimiento" placeholder="…o escríbelo aquí" autocomplete="off">
      <button class="btn principal chico" type="submit">Enviar</button>
    </form>
  `, () => { detenerDictado(); cancelarPeticion(); callar(); });
  conversacion = [];

  $('#onda').onclick = () => (rec ? rec.stop() : escuchar());
  $('#form-escribir').onsubmit = (e) => {
    e.preventDefault();
    const t = $('#entrada-texto').value.trim();
    if (t) { detenerDictado(); procesarFrase(t); }
  };

  escuchar();
}

const SIN_DICTADO = 'Este navegador no permite dictado. Escribe la frase abajo (o usa Chrome).';

function escuchar() {
  const estado = $('#estado-voz');
  const caja = $('#transcripcion');
  const onda = $('#onda');
  if (!estado) return;
  if (!Reconocimiento) { estado.textContent = SIN_DICTADO; return; }
  detenerDictado();
  cancelarPeticion();
  callar(); // que el micrófono no escuche a la propia app
  $('#resultado').innerHTML = '';

  const hoja = hojaActual;
  const este = new Reconocimiento();
  rec = este;
  este.lang = ajustes.idioma;
  este.interimResults = true;
  este.continuous = false;
  let final = '';

  este.onstart = () => { onda.classList.add('activa'); estado.textContent = 'Escuchando… toca para terminar'; caja.textContent = ''; };
  este.onresult = (e) => {
    final = '';
    let parcial = '';
    for (const r of e.results) (r.isFinal ? (final += r[0].transcript) : (parcial += r[0].transcript));
    caja.innerHTML = `${esc(final)}<span class="parcial">${esc(parcial)}</span>`;
  };
  este.onerror = (e) => {
    const msg = {
      'not-allowed': 'No hay permiso para usar el micrófono. Actívalo en la configuración del navegador.',
      'service-not-allowed': 'El dictado no está disponible. Escribe la frase abajo.',
      'no-speech': 'No escuché nada. Toca el micrófono e intenta otra vez.',
      'audio-capture': 'No se encontró un micrófono.',
      'network': 'El dictado necesita internet.',
    }[e.error];
    if (msg) estado.textContent = msg;
  };
  este.onend = () => {
    if (rec === este) rec = null;
    onda?.classList.remove('activa');
    if (este.descartar || hoja !== hojaActual) return; // se canceló o la hoja ya no es la misma
    const texto = final.trim();
    if (texto) procesarFrase(texto);
    else if (estado.textContent.startsWith('Escuchando')) estado.textContent = 'Toca el micrófono para hablar.';
  };
  try { este.start(); } catch { rec = null; }
}

async function procesarFrase(frase) {
  const res = $('#resultado');
  if (!res) return;
  cancelarPeticion(); // solo cuenta la última frase enviada
  const yo = { id: Symbol('frase'), control: new AbortController(), hoja: hojaActual };
  peticion = yo;
  const vigente = () => peticion === yo && yo.hoja === hojaActual && $('#resultado');

  $('#transcripcion').textContent = `“${frase}”`;
  $('#estado-voz').textContent = '';
  res.innerHTML = `<div class="cargando"><div class="giro"></div>Entendiendo…</div>`;

  try {
    const { interpretar } = await import('./ia.js');
    const r = await interpretar(frase, datos, ajustes.apiKey, { signal: yo.control.signal, conversacion, perfil });
    if (!vigente()) return; // llegó tarde: la hoja se cerró o hay una frase más nueva
    peticion = null;
    mostrarPropuesta(frase, r);
  } catch (e) {
    if (!vigente() || yo.control.signal.aborted) return;
    peticion = null;
    const msg = e?.message?.includes('Failed to fetch') || e?.message?.includes('import')
      ? 'No se pudo cargar el módulo de IA. Revisa tu conexión.'
      : e.message;
    res.innerHTML = `<p class="error" role="alert">${esc(msg)}</p>`;
  }
}

function describir(a) {
  const p = datos.productos.find((x) => normalizar(x.nombre) === normalizar(a.producto));
  const unidad = p?.unidad || a.unidad || 'pza';
  const nuevo = a.tipo === 'agregar' && !p ? ' <span class="etiqueta bajo">nuevo</span>' : '';
  const cad = a.caducidad ? ` · cad. ${fecha(a.caducidad)}` : '';
  const verbo = { agregar: 'Agregar', quitar: 'Quitar', ajustar: 'Dejar en', eliminar: 'Eliminar producto' }[a.tipo];
  return { verbo, unidad, extra: `${nuevo}${cad}`, existe: !!p };
}

function mostrarPropuesta(frase, { acciones, respuesta, tipoRespuesta }) {
  const res = $('#resultado');
  const texto = respuesta || 'No entendí. Intenta de nuevo.';
  const esContestacion = tipoRespuesta !== 'resumen';
  conversacion.push({ frase, respuesta: texto, mostrar: esContestacion && !acciones.length });
  if (conversacion.length > 6) conversacion.shift();

  if (!acciones.length) {
    // Pregunta o aclaración: se agrega a la conversación y el micrófono queda listo para seguir.
    $('#transcripcion').textContent = '';
    res.innerHTML = '';
    pintarConversacion();
    $('#estado-voz').textContent = 'Toca el micrófono para preguntar o registrar otra cosa.';
    hablar(texto);
    return;
  }
  if (esContestacion) hablar(texto);
  res.innerHTML = `
    ${respuesta ? `<p class="respuesta">${esc(respuesta)}</p>` : ''}
    <ul class="propuesta">
      ${acciones.map((a, i) => {
        const d = describir(a);
        const aviso = (a.tipo === 'quitar' || a.tipo === 'eliminar') && !d.existe ? '<div class="error" role="alert" style="margin:4px 0 0;padding:4px 8px">No existe en el inventario</div>' : '';
        return `<li data-i="${i}">
          <input type="checkbox" checked aria-label="Incluir ${esc(a.producto)}">
          <div class="texto">
            <span class="verbo ${a.tipo}">${d.verbo}</span> <strong>${esc(a.producto)}</strong>${d.extra}
            ${aviso}
          </div>
          ${a.tipo === 'eliminar' ? '' : `<input class="cant" type="number" inputmode="decimal" min="0" step="any" value="${num(a.cantidad)}" aria-label="Cantidad de ${esc(a.producto)}"> <span class="nota">${esc(d.unidad)}</span>`}
        </li>`;
      }).join('')}
    </ul>
    <div class="acciones">
      <button class="btn" id="btn-repetir">Repetir</button>
      <button class="btn principal" id="btn-confirmar">Confirmar</button>
    </div>`;

  res.querySelectorAll('.propuesta li').forEach((li) => {
    li.querySelector('input[type=checkbox]').onchange = (e) => li.classList.toggle('off', !e.target.checked);
  });
  $('#btn-repetir').onclick = () => {
    $('#transcripcion').textContent = '';
    if (Reconocimiento) escuchar();
    else { res.innerHTML = ''; $('#entrada-texto').focus(); }
  };
  $('#btn-confirmar').onclick = () => {
    const elegidas = [];
    res.querySelectorAll('.propuesta li').forEach((li) => {
      if (!li.querySelector('input[type=checkbox]').checked) return;
      const a = { ...acciones[Number(li.dataset.i)] };
      const cant = li.querySelector('input.cant');
      if (cant) {
        const v = parseFloat(cant.value);
        if (!Number.isFinite(v) || v < 0 || (v === 0 && a.tipo !== 'ajustar')) return;
        a.cantidad = v;
      }
      elegidas.push(a);
    });
    if (!elegidas.length) { toast('No hay cambios para guardar (revisa que las cantidades sean mayores a 0).'); return; }
    sincronizar();
    callar();
    const avisos = aplicarAcciones(datos, elegidas, frase);
    guardar();
    cerrarHoja();
    render();
    toast(avisos.length ? avisos.join(' ') : `Listo: ${elegidas.length} ${elegidas.length === 1 ? 'cambio guardado' : 'cambios guardados'}.`, {
      texto: 'Deshacer',
      fn: () => { deshacer(datos); guardar(); render(); toast('Cambio deshecho.'); },
    });
  };
}

// ---------- detalle de producto (edición manual) ----------

function hojaProducto(id) {
  const p = datos.productos.find((x) => x.id === id);
  if (!p) return;
  const lotes = lotesPorCaducidad(p);
  abrirHoja(`
    <h2>${esc(p.nombre)}</h2>
    <p class="sub">Total: <strong>${num(totalProducto(p))} ${esc(p.unidad)}</strong> · ${esc(p.categoria)}</p>
    <div id="lotes">
      ${lotes.length ? lotes.map((l) => `
        <div class="lote" data-lote="${l.id}">
          <div class="info"><div>${l.caducidad ? `Cad. ${fecha(l.caducidad)}` : 'Sin fecha de caducidad'}</div>
            ${l.caducidad ? `<span class="nota">${textoDias(diasHasta(l.caducidad))}</span>` : ''}</div>
          <button class="paso" data-paso="-1" aria-label="Quitar uno${l.caducidad ? ` del lote que caduca el ${fecha(l.caducidad)}` : ''}">−</button>
          <span class="cant">${num(l.cantidad)}</span>
          <button class="paso" data-paso="1" aria-label="Agregar uno${l.caducidad ? ` al lote que caduca el ${fecha(l.caducidad)}` : ''}">+</button>
        </div>`).join('') : '<p class="nota">Sin existencias.</p>'}
    </div>
    <hr>
    <h3 style="margin:0 0 8px;font-size:17px">Agregar lote</h3>
    <div class="dos">
      <label class="campo">Cantidad<input id="nl-cant" type="number" inputmode="decimal" min="0" step="any"></label>
      <label class="campo">Caducidad (opcional)<input id="nl-cad" type="date"></label>
    </div>
    <button class="btn" id="btn-nuevo-lote" style="width:100%">Agregar lote</button>
    <hr>
    <label class="campo">Nombre<input id="ed-nombre" value="${esc(p.nombre)}"></label>
    <div class="dos">
      <label class="campo">Categoría<input id="ed-cat" value="${esc(p.categoria)}"></label>
      <label class="campo">Unidad<input id="ed-unidad" value="${esc(p.unidad)}"></label>
    </div>
    <label class="campo">Avisar cuando queden (stock mínimo)<input id="ed-min" type="number" inputmode="decimal" min="0" step="any" value="${num(p.minimo || 0)}"></label>
    <div class="acciones">
      <button class="btn peligro" id="btn-borrar">Eliminar</button>
      <button class="btn principal" id="btn-guardar">Guardar</button>
    </div>
  `);

  // Los cambios manuales se registran como compra/venta para que cuenten en Tendencias.
  const registrar = (tipo, cantidad, caducidad) => {
    datos.deshacer = JSON.stringify({ productos: datos.productos, historial: datos.historial });
    const signo = tipo === 'agregar' ? 1 : -1;
    registrarMovimiento(datos, {
      tipo, producto: p.nombre, cantidad, delta: signo * cantidad,
      motivo: tipo === 'agregar' ? 'compra' : tipo === 'quitar' ? 'venta' : 'ajuste',
      unidad: p.unidad, caducidad: caducidad || '', frase: '',
    });
  };

  $('#lotes').onclick = (e) => {
    const b = e.target.closest('[data-paso]');
    if (!b) return;
    const l = p.lotes.find((x) => x.id === b.closest('[data-lote]').dataset.lote);
    if (!l) return;
    const paso = Number(b.dataset.paso);
    const cantidad = paso > 0 ? 1 : Math.min(1, l.cantidad); // en un lote de 0.5 kg se quita 0.5, no 1
    registrar(paso > 0 ? 'agregar' : 'quitar', cantidad, l.caducidad);
    l.cantidad = Math.max(0, redondear(l.cantidad + (paso > 0 ? cantidad : -cantidad)));
    p.lotes = p.lotes.filter((x) => x.cantidad > 0);
    guardar(); render(); hojaProducto(p.id);
  };

  $('#btn-nuevo-lote').onclick = () => {
    const c = parseFloat($('#nl-cant').value);
    if (!Number.isFinite(c) || c <= 0) { $('#nl-cant').focus(); return; }
    const cad = $('#nl-cad').value || '';
    registrar('agregar', c, cad);
    const existente = p.lotes.find((l) => (l.caducidad || '') === cad);
    if (existente) existente.cantidad = redondear(existente.cantidad + c);
    else p.lotes.push({ id: uid(), cantidad: c, caducidad: cad });
    guardar(); render(); hojaProducto(p.id);
  };

  $('#btn-guardar').onclick = () => {
    const nombre = $('#ed-nombre').value.trim();
    if (!nombre) { $('#ed-nombre').focus(); return; }
    const choque = datos.productos.find((x) => x !== p && normalizar(x.nombre) === normalizar(nombre));
    if (choque) { toast(`Ya existe un producto llamado “${choque.nombre}”.`); return; }
    p.nombre = nombre;
    p.categoria = $('#ed-cat').value.trim() || 'Otros';
    p.unidad = $('#ed-unidad').value.trim() || 'pza';
    p.minimo = Math.max(0, parseFloat($('#ed-min').value) || 0);
    guardar(); cerrarHoja(); render(); toast('Producto actualizado.');
  };

  $('#btn-borrar').onclick = () => {
    if (!confirm(`¿Eliminar “${p.nombre}” y todas sus existencias?`)) return;
    registrar('eliminar', totalProducto(p), '');
    datos.productos = datos.productos.filter((x) => x !== p);
    guardar(); cerrarHoja(); render();
    toast('Producto eliminado.', { texto: 'Deshacer', fn: () => { deshacer(datos); guardar(); render(); } });
  };
}

// ---------- cuestionario "Mi negocio" ----------

const TIPOS = ['Tienda de abarrotes', 'Farmacia', 'Papelería', 'Ferretería', 'Frutería o verdulería', 'Carnicería o pollería', 'Panadería', 'Cafetería o restaurante', 'Tienda de ropa', 'Estética o salón'];

const EJEMPLOS = {
  'Tienda de abarrotes': 'Coca-Cola, Sabritas, pan Bimbo, leche Lala, huevo, frijol, atún Dolores, cigarros…',
  'Farmacia': 'Paracetamol, ibuprofeno, Pedialyte, pañales Huggies, condones, alcohol, vendas…',
  'Papelería': 'Cuadernos Scribe, lápices Mirado, plumas Bic, hojas blancas, cartulinas, copias…',
  'Ferretería': 'Tornillos, clavos, pintura Comex, cinta de aislar, cable, focos, cemento…',
  'Frutería o verdulería': 'Jitomate, cebolla, aguacate, plátano, limón, papa, chile serrano…',
  'Carnicería o pollería': 'Bistec, molida, pechuga, pierna y muslo, chorizo, costilla…',
  'Panadería': 'Bolillo, concha, cuernito, pan de caja, harina, azúcar, mantequilla…',
  'Cafetería o restaurante': 'Café en grano, leche, vasos, tapas, azúcar, pan, refrescos…',
};

let dictadoCampo = null;

// Botón de micrófono que escribe lo dictado dentro de un campo de texto
function dictarEn(campo, boton) {
  if (dictadoCampo) { dictadoCampo.stop(); return; }
  if (!Reconocimiento) { toast('Este navegador no permite dictado; escribe la respuesta.'); return; }
  const r = new Reconocimiento();
  r.lang = ajustes.idioma;
  r.interimResults = false;
  r.continuous = false;
  const previo = campo.value.trim();
  r.onresult = (e) => {
    const dicho = [...e.results].map((x) => x[0].transcript).join(' ').trim();
    if (dicho) campo.value = previo ? `${previo}${/[.,;]$/.test(previo) ? '' : ','} ${dicho}` : dicho;
  };
  r.onerror = (e) => { if (e.error === 'not-allowed') toast('No hay permiso para usar el micrófono.'); };
  r.onend = () => { dictadoCampo = null; boton.classList.remove('activa'); boton.setAttribute('aria-label', 'Dictar respuesta'); };
  dictadoCampo = r;
  boton.classList.add('activa');
  boton.setAttribute('aria-label', 'Terminar de dictar');
  try { r.start(); } catch { dictadoCampo = null; boton.classList.remove('activa'); }
}

const MIC_CHICO = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z"/></svg>';

function campoConVoz(id, etiqueta, valor, placeholder) {
  return `<div class="campo">
    <label for="${id}">${etiqueta}</label>
    <div class="campo-voz">
      <textarea id="${id}" rows="3" placeholder="${esc(placeholder)}">${esc(valor)}</textarea>
      <button type="button" class="mic-campo" data-dictar="${id}" aria-label="Dictar respuesta">${MIC_CHICO}</button>
    </div>
  </div>`;
}

function hojaPerfil(paso = 0, borrador = { ...perfil }) {
  const TOTAL = 6;
  const guardarCampos = () => {
    const v = (id) => $(`#${id}`)?.value;
    if (v('pf-nombre') !== undefined) borrador.nombre = v('pf-nombre');
    if (v('pf-otro') !== undefined && $('#pf-otro').closest('[hidden]') === null && v('pf-otro').trim()) borrador.tipo = v('pf-otro');
    if (v('pf-productos') !== undefined) borrador.productos = v('pf-productos');
    if (v('pf-empaques') !== undefined) borrador.empaques = v('pf-empaques');
    if (v('pf-notas') !== undefined) borrador.notas = v('pf-notas');
  };
  const terminar = (dictar) => {
    guardarCampos();
    perfil = limpiarPerfil({ ...borrador, completado: true, omitido: false });
    guardarPerfil(perfil);
    cerrarHoja(false);
    render();
    if (dictar) {
      if (!ajustes.apiKey) { toast('Primero agrega tu clave de la API.'); hojaAjustes(); return; }
      hojaVoz({
        titulo: 'Dime qué productos tienes',
        ayuda: 'Puedes decir varios a la vez: “Tengo 20 Coca-Colas de 600, 15 leches Lala que caducan el 10 de enero y 5 kilos de frijol”. Revisas y confirmas; luego puedes seguir con más.',
      });
    } else {
      toast('¡Listo! La app ya conoce tu negocio.');
    }
  };

  const ejemplo = EJEMPLOS[borrador.tipo] || 'Escribe o dicta los productos y marcas que más vendes…';
  const tipoEsOtro = borrador.tipo && !TIPOS.includes(borrador.tipo);
  const pasos = [
    () => `<h2>Cuéntame de tu negocio</h2>
      <p class="sub">Te haré unas preguntas rápidas para que la app entienda mejor tus productos y lo que dices. Puedes contestar hablando ${MIC_CHICO.replace('width="22" height="22"', 'width="16" height="16" style="vertical-align:-3px"')} o escribiendo, saltarte las que quieras y cambiarlas después en Ajustes.</p>
      <label class="campo">¿Cómo se llama tu negocio? (opcional)<input id="pf-nombre" value="${esc(borrador.nombre)}" placeholder="Ej.: Abarrotes Don Pepe" autocomplete="off"></label>`,
    () => `<h2>¿Qué tipo de negocio es?</h2>
      <p class="sub">Así la app sabe qué categorías y unidades usar.</p>
      <div class="chips" role="radiogroup" aria-label="Tipo de negocio">
        ${TIPOS.map((t) => `<button type="button" class="chip" role="radio" aria-checked="${borrador.tipo === t}" data-tipo="${esc(t)}">${esc(t)}</button>`).join('')}
        <button type="button" class="chip" role="radio" aria-checked="${tipoEsOtro}" data-tipo="__otro">Otro</button>
      </div>
      <div ${tipoEsOtro ? '' : 'hidden'} id="caja-otro"><label class="campo">¿Cuál?<input id="pf-otro" value="${esc(tipoEsOtro ? borrador.tipo : '')}" placeholder="Ej.: Tienda de mascotas" autocomplete="off"></label></div>`,
    () => `<h2>¿Qué productos y marcas vendes más?</h2>
      <p class="sub">No tienen que ser todos. Sirve para que la app reconozca los nombres aunque el dictado los escuche mal.</p>
      ${campoConVoz('pf-productos', 'Productos y marcas', borrador.productos, ejemplo)}`,
    () => `<h2>¿Cómo te llega la mercancía?</h2>
      <p class="sub">Cajas, paquetes, por kilo… Así “llegaron 2 cajas de Coca” se convierte en piezas.</p>
      ${campoConVoz('pf-empaques', 'Empaques y unidades', borrador.empaques, 'Ej.: Las Coca-Colas me llegan en cajas de 24 y el huevo en tapas de 30. El queso y el jamón los vendo por kilo.')}`,
    () => `<h2>¿Algo más que deba saber?</h2>
      <p class="sub">Opcional. Lo que tú creas útil.</p>
      ${campoConVoz('pf-notas', 'Otros datos', borrador.notas, 'Ej.: Lo que más se me caduca es la leche y el yogur. Los lunes me surte Bimbo.')}`,
    () => {
      const n = datos.productos.length;
      return `<h2>¿Ya tienes productos en tu tienda?</h2>
        <p class="sub">${n ? `Ya tienes ${n} ${n === 1 ? 'producto registrado' : 'productos registrados'}. Puedes dictar más ahora o seguir después.` : 'Puedes dictar ahora lo que tienes para empezar con tu inventario al día, o hacerlo después poco a poco.'}</p>
        <div class="opciones-grandes">
          <button class="btn principal" id="pf-dictar">${n ? 'Sí, dictar más productos' : 'Sí, quiero dictarlos ahora'}</button>
          <button class="btn" id="pf-despues">${n ? 'Terminar' : 'Los agrego después'}</button>
        </div>`;
    },
  ];

  abrirHoja(`
    <div class="pasos" aria-label="Paso ${paso + 1} de ${TOTAL}">${Array.from({ length: TOTAL }, (_, i) => `<span class="${i <= paso ? 'hecho' : ''}"></span>`).join('')}</div>
    ${pasos[paso]()}
    ${paso < TOTAL - 1 ? `<div class="acciones">
      ${paso > 0 ? '<button class="btn" id="pf-atras">Atrás</button>' : '<button class="btn" id="pf-omitir">Ahora no</button>'}
      <button class="btn principal" id="pf-siguiente">${paso === 0 ? 'Empezar' : 'Siguiente'}</button>
    </div>` : '<div class="acciones"><button class="btn" id="pf-atras">Atrás</button></div>'}
  `, () => dictadoCampo?.abort());

  $('#hoja').querySelectorAll('[data-dictar]').forEach((b) => { b.onclick = () => dictarEn($(`#${b.dataset.dictar}`), b); });
  $('#hoja').querySelectorAll('[data-tipo]').forEach((b) => {
    b.onclick = () => {
      $('#hoja').querySelectorAll('[data-tipo]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      const otro = b.dataset.tipo === '__otro';
      $('#caja-otro').hidden = !otro;
      if (otro) $('#pf-otro').focus(); else borrador.tipo = b.dataset.tipo;
    };
  });
  $('#pf-siguiente') && ($('#pf-siguiente').onclick = () => { guardarCampos(); hojaPerfil(paso + 1, borrador); });
  $('#pf-atras') && ($('#pf-atras').onclick = () => { guardarCampos(); hojaPerfil(paso - 1, borrador); });
  $('#pf-omitir') && ($('#pf-omitir').onclick = () => {
    perfil = limpiarPerfil({ ...perfil, omitido: true });
    guardarPerfil(perfil);
    cerrarHoja();
    toast('Puedes contestarlo cuando quieras en Ajustes → Mi negocio.');
  });
  $('#pf-dictar') && ($('#pf-dictar').onclick = () => terminar(true));
  $('#pf-despues') && ($('#pf-despues').onclick = () => terminar(false));
}

// ---------- ajustes ----------

function hojaAjustes() {
  abrirHoja(`
    <h2>Ajustes</h2>
    <p class="sub">Todo se guarda solo en este teléfono.</p>
    <button class="btn fila-ajuste" id="aj-negocio">
      <span><strong>Mi negocio</strong><br><span class="nota">${perfil.completado ? esc([perfil.nombre, perfil.tipo].filter(Boolean).join(' · ') || 'Respondido') : 'Cuéntale a la app sobre tu negocio'}</span></span>
      <span aria-hidden="true">›</span>
    </button>
    <label class="campo">Clave de la API de Claude
      <input id="aj-clave" type="password" autocomplete="off" placeholder="sk-ant-…" value="${esc(ajustes.apiKey)}">
    </label>
    <p class="nota" style="margin-top:-6px">Se obtiene en platform.claude.com → API Keys. Cada frase cuesta una fracción de centavo.</p>
    <div class="dos">
      <label class="campo">Idioma del dictado
        <select id="aj-idioma">
          ${[['es-MX', 'Español (México)'], ['es-US', 'Español (EE. UU.)'], ['es-ES', 'Español (España)'], ['es-AR', 'Español (Argentina)'], ['es-CO', 'Español (Colombia)'], ['es-CL', 'Español (Chile)'], ['es-PE', 'Español (Perú)'], ['en-US', 'English (US)']]
            .map(([v, t]) => `<option value="${v}" ${v === ajustes.idioma ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
      </label>
      <label class="campo">Avisar caducidad con
        <select id="aj-dias">
          ${[3, 7, 15, 30].map((d) => `<option value="${d}" ${d === ajustes.diasAviso ? 'selected' : ''}>${d} días</option>`).join('')}
        </select>
      </label>
    </div>
    <label class="interruptor"><input type="checkbox" id="aj-voz" ${ajustes.leerEnVoz ? 'checked' : ''} ${sintesis ? '' : 'disabled'}>
      Leer en voz alta las respuestas a mis preguntas${sintesis ? '' : ' (no disponible en este navegador)'}</label>
    <button class="btn principal" id="aj-guardar" style="width:100%">Guardar ajustes</button>
    <hr>
    <h3 style="margin:0 0 8px;font-size:17px">Respaldo</h3>
    <p class="nota">Si cambias de teléfono o borras los datos del navegador, perderás el inventario. Descarga un respaldo de vez en cuando.</p>
    <div class="acciones">
      <button class="btn" id="aj-exportar">Descargar respaldo</button>
      <button class="btn" id="aj-restaurar">Restaurar</button>
      <input id="aj-importar" type="file" accept="application/json,.json" hidden aria-label="Archivo de respaldo">
    </div>
    <hr>
    <button class="btn peligro" id="aj-borrar" style="width:100%">Borrar todo el inventario</button>
  `);

  $('#aj-negocio').onclick = () => hojaPerfil(0);
  $('#aj-guardar').onclick = () => {
    ajustes.apiKey = $('#aj-clave').value.trim();
    ajustes.idioma = $('#aj-idioma').value;
    ajustes.diasAviso = Number($('#aj-dias').value);
    ajustes.leerEnVoz = $('#aj-voz').checked;
    guardarAjustes(ajustes);
    cerrarHoja(); render(); toast('Ajustes guardados.');
  };

  $('#aj-exportar').onclick = () => {
    const blob = new Blob([JSON.stringify({ app: 'inventario-voz', version: 1, perfil, productos: datos.productos, historial: datos.historial }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `inventario-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  $('#aj-restaurar').onclick = () => $('#aj-importar').click();
  $('#aj-importar').onchange = async (e) => {
    const archivo = e.target.files[0];
    e.target.value = '';
    if (!archivo) return;
    let limpio;
    try {
      // Se revisa y repara todo ANTES de tocar el inventario actual.
      const crudo = JSON.parse(await archivo.text());
      limpio = limpiarDatos(crudo);
      limpio.perfil = crudo.perfil ? limpiarPerfil(crudo.perfil) : null;
    } catch {
      toast('Ese archivo no es un respaldo válido.');
      return;
    }
    if (!limpio.productos.length && !confirm('El respaldo no tiene productos. ¿Reemplazar tu inventario por uno vacío?')) return;
    if (limpio.productos.length && !confirm(`Esto reemplazará tu inventario actual con ${limpio.productos.length} productos del respaldo. ¿Continuar?`)) return;
    const previo = JSON.stringify({ productos: datos.productos, historial: datos.historial });
    datos.productos = limpio.productos;
    datos.historial = limpio.historial;
    datos.deshacer = previo;
    if (limpio.perfil) { perfil = limpio.perfil; guardarPerfil(perfil); }
    guardar(); cerrarHoja(); render();
    toast('Respaldo restaurado.', { texto: 'Deshacer', fn: () => { deshacer(datos); guardar(); render(); } });
  };

  $('#aj-borrar').onclick = () => {
    if (!confirm('¿Borrar TODO el inventario y el historial? No se puede deshacer.')) return;
    datos = datosVacios();
    guardar(); cerrarHoja(); render(); toast('Inventario borrado.');
  };
}

// ---------- eventos ----------

document.querySelector('.pestanas').onclick = (e) => {
  const b = e.target.closest('[data-vista]');
  if (b) { vista = b.dataset.vista; render(); window.scrollTo(0, 0); }
};

$('#vista').addEventListener('click', (e) => {
  const per = e.target.closest('[data-periodo]');
  if (per) { estadoTend.periodo = Number(per.dataset.periodo); render(); return; }
  const fila = e.target.closest('[data-producto]');
  if (fila) return hojaProducto(fila.dataset.producto);
  if (e.target.id === 'btn-deshacer') { deshacer(datos); guardar(); render(); toast('Cambio deshecho.'); }
});

$('#vista').addEventListener('change', (e) => {
  if (e.target.id === 'graf-producto') { estadoTend.producto = e.target.value; render(); }
});

let temporizadorResize;
window.addEventListener('resize', () => {
  clearTimeout(temporizadorResize);
  temporizadorResize = setTimeout(() => { if (graficaPendiente) dibujarGrafica($('#grafica'), graficaPendiente); }, 150);
});

$('#vista').addEventListener('input', (e) => {
  if (e.target.id === 'buscar') { filtro = e.target.value; render(); }
});

$('#btn-mic').onclick = () => (ajustes.apiKey ? hojaVoz() : hojaAjustes());
$('#btn-ajustes').onclick = hojaAjustes;
$('#btn-config-clave').onclick = hojaAjustes;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#capa').hidden) cerrarHoja(); });

try {
  render();
} catch {
  // Datos inesperados: no dejar la pantalla en blanco.
  $('#vista').innerHTML = `<div class="vacio"><strong>No se pudo mostrar el inventario</strong>
    Los datos guardados parecen dañados. Puedes restaurar un respaldo desde Ajustes.</div>`;
}

if (!perfil.completado && !perfil.omitido) setTimeout(() => { if ($('#capa').hidden) hojaPerfil(0); }, 400);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
