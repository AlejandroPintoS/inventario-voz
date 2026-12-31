// Convierte una frase hablada en acciones de inventario usando Claude.
import Anthropic from 'https://esm.sh/@anthropic-ai/sdk@1.18.0';
import { hoyISO, totalProducto, normalizar, fechaValida, diasHasta, perfilParaIA } from './store.js';
import { analizar } from './tendencias.js';

// Haiku: rápido y barato (≈ US$0.001 por frase). Cambiar aquí si se quiere otro modelo.
const MODELO = 'claude-haiku-5-5';

const SISTEMA = `Eres el intérprete de una app de inventario por voz para pequeños negocios (tiendas de abarrotes, farmacias, papelerías, etc.).
Recibes una frase dicha por el usuario (transcrita por reconocimiento de voz, puede traer errores), el catálogo con los nombres de todos los productos y el detalle (existencias y lotes) de los productos que parecen relevantes. Conviértela en acciones.

Si recibes "Sobre el negocio", úsalo como contexto:
- Si una palabra de la transcripción suena parecido a una marca o producto que el negocio dijo vender, probablemente es ese (p. ej. "la la" → "Lala", "sabrita" → "Sabritas").
- Usa los empaques que describió para convertir cantidades ("me llegan en cajas de 24" → "2 cajas de coca" = 48).
- Elige categorías y unidades acordes al tipo de negocio.
- No inventes productos a partir del perfil: solo registra lo que diga la frase.

Tipos de acción:
- agregar: entra mercancía.
- quitar: sale mercancía (venta, merma, caducado, regalo).
- ajustar: el usuario dice cuántas hay en total ("tengo 10", "quedan 5", "conté 20").
- eliminar: borrar el producto del catálogo. Solo si lo pide de forma explícita.

Reglas:
- Si el producto ya existe en el catálogo, usa EXACTAMENTE su nombre, aunque el usuario lo diga distinto (plural, abreviado, con errores de transcripción). Si es nuevo, escribe un nombre corto y claro, en singular y con mayúscula inicial (incluye presentación si la dice, p. ej. "Coca-Cola 600 ml").
- cantidad: en la unidad base del producto. Multiplica empaques si se indica su contenido ("2 cajas de 24" = 48; "una docena" = 12). Si no se dice cantidad al agregar o quitar, usa 1.
- unidad: para productos existentes, su unidad. Para nuevos: "pza" por defecto, o kg, g, l, ml, etc. si se menciona.
- caducidad: fecha YYYY-MM-DD si se menciona. Si solo dice el mes (y quizá el año), usa el último día de ese mes; si no dice año y ese mes ya pasó, usa el año siguiente. Si no se menciona, cadena vacía. Al quitar o ajustar, pon caducidad solo si el usuario indica de qué lote.
- categoria: para productos nuevos, una categoría corta (Bebidas, Lácteos, Abarrotes, Botanas, Dulces, Panadería, Limpieza, Higiene, Frutas y verduras, Carnes, Medicamentos, Otros). Para existentes, su categoría actual.
- motivo: para agregar, "compra" (mercancía que llegó o se compró) u "otro" (devolución, regalo recibido). Para quitar, "venta" (por defecto), "merma" (caducó, se echó a perder, se rompió, se lo comieron) u "otro" (consumo propio, regalo). Para ajustar y eliminar, "ajuste".
- Una frase puede traer varias acciones ("llegaron 10 leches y vendí 2 panes").
Preguntas (la transcripción casi nunca trae signos de interrogación; reconócelas por el sentido: "cuántas latas de garbanzos me quedan", "qué se vende más", "cuándo caduca el yogur"):
- No generes acciones por una pregunta. Contesta en "respuesta" y usa tipo_respuesta "respuesta".
- Usa solo el detalle recibido: existencias, lotes, y lo vendido, comprado y perdido en los últimos 7 y 30 días. No inventes cifras. Si no tienes el dato, dilo y sugiere cómo obtenerlo.
- La respuesta se leerá en voz alta: una o dos oraciones naturales, sin listas, sin markdown ni emojis, con números y unidades ("Te quedan 12 latas de garbanzos; 5 caducan el 15 de marzo."). Las fechas, dichas en palabras ("15 de marzo"), no en formato YYYY-MM-DD.
- Si el producto no está en el catálogo, dilo y menciona el más parecido si lo hay.
- Usa la conversación previa para entender preguntas de seguimiento ("¿y de atún?", "¿y cuándo caducan?").
- Si la frase trae movimientos y una pregunta ("vendí 3 leches, ¿cuántas me quedan?"), genera las acciones y contesta la pregunta como si ya se hubieran aplicado; tipo_respuesta "respuesta".

Respuesta en los demás casos:
- Si solo hay acciones, "respuesta" es un resumen muy corto de lo que entendiste; tipo_respuesta "resumen".
- Si no entiendes la frase o falta información esencial, no generes acciones y pide en "respuesta" que la repita, con un ejemplo; tipo_respuesta "aclaracion".`;

