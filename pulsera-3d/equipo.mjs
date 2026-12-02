import { textoDelChip, medidaDelChip, grabarChip } from './chip.mjs?v=2';
// Panel del equipo: ver los pedidos, imprimir el QR, grabar el chip y marcar el avance.
import { cargarFirebase, cargarAuth, linkDeFicha, fichaVieja, fechaDeFicha } from './fichas.mjs?v=2';

const EQUIPO = ['santinofigueredo88@gmail.com'];
const ESTADOS = { nuevo: 'POR GRABAR', grabado: 'POR ENTREGAR', enviado: 'ENTREGADO', cancelado: 'CANCELADO' };
// Desde el 25/11/2026: pulsera $12.000 y envío $2.500 (solo envíos en Baradero).
// Los pedidos anteriores se cobran con los precios de ese momento ($8.000 y $1.000).
const CAMBIO_PRECIO = Date.parse('2026-11-24T21:00:00-03:00');
const esRetiro = p => p.envio?.entrega === 'retiro';
const precios = p => ((p.creado?.toMillis?.() ?? Date.now()) < CAMBIO_PRECIO ? { PRECIO: 8000, ENVIO: 1000 } : { PRECIO: 12000, ENVIO: 2500 });
const totalDe = p => { const { PRECIO, ENVIO } = precios(p); return p.cantidad * PRECIO + (esRetiro(p) ? 0 : ENVIO); };
function siguiente(p) {
  if (p.estado === 'nuevo') return ['grabado', 'Marcar como grabada'];
  if (p.estado === 'grabado') return ['enviado', esRetiro(p) ? 'Marcar como retirada' : 'Marcar como entregada'];
  return null;
}

// Última vez que el equipo miró el panel (solo en este navegador): lo que llegó después se marca como NUEVO.
const CLAVE_VISTO = 'saferide-equipo-visto';
function leerVisto() { try { return Number(localStorage.getItem(CLAVE_VISTO)) || 0; } catch { return 0; } }
function guardarVisto(ms) { try { localStorage.setItem(CLAVE_VISTO, String(ms)); } catch {} }
let visto = leerVisto();
const ms = t => (t?.seconds || 0) * 1000;
const esNuevo = t => ms(t) > visto;

const $ = id => document.getElementById(id);
let fs, db, auth, sesion;
try {
  ({ fs, db } = await cargarFirebase());
  ({ auth, sesion } = await cargarAuth());
} catch (e) {
  $('estado-carga').textContent = 'NO SE PUDO CONECTAR. REVISÁ INTERNET Y RECARGÁ LA PÁGINA.';
  $('estado-carga').classList.add('mal');
  throw e;
}
let pedidos = [];
let fichas = [];
let filtro = 'pendientes';
let filtroFichas = 'sin';
const hayNFC = 'NDEFReader' in window;

$('entrar').addEventListener('click', async () => {
  $('estado-entrar').textContent = 'ABRIENDO GOOGLE…';
  const proveedor = new auth.GoogleAuthProvider();
  proveedor.setCustomParameters({ prompt: 'select_account' });
  try { await auth.signInWithPopup(sesion, proveedor); $('estado-entrar').textContent = ''; }
  catch (e) {
    if (e.code === 'auth/popup-blocked') return auth.signInWithRedirect(sesion, proveedor);
    $('estado-entrar').textContent = e.code === 'auth/popup-closed-by-user' ? '' : 'NO SE PUDO ENTRAR.';
  }
});
$('salir').addEventListener('click', () => auth.signOut(sesion));

auth.onAuthStateChanged(sesion, async u => {
  $('estado-carga').hidden = true;
  dejarDeEscuchar();
  $('v-panel').hidden = true;
  $('v-fichas').hidden = true;
  $('v-novedades').hidden = true;
  $('v-entrar').hidden = false;
  if (!u) return;
  if (!EQUIPO.includes(u.email)) {
    $('estado-entrar').textContent = `LA CUENTA ${u.email.toUpperCase()} NO ES DEL EQUIPO.`;
    await auth.signOut(sesion);
    return;
  }
  $('quien').textContent = u.email;
  $('v-entrar').hidden = true;
  $('v-panel').hidden = false;
  $('v-fichas').hidden = false;
  $('v-novedades').hidden = false;
  escuchar();
});

