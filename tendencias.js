// Resumen de compras y ventas, y detección de tendencias.
import { deltaDe, totalProducto, normalizar, redondear } from './store.js';

const DIA = 86400000;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => (Number.isInteger(n) ? String(n) : String(redondear(n)));

function inicioDelDia(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// Clasifica un movimiento: compra (entrada), venta, merma u otro. Los conteos/ajustes no cuentan.
function clase(h) {
  if (h.tipo === 'agregar') return h.motivo === 'otro' ? null : 'compra';
  if (h.tipo === 'quitar') return h.motivo === 'merma' ? 'merma' : h.motivo === 'otro' ? null : 'venta';
  return null;
}

/**
 * Analiza el historial en una ventana de `dias` días (incluido hoy) y la compara
 * con la ventana anterior del mismo tamaño.
 */
export function analizar(datos, dias, ahora = Date.now()) {
  const fin = inicioDelDia(ahora) + DIA;
  const inicio = fin - dias * DIA;
  const inicioPrevio = inicio - dias * DIA;

  // cubetas para la gráfica: por día hasta 31 días, por semana en periodos más largos
  const tamCubeta = dias > 31 ? 7 * DIA : DIA;
  const nCubetas = Math.ceil((fin - inicio) / tamCubeta);
  const cubetas = Array.from({ length: nCubetas }, (_, i) => ({
    desde: fin - (nCubetas - i) * tamCubeta,
    compra: 0, venta: 0, merma: 0, movCompra: 0, movVenta: 0, movMerma: 0,
  }));

  const porProducto = new Map();
  const fila = (nombre, unidad) => {
    const k = normalizar(nombre);
    if (!porProducto.has(k)) {
      porProducto.set(k, {
        nombre, unidad, compra: 0, venta: 0, merma: 0, ventaPrevia: 0, ventas: 0,
        cubetas: Array.from({ length: nCubetas }, () => ({ compra: 0, venta: 0, merma: 0 })),
      });
    }
    return porProducto.get(k);
  };

  let primerMovimiento = Infinity;
  const ultimaVenta = new Map();
  const primeraVez = new Map();

  for (const h of datos.historial) {
    const t = Date.parse(h.fecha);
    if (!Number.isFinite(t)) continue;
    const k = normalizar(h.producto);
    primerMovimiento = Math.min(primerMovimiento, t);
    primeraVez.set(k, Math.min(primeraVez.get(k) ?? Infinity, t));
    const c = clase(h);
    if (!c) continue;
    const q = Math.abs(deltaDe(h));
    if (c === 'venta') ultimaVenta.set(k, Math.max(ultimaVenta.get(k) ?? 0, t));

    if (t >= inicio && t < fin) {
      const f = fila(h.producto, h.unidad);
      f[c] = redondear(f[c] + q);
      if (c === 'venta') f.ventas += 1;
      const i = Math.min(Math.max(Math.floor((t - cubetas[0].desde) / tamCubeta), 0), nCubetas - 1);
      const b = cubetas[i];
      b[c] = redondear(b[c] + q);
      b['mov' + c[0].toUpperCase() + c.slice(1)] += 1;
      const pc = f.cubetas[i];
      pc[c] = redondear(pc[c] + q);
    } else if (t >= inicioPrevio && t < inicio && c === 'venta') {
      const f = fila(h.producto, h.unidad);
      f.ventaPrevia = redondear(f.ventaPrevia + q);
    }
  }

  const productos = [...porProducto.values()].filter((f) => f.compra || f.venta || f.merma || f.ventaPrevia);
  const hayPeriodoPrevio = primerMovimiento < inicio;

  // ---- hallazgos ----
  const hallazgos = [];

  // Se agotará pronto: existencias / ventas diarias promedio
  for (const p of datos.productos) {
    const f = porProducto.get(normalizar(p.nombre));
    if (!f || f.venta <= 0 || f.ventas < 2) continue;
    const diasActivos = Math.max(1, Math.min(dias, Math.ceil((fin - Math.max(inicio, primeraVez.get(normalizar(p.nombre)) ?? inicio)) / DIA)));
    const porDia = f.venta / diasActivos;
    const stock = totalProducto(p);
    const alcanza = stock / porDia;
    if (alcanza < 7) {
      hallazgos.push({
        tipo: 'agotar', peso: 100 - alcanza,
        titulo: stock <= 0 ? `${p.nombre}: agotado` : `${p.nombre}: alcanza para ~${Math.max(1, Math.round(alcanza))} ${Math.round(alcanza) === 1 ? 'día' : 'días'}`,
        detalle: `Vendes unas ${num(Math.round(porDia * 10) / 10)} ${p.unidad} al día y ${stock <= 0 ? 'ya no quedan' : `quedan ${num(stock)}`}.`,
      });
    }
  }

  // Ventas al alza o a la baja frente al periodo anterior
  if (hayPeriodoPrevio) {
    for (const f of productos) {
      const base = Math.max(f.venta, f.ventaPrevia);
      if (base < 3) continue;
      if (f.ventaPrevia === 0) {
        hallazgos.push({ tipo: 'sube', peso: 50 + f.venta, titulo: `${f.nombre}: empezó a venderse`, detalle: `${num(f.venta)} ${f.unidad} vendidos; en el periodo anterior, ninguno.` });
        continue;
      }
      if (f.venta === 0) continue; // ya aparece como "sin ventas"
      const cambio = (f.venta - f.ventaPrevia) / f.ventaPrevia;
      if (cambio >= 0.3) {
        hallazgos.push({ tipo: 'sube', peso: 40 + cambio * 10, titulo: `${f.nombre}: ventas +${Math.round(cambio * 100)}%`, detalle: `${num(f.venta)} ${f.unidad} contra ${num(f.ventaPrevia)} en el periodo anterior.` });
      } else if (cambio <= -0.3) {
        hallazgos.push({ tipo: 'baja', peso: 40 - cambio * 10, titulo: `${f.nombre}: ventas ${Math.round(cambio * 100)}%`, detalle: `${num(f.venta)} ${f.unidad} contra ${num(f.ventaPrevia)} en el periodo anterior.` });
      }
    }
  }

  // Mermas importantes
  for (const f of productos) {
    if (f.merma <= 0) continue;
    const pct = f.merma / (f.merma + f.venta);
    if (pct >= 0.1) {
      hallazgos.push({ tipo: 'merma', peso: 30 + pct * 50, titulo: `${f.nombre}: ${Math.round(pct * 100)}% se perdió`, detalle: `${num(f.merma)} ${f.unidad} de merma contra ${num(f.venta)} vendidos. Considera pedir menos o vender antes lo que caduca.` });
    }
  }

  // Sin ventas: hay existencias pero no se ha vendido en todo el periodo
  for (const p of datos.productos) {
    const k = normalizar(p.nombre);
    const stock = totalProducto(p);
    if (stock <= 0 || (primeraVez.get(k) ?? Infinity) >= inicio) continue;
    const ultima = ultimaVenta.get(k);
    if (ultima && ultima >= inicio) continue;
    const diasSin = ultima ? Math.floor((ahora - ultima) / DIA) : null;
    hallazgos.push({
      tipo: 'quieto', peso: 20,
      titulo: `${p.nombre}: sin ventas`,
      detalle: `${diasSin ? `Última venta hace ${diasSin} días` : 'No se ha registrado ninguna venta'}; tienes ${num(stock)} ${p.unidad} guardados.`,
    });
  }

  hallazgos.sort((a, b) => b.peso - a.peso);

  const resumen = cubetas.reduce((t, b) => ({
    compras: t.compras + b.movCompra, ventas: t.ventas + b.movVenta, mermas: t.mermas + b.movMerma,
  }), { compras: 0, ventas: 0, mermas: 0 });

  return { dias, inicio, fin, tamCubeta, cubetas, productos, hallazgos, resumen, hayPeriodoPrevio };
}

// ---------- presentación ----------

const ICONOS = { agotar: '⏳', sube: '↑', baja: '↓', merma: '⚠', quieto: '•' };

function etiquetaCubeta(b, tam) {
  const d = new Date(b.desde);
  const corto = d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  if (tam === DIA) return corto;
  const f = new Date(b.desde + tam - DIA);
  return `${corto} – ${f.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}`;
}

export function vistaTendencias(datos, estado) {
  const a = analizar(datos, estado.periodo);
  const sel = estado.producto ? normalizar(estado.producto) : '';
  const productoSel = sel ? a.productos.find((f) => normalizar(f.nombre) === sel) : null;

  const periodos = [[7, '7 días'], [30, '30 días'], [90, '3 meses']];
  let html = `<div class="segmentos" role="group" aria-label="Periodo">
    ${periodos.map(([d, t]) => `<button data-periodo="${d}" aria-pressed="${d === a.dias}">${t}</button>`).join('')}
  </div>`;

  if (!a.productos.length && !a.hallazgos.length) {
    return html + `<div class="vacio"><strong>Aún no hay suficientes movimientos</strong>
      Cuando registres compras y ventas (por ejemplo “vendí 3 leches”), aquí verás qué se vende más, qué se está acabando y qué no se mueve.</div>`;
  }

  // Tarjetas de resumen (número de registros: las unidades de productos distintos no se pueden sumar)
  html += `<div class="tarjetas">
    <div class="tarjeta"><span class="cifra">${a.resumen.ventas}</span><span class="nota">ventas registradas</span></div>
    <div class="tarjeta"><span class="cifra">${a.resumen.compras}</span><span class="nota">compras registradas</span></div>
    <div class="tarjeta"><span class="cifra">${a.resumen.mermas}</span><span class="nota">mermas</span></div>
  </div>`;

  // Hallazgos
  if (a.hallazgos.length) {
    html += `<h3 class="grupo">Lo que hay que ver</h3><ul class="hallazgos">
      ${a.hallazgos.slice(0, 8).map((h) => `<li class="hallazgo ${h.tipo}"><span class="ico" aria-hidden="true">${ICONOS[h.tipo]}</span>
        <div><strong>${esc(h.titulo)}</strong><div class="nota">${esc(h.detalle)}</div></div></li>`).join('')}
    </ul>`;
    if (!a.hayPeriodoPrevio) html += `<p class="nota">Las comparaciones con el periodo anterior aparecerán cuando tengas más historial.</p>`;
  }

  // Gráfica
  const opciones = [...a.productos].sort((x, y) => x.nombre.localeCompare(y.nombre));
  html += `<h3 class="grupo">Compras y ventas ${a.tamCubeta === DIA ? 'por día' : 'por semana'}</h3>
    <div class="grafica-caja">
      <select id="graf-producto" class="selector" aria-label="Producto de la gráfica">
        <option value="">Todos (número de registros)</option>
        ${opciones.map((f) => `<option value="${esc(f.nombre)}" ${productoSel && f.nombre === productoSel.nombre ? 'selected' : ''}>${esc(f.nombre)} (${esc(f.unidad)})</option>`).join('')}
      </select>
      <div class="leyenda"><span><i class="m compra"></i>Compras</span><span><i class="m venta"></i>Ventas</span>${(productoSel ? productoSel.merma : a.resumen.mermas) ? '<span><i class="m merma"></i>Mermas</span>' : ''}</div>
      <div id="grafica" class="grafica"></div>
    </div>`;

  // Tabla por producto
  const filas = [...a.productos].sort((x, y) => y.venta - x.venta || y.compra - x.compra);
  html += `<h3 class="grupo">Por producto</h3>
    <div class="tabla-caja"><table class="tabla">
      <thead><tr><th>Producto</th><th>Compras</th><th>Ventas</th><th>Mermas</th>${a.hayPeriodoPrevio ? '<th>vs. antes</th>' : ''}</tr></thead>
      <tbody>${filas.map((f) => {
        let cambio = '';
        if (a.hayPeriodoPrevio) {
          if (f.ventaPrevia > 0) {
            const c = Math.round(((f.venta - f.ventaPrevia) / f.ventaPrevia) * 100);
            cambio = `<td class="${c > 0 ? 'mas' : c < 0 ? 'menos' : ''}">${c > 0 ? '+' : ''}${c}%</td>`;
          } else cambio = `<td>${f.venta ? 'nuevo' : '—'}</td>`;
        }
        return `<tr><td>${esc(f.nombre)}</td><td>${num(f.compra)}</td><td>${num(f.venta)}</td><td>${f.merma ? num(f.merma) : '—'}</td>${cambio}</tr>`;
      }).join('')}</tbody>
    </table></div>
    <p class="nota">Cantidades en la unidad de cada producto. Los conteos (“tengo 10…”) no cuentan como compras ni ventas.</p>`;

  return { html, datosGrafica: { a, productoSel } };
}

// Gráfica de barras divergentes: compras hacia arriba, ventas y mermas hacia abajo.
export function dibujarGrafica(contenedor, { a, productoSel }) {
  if (!contenedor) return;
  const serie = a.cubetas.map((b, i) => productoSel
    ? { b, ...productoSel.cubetas[i] }
    : { b, compra: b.movCompra, venta: b.movVenta, merma: b.movMerma });
  const unidad = productoSel ? productoSel.unidad : 'registros';

  const ancho = Math.max(280, contenedor.clientWidth || 340);
  const alto = 220;
  const m = { arriba: 14, abajo: 22, izq: 34, der: 6 };
  const W = ancho - m.izq - m.der;
  const H = alto - m.arriba - m.abajo;

  const maxArriba = Math.max(1, ...serie.map((s) => s.compra));
  const maxAbajo = Math.max(1, ...serie.map((s) => s.venta + s.merma));
  const total = maxArriba + maxAbajo;
  const y0 = m.arriba + (maxArriba / total) * H; // línea base
  const escala = H / total;

  const paso = W / serie.length;
  const barra = Math.max(2, Math.min(28, paso - 2));
  const r = Math.min(4, barra / 2);

  // Barra con esquinas redondeadas solo en el extremo libre (lejos de la línea base)
  const rect = (x, y, w, h, haciaArriba) => {
    if (h <= 0) return '';
    if (haciaArriba === 'plano') return `M${x},${y}H${x + w}V${y + h}H${x}Z`;
    const rr = Math.min(r, h);
    return haciaArriba
      ? `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`
      : `M${x},${y}V${y + h - rr}Q${x},${y + h} ${x + rr},${y + h}H${x + w - rr}Q${x + w},${y + h} ${x + w},${y + h - rr}V${y}Z`;
  };

  let barras = '';
  let golpes = '';
  serie.forEach((s, i) => {
    const x = m.izq + i * paso + (paso - barra) / 2;
    const hC = s.compra * escala;
    const hV = s.venta * escala;
    const hM = s.merma * escala;
    barras += `<path class="b-compra" d="${rect(x, y0 - hC - 1, barra, hC, true)}"/>`;
    barras += `<path class="b-venta" d="${rect(x, y0 + 1, barra, hV, hM > 0 ? 'plano' : false)}"/>`;
    if (hM > 0) barras += `<path class="b-merma" d="${rect(x, y0 + 1 + hV + (hV > 0 ? 2 : 0), barra, hM, false)}"/>`;
    golpes += `<rect class="golpe" data-i="${i}" x="${m.izq + i * paso}" y="${m.arriba}" width="${paso}" height="${H}"/>`;
  });

  // Etiquetas del eje x: primera, última y algunas intermedias
  const cada = Math.ceil(serie.length / 4);
  let ejeX = '';
  serie.forEach((s, i) => {
    if (i % cada !== 0 && i !== serie.length - 1) return;
    if (i !== serie.length - 1 && serie.length - 1 - i < cada / 2) return;
    const d = new Date(s.b.desde).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
    const ancla = i === serie.length - 1 ? 'end' : i === 0 ? 'start' : 'middle';
    const xt = i === serie.length - 1 ? ancho - m.der : i === 0 ? m.izq : m.izq + i * paso + paso / 2;
    ejeX += `<text x="${xt}" y="${alto - 6}" text-anchor="${ancla}">${d}</text>`;
  });

  contenedor.innerHTML = `
    <svg width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}" role="img" aria-label="Compras y ventas por periodo (${esc(unidad)}). El detalle está en la tabla de abajo.">
      <text class="eje" x="${m.izq - 6}" y="${m.arriba + 4}" text-anchor="end">${num(maxArriba)}</text>
      <text class="eje" x="${m.izq - 6}" y="${y0 + 4}" text-anchor="end">0</text>
      <text class="eje" x="${m.izq - 6}" y="${m.arriba + H}" text-anchor="end">${num(maxAbajo)}</text>
      ${barras}
      <line class="base" x1="${m.izq}" x2="${ancho - m.der}" y1="${y0}" y2="${y0}"/>
      <g class="eje">${ejeX}</g>
      <line class="cursor" x1="0" x2="0" y1="${m.arriba}" y2="${m.arriba + H}" visibility="hidden"/>
      ${golpes}
    </svg>
    <div class="tip" hidden></div>`;

  const tip = contenedor.querySelector('.tip');
  const cursor = contenedor.querySelector('.cursor');
  const mostrar = (el) => {
    const i = Number(el.dataset.i);
    const s = serie[i];
    const cx = m.izq + i * paso + paso / 2;
    cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.setAttribute('visibility', 'visible');
    tip.innerHTML = `<strong>${etiquetaCubeta(s.b, a.tamCubeta)}</strong>
      <div><i class="m compra"></i>Compras: ${num(s.compra)}</div>
      <div><i class="m venta"></i>Ventas: ${num(s.venta)}</div>
      ${s.merma ? `<div><i class="m merma"></i>Mermas: ${num(s.merma)}</div>` : ''}
      <div class="nota">${esc(unidad)}</div>`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(0, cx - tw / 2), ancho - tw)}px`;
  };
  const ocultar = () => { tip.hidden = true; cursor.setAttribute('visibility', 'hidden'); };
  contenedor.querySelectorAll('.golpe').forEach((g) => {
    g.addEventListener('pointerenter', () => mostrar(g));
    g.addEventListener('pointerdown', () => mostrar(g));
  });
  contenedor.querySelector('svg').addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') ocultar(); });
}
