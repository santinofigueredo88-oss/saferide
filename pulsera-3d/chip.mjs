// Lo que entra en una NTAG215 (la etiqueta que usamos): 504 bytes de memoria, unos 496 útiles.
const CAPACIDAD = 496;
const bytes = s => new TextEncoder().encode(s).length;
const registro = n => n + (n < 256 ? 4 : 7);
const uriDe = link => new URL(link).href.replace(/^https?:\/\//, '');
// NDEF URI (prefijo comprimido), texto UTF-8 con idioma «es» y envoltorio Type 2.
function totalDelChip(link, texto) {
  const ndef = registro(1 + bytes(uriDe(link))) + registro(3 + bytes(texto));
  return ndef + (ndef < 255 ? 3 : 5);
}
function armarTexto(link) {
  const campos = new URLSearchParams(new URL(link).hash.slice(1));
  const etiquetas = { n: 'Nombre', g: 'Grupo', a: 'Alergias', cn: 'Contacto', ct: 'Tel.' };
  return Object.entries(etiquetas).filter(([k]) => campos.get(k)).map(([k, etiqueta]) => [k, etiqueta, campos.get(k)]);
}
const unir = filas => filas.map(([, etiqueta, valor]) => etiqueta + ': ' + valor).join('\n');

// Si la ficha tiene datos muy largos, recorta el nombre, las alergias y el contacto del texto para que todo
// entre en una NTAG215. El link va siempre completo, y la ficha muestra los datos enteros.
export function textoDelChip(link) {
  const filas = armarTexto(link);
  let texto = unir(filas);
  const recortables = filas.filter(([k]) => k === 'a' || k === 'n' || k === 'cn');
  while (totalDelChip(link, texto) > CAPACIDAD && recortables.some(f => [...f[2]].length > 7)) {
    const f = recortables.reduce((x, y) => bytes(y[2]) > bytes(x[2]) ? y : x);
    const letras = [...f[2].replace(/…$/, '')];
    f[2] = letras.slice(0, letras.length - 1).join('').trimEnd() + '…';
    texto = unir(filas);
  }
  return texto;
}

export function mensajeDelChip(link) {
  return { records: [
    { recordType: 'url', data: link },
    { recordType: 'text', lang: 'es', encoding: 'utf-8', data: textoDelChip(link) },
  ].filter(r => r.recordType === 'url' || totalDelChip(link, r.data) <= CAPACIDAD) };
}

export function medidaDelChip(link) {
  const texto = textoDelChip(link);
  const total = totalDelChip(link, texto);
  const recortado = texto !== unir(armarTexto(link)) ? ' El texto sin internet se acortó para que entre; la ficha muestra todo.' : '';
  const chip = total <= 144 ? 'NTAG213' : total <= CAPACIDAD ? 'NTAG215' : total <= 872 ? 'NTAG216' : '';
  return chip ? `URL y texto: aprox. ${total} bytes. Usá un ${chip} o mayor.${recortado}`
    : `URL y texto: aprox. ${total} bytes. Supera la capacidad de un NTAG216.`;
}

export async function grabarChip(link, boton) {
  const etiqueta = boton.textContent;
  boton.disabled = true;
  boton.textContent = 'Acercá la pulsera al celular…';
  try {
    await new NDEFReader().write(mensajeDelChip(link));
    boton.textContent = 'URL y texto grabados';
  } catch (e) {
    boton.textContent = e.name === 'NotAllowedError' ? 'Falta permiso de NFC' : 'Falló la grabación. Revisá el espacio y que el chip permita escritura.';
  } finally {
    setTimeout(() => { boton.disabled = false; boton.textContent = etiqueta; }, 4000);
  }
}