// ---------- Novedades: qué llegó desde la última visita ----------
let avisados = null; // ids ya conocidos, para avisar solo lo que llega con el panel abierto
function poner(el, texto) { if (el.textContent !== texto) el.textContent = texto; }
function pintarNovedades() {
  const pn = pedidos.filter(p => esNuevo(p.creado));
  const fn = fichas.filter(f => esNuevo(f.datos.actualizado));
  const pendientes = pedidos.filter(p => p.estado === 'nuevo').length;
  const partes = [];
  if (pn.length) partes.push(`${pn.length} pedido${pn.length > 1 ? 's' : ''} nuevo${pn.length > 1 ? 's' : ''}`);
  if (fn.length) partes.push(`${fn.length} ficha${fn.length > 1 ? 's' : ''} nueva${fn.length > 1 ? 's' : ''} o cambiada${fn.length > 1 ? 's' : ''}`);
  const caja = $('v-novedades');
  caja.dataset.hay = String(partes.length > 0);
  poner($('novedades-titulo'), partes.length ? `¡Llegó algo! ${partes.join(' y ')}.` : 'No llegó nada nuevo.');
  poner($('novedades-texto'), (visto ? `Desde tu última visita (${new Date(visto).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}). ` : 'Es tu primera visita desde este navegador. ')
    + (pendientes ? `Hay ${pendientes} pedido${pendientes > 1 ? 's' : ''} por grabar.` : 'No hay pedidos por grabar.')
    + ' Esta página se actualiza sola mientras la tengas abierta.');
  $('ya-visto').hidden = partes.length === 0;
  document.title = `${partes.length ? `(${pn.length + fn.length}) ` : ''}Safe.Ride · Equipo`;
}
$('ya-visto').addEventListener('click', () => {
  visto = Date.now(); guardarVisto(visto);
  repintar();
});
const puedeAvisar = 'Notification' in window;
$('avisarme').hidden = !puedeAvisar || Notification.permission === 'granted';
$('avisarme').addEventListener('click', async () => {
  const r = await Notification.requestPermission();
  $('avisarme').hidden = r === 'granted';
  $('estado-avisos').textContent = r === 'granted' ? 'LISTO: TE AVISAMOS CON UN CARTEL MIENTRAS ESTA PÁGINA ESTÉ ABIERTA.' : 'EL NAVEGADOR NO DIO PERMISO PARA AVISAR.';
});
function avisar(titulo, texto) {
  if (!puedeAvisar || Notification.permission !== 'granted') return;
  try { new Notification(titulo, { body: texto, icon: './og.png' }); } catch {}
}

for (const b of document.querySelectorAll('[data-f]')) {
  b.addEventListener('click', () => {
    filtro = b.dataset.f;
    for (const o of document.querySelectorAll('[data-f]')) o.setAttribute('aria-pressed', String(o === b));
    pintar();
  });
}