const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['acciones', 'respuesta', 'tipo_respuesta'],
  properties: {
    tipo_respuesta: { type: 'string', enum: ['resumen', 'respuesta', 'aclaracion'] },
    acciones: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['tipo', 'producto', 'cantidad', 'unidad', 'caducidad', 'categoria', 'motivo'],
        properties: {
          tipo: { type: 'string', enum: ['agregar', 'quitar', 'ajustar', 'eliminar'] },
          producto: { type: 'string' },
          cantidad: { type: 'number' },
          unidad: { type: 'string' },
          caducidad: { type: 'string', description: 'YYYY-MM-DD o cadena vacía' },
          categoria: { type: 'string' },
          motivo: { type: 'string', enum: ['compra', 'venta', 'merma', 'otro', 'ajuste'] },
        },
      },
    },
    respuesta: { type: 'string' },
  },
};

// ---------- qué parte del inventario se envía ----------
// Se manda el catálogo de nombres completo (para reconocer "cocas" = "Coca-Cola 600 ml"),
// pero existencias y lotes solo de los productos que aparecen en la frase. Así cada frase
// cuesta casi lo mismo aunque el inventario tenga cientos de productos.

const PALABRAS_VACIAS = new Set(('que con los las del una uno unos unas por para mas pero como hay tengo tenemos ' +
  'quedan queda vendi vendimos llegaron llego agrega agregar quita quitar caducan caduca cajas caja paquetes ' +
  'paquete piezas pieza kilos kilo litros litro enero febrero marzo abril mayo junio julio agosto septiembre ' +
  'octubre noviembre diciembre').split(' '));

function raices(texto) {
  return normalizar(texto)
    .replace(/[^a-z0-9ñ ]/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 3 && !PALABRAS_VACIAS.has(w))
    .map((w) => w.replace(/(es|s)$/, '').slice(0, 5));
}

// Las transcripciones casi nunca traen "¿?", así que también se buscan palabras de pregunta.
// (Se usa (?=\s|$) en vez de \b porque \b no funciona después de letras acentuadas.)
export const ES_PREGUNTA = /[¿?]|^\s*y\s+(de|del|el|la|los|las|cu[aá]nt|cu[aá]ndo)(?=\s|$)|^\s*(y\s+)?(cu[aá]nt|qu[eé](?=\s|$)|cu[aá]l|cu[aá]ndo|c[oó]mo\s+va|d[oó]nde|hay(?=\s|$)|tengo(?=\s|$)|me\s+queda|quedan?(?=\s|$)|dime|sabes|se\s+vend)/i;
const MAX_DETALLE = 40;

export function productosRelevantes(frase, datos) {
  const buscadas = [...new Set(raices(frase))];
  const elegidos = new Set();
  for (const p of datos.productos) {
    const coincide = raices(p.nombre).some((r) =>
      buscadas.some((b) => b === r || (b.length >= 4 && r.length >= 4 && (r.startsWith(b) || b.startsWith(r)))));
    if (coincide) elegidos.add(p);
  }
  // Para preguntas generales ("¿qué caduca pronto?", "¿qué se está acabando?") se agregan
  // los productos que vencen pronto o tienen poco stock.
  if (ES_PREGUNTA.test(frase)) {
    const urgentes = datos.productos
      .map((p) => {
        const dias = Math.min(Infinity, ...p.lotes.filter((l) => l.caducidad).map((l) => diasHasta(l.caducidad)));
        const bajo = p.minimo > 0 && totalProducto(p) <= p.minimo;
        return { p, orden: bajo ? -1 : dias };
      })
      .filter((x) => x.orden <= 30)
      .sort((a, b) => a.orden - b.orden);
    for (const { p } of urgentes) elegidos.add(p);
  }
  return [...elegidos].slice(0, MAX_DETALLE);
}