// Escucha la base de datos: si entra un pedido o una ficha, aparece sin recargar.
// «estimate»: mientras un cambio se está guardando, la hora del servidor todavía no llegó;
// sin esto viene vacía y el panel mostraba un aviso falso de «la ficha cambió».
const CON_HORA = { serverTimestamps: 'estimate' };
let fichasPorId = new Map();
let cortes = [];
function unir() { for (const p of pedidos) p.ficha = fichasPorId.get(p.fichaId) || null; }
function repintar() { unir(); pintar(); pintarFichas(); pintarNovedades(); }
function dejarDeEscuchar() {
  for (const cortar of cortes) cortar();
  cortes = [];
  pedidos = []; fichas = []; fichasPorId = new Map(); avisados = null;
  cachePedidos.clear(); cacheFichas.clear();
  $('lista').replaceChildren(); $('lista-fichas').replaceChildren();
  document.title = 'Safe.Ride · Equipo';
}
function escuchar() {
  cortes.push(fs.onSnapshot(fs.collection(db, 'pedidos'), res => {
    pedidos = res.docs.map(d => ({ id: d.id, ...d.data(CON_HORA) }))
      .sort((a, b) => ms(b.creado) - ms(a.creado));
    if (avisados) {
      for (const p of pedidos) if (!avisados.has(p.id)) avisar('Nuevo pedido de Safe.Ride', `${p.cantidad} × pulsera para ${p.nombreFicha} · ${esRetiro(p) ? 'retiro' : 'envío a domicilio'}`);
    }
    avisados = new Set(pedidos.map(p => p.id));
    repintar();
  }, err => { console.error(err); poner($('novedades-titulo'), 'No se pudieron leer los pedidos. Revisá la conexión y recargá.'); }));
  let primeraVez = true;
  cortes.push(fs.onSnapshot(fs.collection(db, 'fichas'), res => {
    if (!primeraVez) for (const c of res.docChanges()) if (c.type === 'added') avisar('Nueva ficha médica en Safe.Ride', c.doc.data().nombre || '');
    primeraVez = false;
    fichas = res.docs.map(d => ({ id: d.id, datos: d.data(CON_HORA) }))
      .sort((a, b) => ms(b.datos.actualizado) - ms(a.datos.actualizado));
    fichasPorId = new Map(fichas.map(f => [f.id, f.datos]));
    repintar();
  }, err => { console.error(err); poner($('novedades-titulo'), 'No se pudieron leer las fichas. Revisá la conexión y recargá.'); }));
}

// Cada tarjeta se rehace solo si cambiaron sus datos. Antes se rehacían todas cada vez que
// cualquier persona guardaba su ficha: se cerraba lo que estaba abierto y se cortaba la grabación del chip.
const cachePedidos = new Map();
const cacheFichas = new Map();
const firmaDe = (...partes) => JSON.stringify(partes, (k, v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v));
function reusar(cache, clave, firma, crear) {
  const antes = cache.get(clave);
  if (antes && antes.firma === firma) return antes.nodo;
  const nodo = crear();
  // Si se rehace, que quede abierto lo que estaba abierto.
  if (antes) {
    const abiertos = [...antes.nodo.querySelectorAll('details')].map(d => d.open);
    nodo.querySelectorAll('details').forEach((d, i) => { if (abiertos[i]) d.open = true; });
  }
  cache.set(clave, { firma, nodo });
  return nodo;
}
// Pone las tarjetas en la lista sin mover las que ya están en su lugar (así no se pierde el foco).
function ponerEnLista(lista, nodos, cache, claves) {
  const ahora = [...lista.children];
  if (ahora.length !== nodos.length || ahora.some((n, i) => n !== nodos[i])) lista.replaceChildren(...nodos);
  for (const clave of [...cache.keys()]) if (!claves.has(clave)) cache.delete(clave);
}

// ---------- Fichas: todas, con o sin pedido ----------
for (const b of document.querySelectorAll('[data-ff]')) {
  b.addEventListener('click', () => {
    filtroFichas = b.dataset.ff;
    for (const o of document.querySelectorAll('[data-ff]')) o.setAttribute('aria-pressed', String(o === b));
    pintarFichas();
  });
}
$('buscar').addEventListener('input', () => pintarFichas());
$('nfc-ayuda').textContent = hayNFC
  ? 'Este celular puede grabar chips: tocá «Grabar en el chip» y apoyá la pulsera en la parte de atrás del teléfono.'
  : 'Para grabar el chip desde acá, abrí este panel en un celular Android con Chrome. Con NFC Tools, agregá el link como URL y los datos sin internet como Texto en la misma escritura.';


function conPedido(id) { return pedidos.some(p => p.fichaId === id && p.estado !== 'cancelado'); }