export function contexto(frase, datos, conversacion = [], perfil = null) {
  // Con la conversación previa, "¿y de atún?" también trae el producto de la pregunta anterior.
  const textoBusqueda = [...conversacion.slice(-2).map((c) => c.frase), frase].join(' ');
  const pregunta = ES_PREGUNTA.test(frase);

  const a7 = analizar(datos, 7);
  const a30 = analizar(datos, 30);
  const mov = (a, nombre) => a.productos.find((f) => normalizar(f.nombre) === normalizar(nombre));

  const catalogo = datos.productos.map((p) => `${p.nombre} [${p.unidad}; ${p.categoria}]`).join('\n');
  const detalle = productosRelevantes(textoBusqueda, datos).map((p) => {
    const m7 = mov(a7, p.nombre);
    const m30 = mov(a30, p.nombre);
    return {
      nombre: p.nombre,
      total: totalProducto(p),
      ...(p.minimo ? { minimo: p.minimo } : {}),
      lotes: p.lotes.map((l) => ({ cantidad: l.cantidad, caducidad: l.caducidad || 'sin fecha' })),
      vendido_7d: m7?.venta ?? 0,
      vendido_30d: m30?.venta ?? 0,
      comprado_30d: m30?.compra ?? 0,
      merma_30d: m30?.merma ?? 0,
    };
  });

  const sobreNegocio = perfil ? perfilParaIA(perfil) : '';
  const partes = [
    `Fecha de hoy: ${hoyISO()}`,
    ...(sobreNegocio ? [`Sobre el negocio (lo contó el dueño):\n${sobreNegocio}`] : []),
    `Catálogo (${datos.productos.length} productos: nombre [unidad; categoría]):\n${catalogo || '(vacío)'}`,
    `Detalle de productos relevantes (JSON):\n${JSON.stringify(detalle)}`,
  ];

  // Para preguntas generales ("¿qué se vende más?", "¿qué me falta pedir?") va un resumen corto.
  if (pregunta) {
    const top = [...a30.productos].sort((x, y) => y.venta - x.venta).slice(0, 10)
      .filter((f) => f.venta > 0).map((f) => `${f.nombre}: ${f.venta} ${f.unidad}`);
    const avisos = a30.hallazgos.slice(0, 8).map((h) => `${h.titulo}. ${h.detalle}`);
    partes.push(`Resumen de los últimos 30 días:
Más vendidos: ${top.join('; ') || 'sin ventas registradas'}
Alertas: ${avisos.join(' | ') || 'ninguna'}`);
  }

  if (conversacion.length) {
    partes.push(`Conversación previa (más reciente al final):\n${conversacion.slice(-4)
      .map((c) => `Usuario: ${c.frase}\nApp: ${c.respuesta}`).join('\n')}`);
  }
  partes.push(`Frase del usuario:\n<frase>${frase}</frase>`);
  return partes.join('\n\n');
}

function validar(r) {
  const tipos = ['agregar', 'quitar', 'ajustar', 'eliminar'];
  const acciones = (Array.isArray(r?.acciones) ? r.acciones : []).filter(
    (a) =>
      tipos.includes(a.tipo) &&
      typeof a.producto === 'string' && a.producto.trim() &&
      Number.isFinite(a.cantidad) && a.cantidad >= 0,
  ).map((a) => ({
    ...a,
    caducidad: fechaValida(a.caducidad) ? a.caducidad : '',
  }));
  const tipos_respuesta = ['resumen', 'respuesta', 'aclaracion'];
  return {
    acciones,
    respuesta: typeof r?.respuesta === 'string' ? r.respuesta : '',
    tipoRespuesta: tipos_respuesta.includes(r?.tipo_respuesta) ? r.tipo_respuesta : (acciones.length ? 'resumen' : 'respuesta'),
  };
}

export async function interpretar(frase, datos, apiKey, { signal, conversacion = [], perfil = null } = {}) {
  if (!apiKey) throw new Error('Falta la clave de la API. Agrégala en Ajustes.');

  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  let resp;
  try {
    resp = await client.messages.create({
      model: MODELO,
      max_tokens: 8000,
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: ESQUEMA },
      },
      system: SISTEMA,
      messages: [{ role: 'user', content: contexto(frase, datos, conversacion, perfil) }],
    }, { signal });
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new Error('La clave de la API no es válida. Revísala en Ajustes.');
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error('La clave no tiene permiso para usar este modelo.');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Demasiadas solicitudes seguidas. Espera unos segundos.');
    if (e instanceof Anthropic.APIConnectionError) throw new Error('Sin conexión a internet. Revisa tu red.');
    if (e instanceof Anthropic.APIError) throw new Error(`Error del servicio de IA (${e.status ?? '?'}). Intenta de nuevo.`);
    throw e;
  }

  if (resp.stop_reason === 'refusal') throw new Error('La IA no pudo procesar esa frase. Intenta decirla de otra forma.');
  if (resp.stop_reason === 'max_tokens') throw new Error('La frase es demasiado larga. Divídela en partes.');

  const texto = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return validar(JSON.parse(texto));
  } catch {
    throw new Error('No se entendió la respuesta de la IA. Intenta de nuevo.');
  }
}