function accionesDeLink(acciones, canvas, link, nombre) {
  let listo = false;
  const dibujar = () => { if (!listo && typeof qrcode === 'function') { dibujarQR(canvas, link); listo = true; } };
  canvas.setAttribute('aria-label', `QR de la ficha de ${nombre}`);
  if (hayNFC) acciones.append(boton('Grabar en el chip', true, ev => grabarChip(link, ev.target)));
  for (const [etiqueta, valor] of [['Copiar link del chip', link], ['Copiar texto sin internet', textoDelChip(link)]]) {
    acciones.append(boton(etiqueta, false, async ev => {
      const b = ev.currentTarget;
      try { await navigator.clipboard.writeText(valor); b.textContent = '¡Copiado!'; }
      catch { b.textContent = 'No se pudo copiar'; }
      setTimeout(() => { b.textContent = etiqueta; }, 1800);
    }));
  }
  acciones.append(boton('Descargar QR', false, () => {
    dibujar();
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `qr-saferide-${nombre.replace(/\s+/g, '-').toLowerCase()}.png`;
    a.click();
  }));
  return dibujar;
}
// Dibuja el QR cuando se abre el desplegable que lo contiene.
function alAbrir(details, dibujar) {
  details.addEventListener('toggle', () => { if (details.open) dibujar(); });
}

const simple = t => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function pintarFichas() {
  const q = simple($('buscar').value.trim());
  const visibles = fichas.filter(f => {
    if (q && !simple(f.datos.nombre).includes(q) && !f.id.toLowerCase().startsWith(q)) return false;
    if (filtroFichas === 'sin') return !conPedido(f.id);
    if (filtroFichas === 'con') return conPedido(f.id);
    if (filtroFichas === 'revisar') return fichaVieja(f.datos);
    return true;
  });
  const sin = fichas.filter(f => !conPedido(f.id)).length;
  $('total-fichas').textContent = `${fichas.length} EN TOTAL · ${sin} SIN PEDIDO`;
  $('vacio-fichas').hidden = visibles.length > 0;
  const nodos = visibles.map(f => reusar(cacheFichas, f.id,
    firmaDe(f.datos, conPedido(f.id), esNuevo(f.datos.actualizado)), () => tarjetaFicha(f)));
  ponerEnLista($('lista-fichas'), nodos, cacheFichas, new Set(visibles.map(f => f.id)));
}

function tarjetaFicha(f) {
  const d = f.datos;
  const art = document.createElement('article');
  art.className = 'pedido';
  const izq = document.createElement('div');
  const h = document.createElement('h3'); h.textContent = d.nombre;
  const meta = document.createElement('p'); meta.className = 'meta';
  const cuando = fechaDeFicha(d);
  meta.textContent = `Ficha ${f.id.slice(0, 6).toUpperCase()}${cuando ? ' · actualizada el ' + cuando.toLocaleDateString('es-AR') : ''}`;
  const chip = document.createElement('span');
  const tiene = conPedido(f.id);
  chip.className = 'chip-estado'; chip.dataset.e = tiene ? 'con' : 'sin';
  chip.textContent = tiene ? 'CON PEDIDO' : 'SIN PEDIDO';
  izq.append(h, meta, chip);
  if (esNuevo(d.actualizado)) izq.append(chipNuevo());
  if (fichaVieja(d)) {
    const r = document.createElement('span');
    r.className = 'chip-estado'; r.dataset.e = 'revisar'; r.textContent = 'MÁS DE UN AÑO';
    izq.append(r);
  }
  const dl = document.createElement('dl');
  fila(dl, 'Grupo', d.g);
  fila(dl, 'Alergias', d.a);
  fila(dl, 'Contacto', [d.cn, d.ct].filter(Boolean).join(' · '));
  fila(dl, 'Localidad', d.l);
  const link = linkDeFicha(f.id, d);
  izq.append(dl);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 480;
  const acciones = document.createElement('div');
  acciones.className = 'hero-actions';
  const dibujar = accionesDeLink(acciones, canvas, link, d.nombre);
  const mas = document.createElement('details');
  alAbrir(mas, dibujar);
  const sum = document.createElement('summary'); sum.textContent = 'QR y chip de esta ficha';
  const qr = document.createElement('div'); qr.className = 'qr-paso';
  qr.append(canvas, acciones);
  const tam = document.createElement('p'); tam.className = 'tam'; tam.textContent = medidaDelChip(link);
  mas.append(sum, qr, tam);
  art.className = 'pedido2';
  art.append(izq, mas);
  return art;
}

function chipNuevo() {
  const c = document.createElement('span');
  c.className = 'chip-estado'; c.dataset.e = 'novedad'; c.textContent = 'NUEVO DESDE TU ÚLTIMA VISITA';
  return c;
}

function resumen() {
  const de = (...es) => pedidos.filter(p => es.includes(p.estado));
  const plata = ps => `$${ps.reduce((t, p) => t + totalDe(p), 0).toLocaleString('es-AR')}`;
  const datos = [['Por grabar', de('nuevo').length], ['Por entregar', de('grabado').length], ['Por cobrar', plata(de('nuevo', 'grabado'))], ['Cobrado', plata(de('enviado'))]];
  $('resumen').replaceChildren(...datos.map(([t, v]) => {
    const d = document.createElement('div');
    const b = document.createElement('b'); b.textContent = v;
    const s = document.createElement('span'); s.textContent = t;
    d.append(b, s); return d;
  }));
  $('total').textContent = `${pedidos.length} EN TOTAL`;
  const cuantos = { pendientes: de('nuevo', 'grabado').length, nuevo: de('nuevo').length, grabado: de('grabado').length, enviado: de('enviado').length, todos: pedidos.length };
  for (const b of document.querySelectorAll('[data-f]')) {
    b.dataset.nombre ||= b.textContent;
    b.textContent = `${b.dataset.nombre} · ${cuantos[b.dataset.f] ?? 0}`;
  }
}

function dibujarQR(canvas, texto) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (typeof qrcode !== 'function') return;
  const qr = qrcode(0, 'M'); qr.addData(texto); qr.make();
  const n = qr.getModuleCount(), celda = Math.floor(canvas.width / (n + 4));
  const borde = Math.floor((canvas.width - celda * n) / 2);
  ctx.fillStyle = '#0f2218';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(borde + c * celda, borde + r * celda, celda, celda);
}

function fila(dl, titulo, valor) {
  if (!valor) return;
  const d = document.createElement('div');
  const t = document.createElement('dt'); t.textContent = titulo;
  const v = document.createElement('dd'); v.textContent = valor;
  d.append(t, v); dl.append(d);
}

function boton(texto, primario, accion) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = texto;
  if (primario) b.className = 'hero-primary';
  b.addEventListener('click', accion);
  return b;
}

async function cambiarEstado(p, estado, pregunta, ev) {
  if (pregunta && !confirm(pregunta)) return;
  const art = ev?.currentTarget?.closest('article');
  const botones = art ? [...art.querySelectorAll('button')] : [];
  for (const b of botones) b.disabled = true;
  art?.querySelector('.error-estado')?.remove();
  try {
    await fs.updateDoc(fs.doc(db, 'pedidos', p.id), { estado, cambiado: fs.serverTimestamp() });
  } catch (e) {
    console.warn(e);
    if (art) {
      const error = parrafo('estado mal error-estado', e.code === 'permission-denied'
        ? 'NO SE PUDO GUARDAR: ESTA CUENTA NO TIENE PERMISO. SALÍ Y VOLVÉ A ENTRAR.'
        : 'NO SE PUDO GUARDAR EL CAMBIO. REVISÁ INTERNET Y PROBÁ DE NUEVO.');
      error.setAttribute('role', 'alert');
      art.append(error);
    }
  } finally {
    for (const b of botones) b.disabled = false;
  }
}

function haceCuanto(t) {
  if (!ms(t)) return '';
  const min = Math.max(1, Math.round((Date.now() - ms(t)) / 60000));
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} día${d > 1 ? 's' : ''}`;
}

// WhatsApp con números de Argentina: saca el +54, el 0 y el 15 si están, y arma 549 + 10 dígitos.
function whatsapp(tel) {
  let d = (tel || '').replace(/\D/g, '');
  if (d.startsWith('549')) d = d.slice(3); else if (d.startsWith('54')) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 12) for (const n of [4, 3, 2]) if (d.slice(n, n + 2) === '15') { d = d.slice(0, n) + d.slice(n + 2); break; }
  return d.length === 10 ? `https://wa.me/549${d}` : '';
}

function enlace(texto, href, primario) {
  const a = document.createElement('a');
  a.href = href; a.textContent = texto;
  a.className = 'boton' + (primario ? ' hero-primary' : '');
  if (/^https?:/.test(href)) { a.target = '_blank'; a.rel = 'noopener'; }
  return a;
}

function chico(texto, accion) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'linkboton'; b.textContent = texto;
  b.addEventListener('click', accion);
  return b;
}

function parrafo(clase, texto) {
  const el = document.createElement('p'); el.className = clase; el.textContent = texto; return el;
}

function pintar() {
  resumen();
  const visibles = pedidos.filter(p =>
    filtro === 'todos' ? true : filtro === 'pendientes' ? (p.estado === 'nuevo' || p.estado === 'grabado') : p.estado === filtro);
  $('vacio').hidden = visibles.length > 0;
  const nodos = visibles.map(p => {
    const { ficha, ...datos } = p;
    return reusar(cachePedidos, p.id, firmaDe(datos, ficha, esNuevo(p.creado), haceCuanto(p.creado), haceCuanto(p.cambiado)), () => tarjetaPedido(p));
  });
  ponerEnLista($('lista'), nodos, cachePedidos, new Set(visibles.map(p => p.id)));
}

function tarjetaPedido(p) {
  const e = p.envio || {};
  const total = `$${totalDe(p).toLocaleString('es-AR')}`;
  const cantidad = `${p.cantidad} pulsera${p.cantidad > 1 ? 's' : ''}`;
  const direccion = esRetiro(p) ? 'Retiro por el local' : [e.direccion, e.ciudad || 'Baradero'].filter(Boolean).join(', ');
  const art = document.createElement('article');
  art.className = 'pedido2'; art.dataset.estado = p.estado;

  // Cabeza: quién, cuántas, cuándo y dónde
  const cabeza = document.createElement('div'); cabeza.className = 'cabeza';
  const h = document.createElement('h3'); h.textContent = `${p.nombreFicha} · ${cantidad}`;
  const chip = document.createElement('span');
  chip.className = 'chip-estado'; chip.dataset.e = p.estado; chip.textContent = ESTADOS[p.estado] || p.estado;
  cabeza.append(h, chip);
  if (esNuevo(p.creado)) cabeza.append(chipNuevo());
  art.append(cabeza, parrafo('meta', `${haceCuanto(p.creado)} · ${direccion} · ${total}`));

  // Avisos
  if (!p.ficha) art.append(parrafo('aviso', 'El cliente borró la ficha: no se puede grabar. Escribile antes de seguir.'));
  else if ((p.estado === 'grabado' || p.estado === 'enviado') && ms(p.ficha.actualizado) > ms(p.cambiado)) {
    art.append(parrafo('aviso', `La ficha cambió después de ${p.estado === 'grabado' ? 'grabar' : 'entregar'} la pulsera. Si cambió el grupo, las alergias o el contacto, hay que volver a grabar el chip.`));
  } else if (fichaVieja(p.ficha)) {
    art.append(parrafo('aviso', `La ficha no se actualiza desde el ${fechaDeFicha(p.ficha).toLocaleDateString('es-AR')}. Pedile al cliente que revise sus datos.`));
  }

  // El paso que sigue
  const paso = document.createElement('div'); paso.className = 'paso';
  const acciones = document.createElement('div'); acciones.className = 'hero-actions';
  const link = p.ficha ? linkDeFicha(p.fichaId, p.ficha) : '';
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 480;
  const herramientas = document.createElement('div'); herramientas.className = 'hero-actions';
  const dibujar = p.ficha ? accionesDeLink(herramientas, canvas, link, p.nombreFicha) : () => {};
  const contacto = [];
  if (e.telefono) contacto.push(enlace('Llamar', `tel:${e.telefono.replace(/[^\d+]/g, '')}`));
  const wa = whatsapp(e.telefono);
  if (wa) contacto.push(enlace('WhatsApp', wa));
  if (!esRetiro(p) && e.direccion) contacto.push(enlace('Ver en el mapa', `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${e.direccion}, ${e.ciudad || 'Baradero'}, Buenos Aires`)}`));
  const pie = document.createElement('div'); pie.className = 'pie';

  if (p.estado === 'nuevo') {
    paso.append(parrafo('paso-tit', 'Paso 1 · Grabar la pulsera'),
      parrafo('paso-txt', `Grabá el chip${hayNFC ? ' con el botón' : ' (en un Android con Chrome, o con NFC Tools)'}, pegá el QR en la tapa y probá las dos lecturas con un celular.`));
    if (p.ficha) {
      const qr = document.createElement('div'); qr.className = 'qr-paso';
      qr.append(canvas, herramientas);
      paso.append(qr);
      dibujar(); // este QR está a la vista: es el paso que sigue
      acciones.append(boton('Listo: quedó grabada', true, ev => cambiarEstado(p, 'grabado', '', ev)));
    }
    pie.append(chico('Cancelar pedido', ev => cambiarEstado(p, 'cancelado', `¿Cancelar el pedido de ${p.nombreFicha}? Se puede volver a activar después.`, ev)));
  } else if (p.estado === 'grabado') {
    paso.append(parrafo('paso-tit', `Paso 2 · Entregar y cobrar ${total}`),
      parrafo('paso-txt', `${direccion}${e.referencia ? ' · ' + e.referencia : ''}. Recibe ${e.nombre || p.nombreFicha}${e.telefono ? ' · ' + e.telefono : ''}.${p.nota ? ' Nota: ' + p.nota : ''}`));
    acciones.append(...contacto, boton('Entregada y cobrada', true, ev => cambiarEstado(p, 'enviado', `¿Entregaste ${(p.cantidad || 1) > 1 ? `las ${p.cantidad} pulseras` : 'la pulsera'} a ${e.nombre || p.nombreFicha} y cobraste ${total}?`, ev)));
    pie.append(chico('Volver a «por grabar»', ev => cambiarEstado(p, 'nuevo', '¿Volver este pedido a «por grabar»?', ev)));
  } else if (p.estado === 'enviado') {
    paso.append(parrafo('paso-tit', 'Entregada'), parrafo('paso-txt', `Se entregó ${haceCuanto(p.cambiado)} y se cobraron ${total}.`));
    pie.append(chico('Deshacer: no se entregó', ev => cambiarEstado(p, 'grabado', '¿Volver este pedido a «por entregar»?', ev)));
  } else {
    paso.append(parrafo('paso-tit', 'Pedido cancelado'));
    pie.append(chico('Volver a activarlo', ev => cambiarEstado(p, 'nuevo', '¿Volver a activar este pedido?', ev)));
  }
  if (acciones.childElementCount) paso.append(acciones);
  art.append(paso);

  // Todo lo demás, a mano pero plegado
  const mas = document.createElement('details');
  const sum = document.createElement('summary'); sum.textContent = 'Ver datos del pedido y de la ficha';
  const dl = document.createElement('dl');
  fila(dl, 'Recibe', e.nombre);
  fila(dl, 'Teléfono', e.telefono);
  fila(dl, 'Dirección', esRetiro(p) ? 'Retiro por el local' : [e.direccion, e.ciudad].filter(Boolean).join(', '));
  fila(dl, 'Referencia', e.referencia);
  fila(dl, 'Nota', p.nota);
  fila(dl, 'Mail', p.email);
  fila(dl, 'Total', `${total} (${cantidad}${esRetiro(p) ? '' : ` + envío $${precios(p).ENVIO.toLocaleString('es-AR')}`})`);
  fila(dl, 'Pedido', `${p.id.slice(0, 6).toUpperCase()} · ${p.creado?.toDate?.().toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) || ''}`);
  if (p.ficha) {
    fila(dl, 'Grupo', p.ficha.g);
    fila(dl, 'Alergias', p.ficha.a);
    fila(dl, 'Contacto', [p.ficha.cn, p.ficha.ct].filter(Boolean).join(' · '));
    fila(dl, 'Chip', medidaDelChip(link));
  }
  mas.append(sum, dl);
  if (p.ficha && p.estado !== 'nuevo') {
    const qr = document.createElement('div'); qr.className = 'qr-paso';
    qr.append(canvas, herramientas);
    mas.append(qr);
    alAbrir(mas, dibujar);
  }
  art.append(mas);
  if (pie.childElementCount) art.append(pie);
  return art;
}
