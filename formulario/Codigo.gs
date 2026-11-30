/**
 * CALIFICA TU SITIO: formulario de Google conectado al flujo de GitHub.
 *
 * Qué hace este script (vive en tu cuenta de Google, en script.google.com):
 *   1. instalar()            crea el formulario (liga, nombre, correo), una hoja "Registro" y los disparadores.
 *   2. alEnviar(e)           corre solo cada vez que alguien envía el formulario: revisa los límites y le pide
 *                            a GitHub que califique el sitio (lanza el flujo "Calificar sitio").
 *   3. revisarPendientes()   corre solo cada minuto mientras haya solicitudes en proceso: cuando GitHub termina,
 *                            descarga el resultado y le manda el correo con el PDF adjunto, desde tu Gmail.
 *
 * El correo de la persona nunca se manda a GitHub: se queda en tu hoja de Google.
 *
 * Para instalarlo sigue formulario/README.md. En corto:
 *   a) Engrane "Configuración del proyecto" → "Propiedades de la secuencia de comandos" → agrega TOKEN_GITHUB
 *      con tu llave de GitHub (permiso "Actions: lectura y escritura", solo sobre este repositorio).
 *   b) Elige la función "instalar" y dale Ejecutar. Acepta los permisos.
 *   c) Abre el registro de ejecución: ahí sale la liga del formulario para compartir.
 */

const CONFIG = {
  REPO: 'Ivenaccip/calificando_hack', // dueño/repositorio donde vive el flujo
  FLUJO: 'calificar.yml',
  LIMITE_POR_CORREO: 3, // calificaciones por persona (por correo)
  LIMITE_DIARIO: 50, // calificaciones en las últimas 24 horas, entre todos
  MINUTOS_MAXIMOS: 20, // si GitHub no contesta en este tiempo, se avisa a la persona
  REMITENTE: 'Calificador SEO + AEO',
  TITULO_FORMULARIO: 'Califica tu sitio · Hackathon Hostinger',
};

const PREGUNTAS = { LIGA: 'Liga de tu sitio', NOMBRE: 'Tu nombre', CORREO: 'Tu correo' };
const COLUMNAS = ['Fecha', 'Nombre', 'Correo', 'Liga', 'Estado', 'SEO', 'AEO', 'Total', 'Id'];
const COL = { FECHA: 1, NOMBRE: 2, CORREO: 3, LIGA: 4, ESTADO: 5, SEO: 6, AEO: 7, TOTAL: 8, ID: 9 };
// Estados que gastan cupo. Lo que no se calificó (liga inválida, sitio que no abre, errores) no cuenta.
const ESTADOS_QUE_CUENTAN = ['en proceso', 'calificado'];

/* ============================== instalación ============================== */

/** Corre esto UNA vez (y otra vez si cambias algo): crea el formulario, la hoja y los disparadores. */
function instalar() {
  const props = PropertiesService.getScriptProperties();
  comprobarGitHub_();

  let form = null;
  if (props.getProperty('FORM_ID')) { try { form = FormApp.openById(props.getProperty('FORM_ID')); } catch (e) { form = null; } }
  if (!form) {
    form = FormApp.create(CONFIG.TITULO_FORMULARIO);
    form.setDescription(
      'Cinco agentes revisan tu sitio con los 20 criterios de la rúbrica SEO + AEO (40 puntos) y te mandan por correo '
      + 'tu calificación y un PDF con lo que falla y cómo arreglarlo. Tarda unos 5 minutos. '
      + 'Puedes calificar tu sitio hasta ' + CONFIG.LIMITE_POR_CORREO + ' veces.');
    form.addTextItem().setTitle(PREGUNTAS.LIGA).setHelpText('La dirección completa, por ejemplo https://tusitio.com').setRequired(true);
    form.addTextItem().setTitle(PREGUNTAS.NOMBRE).setHelpText('Opcional. Sale en la portada de tu PDF.').setRequired(false);
    form.addTextItem().setTitle(PREGUNTAS.CORREO).setHelpText('Aquí te llega tu calificación.').setRequired(true)
      .setValidation(FormApp.createTextValidation().setHelpText('Escribe un correo válido.').requireTextIsEmail().build());
    form.setConfirmationMessage('¡Recibido! En unos 5 minutos te llega tu calificación al correo que escribiste. Si no la ves, revisa tu carpeta de spam.');
    props.setProperty('FORM_ID', form.getId());
  }

  const hoja = hojaRegistro_(true);
  try { form.setDestination(FormApp.DestinationType.SPREADSHEET, hoja.getParent().getId()); } catch (e) { /* ya estaba ligado */ }

  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'alEnviar') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('alEnviar').forForm(form).onFormSubmit().create();

  const resumen = [
    'LISTO. Comparte esta liga con los participantes:',
    '  ' + form.getPublishedUrl(),
    'Para editar el formulario: ' + form.getEditUrl(),
    'Registro de solicitudes y calificaciones: ' + hoja.getParent().getUrl(),
    'Límites: ' + CONFIG.LIMITE_POR_CORREO + ' por correo y ' + CONFIG.LIMITE_DIARIO + ' al día.',
  ].join('\n');
  Logger.log(resumen);
  return resumen;
}

/** Revisa que la llave de GitHub exista y sirva para este repositorio. */
function comprobarGitHub_() {
  if (!PropertiesService.getScriptProperties().getProperty('TOKEN_GITHUB')) {
    throw new Error('Falta la llave de GitHub. Ve al engrane "Configuración del proyecto" → "Propiedades de la secuencia de comandos" y agrega TOKEN_GITHUB.');
  }
  const flujo = github_('get', '/repos/' + CONFIG.REPO + '/actions/workflows/' + CONFIG.FLUJO);
  if (flujo.codigo === 401) throw new Error('GitHub no reconoce la llave TOKEN_GITHUB (¿venció o está mal copiada?).');
  if (flujo.codigo !== 200) throw new Error('La llave no puede ver el flujo ' + CONFIG.FLUJO + ' en ' + CONFIG.REPO + ' (GitHub respondió ' + flujo.codigo + '). Revisa que tenga permiso de Actions sobre ese repositorio.');
  return true;
}

/** Para comprobar la conexión sin instalar nada. */
function probarConexion() {
  comprobarGitHub_();
  const texto = 'Conexión con GitHub: correcta. Rama principal: ' + ramaPrincipal_();
  Logger.log(texto);
  return texto;
}

/* ========================= al enviar el formulario ========================= */

function alEnviar(e) {
  const datos = leerRespuesta_(e);
  if (!datos.correo || !datos.liga) return;
  const candado = LockService.getScriptLock();
  candado.waitLock(30000);
  try {
    const hoja = hojaRegistro_(true);
    const uso = contarUso_(hoja, datos.correo);
    if (uso.delCorreo >= CONFIG.LIMITE_POR_CORREO) {
      registrar_(hoja, datos, 'límite por persona', '');
      enviarAviso_(datos, 'Ya usaste tus calificaciones',
        'Cada participante puede calificar su sitio hasta ' + CONFIG.LIMITE_POR_CORREO + ' veces, y este correo ya llegó a ese número. Si necesitas una más, escríbele a un organizador.');
      return;
    }
    if (uso.delDia >= CONFIG.LIMITE_DIARIO) {
      registrar_(hoja, datos, 'cupo del día', '');
      enviarAviso_(datos, 'Se llenó el cupo de hoy',
        'Hoy ya se calificaron muchos sitios y se alcanzó el tope del día. Vuelve a llenar el formulario mañana; esta solicitud no cuenta para tu límite.');
      return;
    }
    const id = 'f-' + Utilities.getUuid();
    const lanzado = github_('post', '/repos/' + CONFIG.REPO + '/actions/workflows/' + CONFIG.FLUJO + '/dispatches',
      { ref: ramaPrincipal_(), inputs: { url: datos.liga, nombre: datos.nombre, solicitud: id } });
    if (lanzado.codigo !== 204 && lanzado.codigo !== 200) {
      registrar_(hoja, datos, 'error al lanzar (' + lanzado.codigo + ')', '');
      enviarAviso_(datos, 'Tuvimos un problema al calificar tu sitio',
        'No es por tu sitio: no pudimos iniciar la calificación. Vuelve a llenar el formulario en unos minutos; esta solicitud no cuenta para tu límite.');
      return;
    }
    registrar_(hoja, datos, 'en proceso', id);
    const pendientes = leerPendientes_();
    pendientes.push({ id: id, correo: datos.correo, nombre: datos.nombre, liga: datos.liga, creado: Date.now() });
    guardarPendientes_(pendientes);
    asegurarRevision_();
  } finally {
    candado.releaseLock();
  }
}

function leerRespuesta_(e) {
  const datos = { liga: '', nombre: '', correo: '' };
  const respuestas = e && e.response ? e.response.getItemResponses() : [];
  respuestas.forEach(function (r) {
    const titulo = r.getItem().getTitle();
    const valor = String(r.getResponse() || '').replace(/\s+/g, ' ').trim();
    if (titulo === PREGUNTAS.LIGA) datos.liga = valor.slice(0, 300);
    if (titulo === PREGUNTAS.NOMBRE) datos.nombre = valor.slice(0, 80);
    if (titulo === PREGUNTAS.CORREO) datos.correo = valor.toLowerCase().slice(0, 200);
  });
  return datos;
}

/* ====================== recoger resultados y mandar correo ====================== */

function revisarPendientes() {
  const candado = LockService.getScriptLock();
  if (!candado.tryLock(5000)) return; // otra revisión sigue corriendo
  try {
    // Sin cuota de correo por hoy: se espera a que Google la renueve (los resultados se guardan 3 días en GitHub).
    if (MailApp.getRemainingDailyQuota() < 1) { console.error('Sin cuota de correo: las solicitudes pendientes esperan.'); return; }
    const pendientes = leerPendientes_();
    const hoja = pendientes.length ? hojaRegistro_(true) : null;
    let quedan = pendientes.slice();
    pendientes.forEach(function (p) {
      const vencio = Date.now() - p.creado > CONFIG.MINUTOS_MAXIMOS * 60000;
      let terminado = false;
      try {
        const resultado = buscarResultado_(p.id);
        if (resultado) {
          const estado = resultado.estado;
          // Primero se anota (para calcular bien cuántas le quedan) y luego se manda el correo.
          actualizarRegistro_(hoja, p.id, estado.estado === 'calificado' ? 'calificado' : nombreEstado_(estado.estado), estado);
          enviarResultado_(p, resultado, hoja);
          terminado = true;
        } else if (vencio) {
          actualizarRegistro_(hoja, p.id, 'sin respuesta', null);
          enviarAviso_(p, 'Tuvimos un problema al calificar tu sitio',
            'La calificación tardó más de lo normal y no pudimos terminarla. Vuelve a llenar el formulario; esta solicitud no cuenta para tu límite.');
          terminado = true;
        }
      } catch (err) {
        console.error('Solicitud ' + p.id + ': ' + err);
        if (vencio) { actualizarRegistro_(hoja, p.id, 'error', null); terminado = true; }
      }
      if (terminado) {
        quedan = quedan.filter(function (x) { return x.id !== p.id; });
        guardarPendientes_(quedan); // se guarda en cada vuelta para no mandar dos veces el mismo correo
      }
    });
    if (!quedan.length) quitarRevision_();
  } finally {
    candado.releaseLock();
  }
}

/** Busca en GitHub el resultado de una solicitud. Devuelve null si todavía no está. */
function buscarResultado_(id) {
  const lista = github_('get', '/repos/' + CONFIG.REPO + '/actions/artifacts?per_page=5&name=' + encodeURIComponent('resultado-' + id));
  if (lista.codigo !== 200 || !lista.json || !lista.json.artifacts || !lista.json.artifacts.length) return null;
  const artefacto = lista.json.artifacts[0];
  if (artefacto.expired) return null;
  // GitHub contesta con una redirección hacia el archivo. Se sigue a mano para no mandarle la llave a otro servidor.
  const paso1 = UrlFetchApp.fetch(artefacto.archive_download_url, { headers: cabeceras_(), followRedirects: false, muteHttpExceptions: true });
  let zip;
  if (paso1.getResponseCode() === 200) {
    zip = paso1.getBlob();
  } else if (paso1.getResponseCode() === 301 || paso1.getResponseCode() === 302) {
    const cabeceras = paso1.getHeaders();
    const destino = cabeceras.Location || cabeceras.location;
    const paso2 = UrlFetchApp.fetch(destino, { muteHttpExceptions: true });
    if (paso2.getResponseCode() !== 200) throw new Error('No se pudo descargar el resultado (' + paso2.getResponseCode() + ')');
    zip = paso2.getBlob();
  } else {
    throw new Error('GitHub no dejó descargar el resultado (' + paso1.getResponseCode() + ')');
  }
  zip.setContentType('application/zip');
  let estado = null;
  let pdf = null;
  Utilities.unzip(zip).forEach(function (archivo) {
    const nombre = archivo.getName();
    if (/estado\.json$/.test(nombre)) estado = JSON.parse(archivo.getDataAsString('UTF-8'));
    else if (/\.pdf$/i.test(nombre)) pdf = archivo;
  });
  if (!estado) throw new Error('El resultado no trae estado.json');
  return { estado: estado, pdf: pdf };
}

function nombreEstado_(estado) {
  return { 'no-abre': 'el sitio no abrió', invalida: 'liga inválida', error: 'error' }[estado] || 'error';
}

/* ================================= correos ================================= */

function esc_(t) {
  return String(t === null || t === undefined ? '' : t).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function plantilla_(titulo, cuerpoHtml) {
  return '<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#101426;font-size:15px;line-height:1.5">'
    + '<p style="margin:0 0 6px;color:#5a31d6;font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase">Hackathon Hostinger · Rúbrica SEO + AEO</p>'
    + '<h1 style="margin:0 0 16px;font-size:24px;line-height:1.2">' + esc_(titulo) + '</h1>'
    + cuerpoHtml
    + '<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #dfe2ee;color:#5b6280;font-size:12px">Calificación automática. La velocidad se mide desde un servidor y puede variar entre mediciones. No se miden backlinks, autoridad de dominio ni posición en Google.</p>'
    + '</div>';
}

function saludo_(nombre) {
  return '<p style="margin:0 0 12px">Hola' + (nombre ? ' ' + esc_(nombre) : '') + ':</p>';
}

function enviarAviso_(persona, titulo, texto) {
  if (MailApp.getRemainingDailyQuota() < 1) { console.error('Sin cuota de correo para avisar a ' + persona.correo); return; }
  MailApp.sendEmail({
    to: persona.correo,
    name: CONFIG.REMITENTE,
    subject: titulo,
    body: 'Hola' + (persona.nombre ? ' ' + persona.nombre : '') + ':\n\n' + texto + '\n\nSitio: ' + persona.liga,
    htmlBody: plantilla_(titulo, saludo_(persona.nombre) + '<p style="margin:0 0 12px">' + esc_(texto) + '</p><p style="margin:0;color:#5b6280">Sitio: ' + esc_(persona.liga) + '</p>'),
  });
}

function enviarResultado_(persona, resultado, hoja) {
  const e = resultado.estado;
  if (e.estado !== 'calificado') {
    const titulos = { 'no-abre': 'No pudimos abrir tu sitio', invalida: 'No pudimos usar la liga que enviaste', error: 'Tuvimos un problema al calificar tu sitio' };
    const textos = {
      'no-abre': 'Intentamos abrir tu sitio y no respondió. ' + (e.motivo || '') + ' Revisa que la liga abra en un navegador y vuelve a llenar el formulario; esta solicitud no cuenta para tu límite.',
      invalida: (e.motivo || 'La liga no tiene un formato válido.') + ' Vuelve a llenar el formulario con la dirección completa, por ejemplo https://tusitio.com. Esta solicitud no cuenta para tu límite.',
      error: 'No es por tu sitio: el proceso tuvo un error. Vuelve a llenar el formulario en unos minutos; esta solicitud no cuenta para tu límite.',
    };
    enviarAviso_(persona, titulos[e.estado] || titulos.error, textos[e.estado] || textos.error);
    return;
  }
  if (MailApp.getRemainingDailyQuota() < 1) throw new Error('Sin cuota de correo por hoy');

  const caja = function (etiqueta, valor, maximo, oscuro) {
    return '<td style="padding:12px 14px;border:1px solid ' + (oscuro ? '#101426' : '#dfe2ee') + ';border-radius:8px;background:' + (oscuro ? '#101426' : '#ffffff') + ';color:' + (oscuro ? '#ffffff' : '#101426') + '">'
      + '<div style="font-size:11px;font-weight:bold;letter-spacing:1.2px;opacity:.75">' + etiqueta + '</div>'
      + '<div style="font-size:28px;font-weight:bold;line-height:1.1">' + esc_(valor) + '<span style="font-size:14px;font-weight:normal;opacity:.75"> / ' + esc_(maximo) + '</span></div></td>';
  };
  let html = saludo_(persona.nombre)
    + '<p style="margin:0 0 14px">Esta es la calificación de <b>' + esc_(e.sitio || e.url) + '</b>:</p>'
    + '<table role="presentation" cellspacing="8" cellpadding="0" style="width:100%;border-collapse:separate;margin:0 -8px 8px"><tr>'
    + caja('SEO', e.seo, 20, false) + caja('AEO', e.aeo, 20, false) + caja('TOTAL', e.total, e.maximo, true) + '</tr></table>';
  if (e.sinEvaluar && e.sinEvaluar.length) {
    html += '<p style="margin:0 0 12px;color:#b45309">Quedaron sin evaluar: ' + esc_(e.sinEvaluar.join(', ')) + '. El total suma solo lo evaluado.</p>';
  }
  if (e.primero && e.primero.length) {
    html += '<h2 style="margin:18px 0 8px;font-size:17px">Lo primero que arreglaría</h2><ol style="margin:0;padding-left:20px">';
    e.primero.forEach(function (p) {
      html += '<li style="margin-bottom:10px"><b>' + esc_(p.criterio) + '</b> (' + esc_(p.puntaje) + '/2)<br>' + esc_(p.mejora) + '</li>';
    });
    html += '</ol>';
  } else {
    html += '<p style="margin:12px 0">Cumples todos los criterios evaluados. ¡Felicidades!</p>';
  }
  html += '<p style="margin:16px 0 0">' + (resultado.pdf ? 'En el <b>PDF adjunto</b> viene el detalle de los 20 criterios y cómo corregir cada punto.' : 'No pudimos adjuntar el PDF esta vez.') + '</p>';
  const restantes = CONFIG.LIMITE_POR_CORREO - contarUso_(hoja, persona.correo).delCorreo;
  html += '<p style="margin:10px 0 0;color:#5b6280">' + (restantes > 0
    ? '¿Hiciste cambios? Vuelve a llenar el formulario para medir de nuevo: te ' + (restantes === 1 ? 'queda 1 calificación' : 'quedan ' + restantes + ' calificaciones') + '.'
    : 'Esta fue tu última calificación disponible.') + '</p>';

  const mensaje = {
    to: persona.correo,
    name: CONFIG.REMITENTE,
    subject: 'Tu calificación: ' + e.total + '/' + e.maximo + ' · ' + (e.sitio || 'tu sitio'),
    body: 'Hola' + (persona.nombre ? ' ' + persona.nombre : '') + ':\n\nTu sitio ' + (e.sitio || e.url) + ' obtuvo SEO ' + e.seo + '/20, AEO ' + e.aeo + '/20 y un total de ' + e.total + '/' + e.maximo + '.\nEn el PDF adjunto viene el detalle y cómo mejorar cada punto.',
    htmlBody: plantilla_('Tu calificación: ' + e.total + ' de ' + e.maximo, html),
  };
  if (resultado.pdf) {
    const nombrePdf = 'calificacion-' + String(e.sitio || 'sitio').replace(/[^a-z0-9.-]/gi, '-') + '.pdf';
    mensaje.attachments = [resultado.pdf.setName(nombrePdf)];
  }
  MailApp.sendEmail(mensaje);
}

/* ============================== hoja de registro ============================== */

function hojaRegistro_(crear) {
  const props = PropertiesService.getScriptProperties();
  let libro = null;
  if (props.getProperty('HOJA_ID')) { try { libro = SpreadsheetApp.openById(props.getProperty('HOJA_ID')); } catch (e) { libro = null; } }
  if (!libro) {
    if (!crear) return null;
    libro = SpreadsheetApp.create('Calificaciones del formulario');
    props.setProperty('HOJA_ID', libro.getId());
  }
  let hoja = libro.getSheetByName('Registro');
  if (!hoja) {
    hoja = libro.getSheets()[0];
    hoja.setName('Registro');
    hoja.appendRow(COLUMNAS);
    hoja.setFrozenRows(1);
  }
  return hoja;
}

function registrar_(hoja, datos, estado, id) {
  hoja.appendRow([new Date(), datos.nombre, datos.correo, datos.liga, estado, '', '', '', id]);
}

function actualizarRegistro_(hoja, id, estadoTexto, estado) {
  if (!hoja || !id) return;
  const celda = hoja.createTextFinder(id).matchEntireCell(true).findNext();
  if (!celda) return;
  const fila = celda.getRow();
  hoja.getRange(fila, COL.ESTADO).setValue(estadoTexto);
  if (estado && estado.estado === 'calificado') {
    hoja.getRange(fila, COL.SEO, 1, 3).setValues([[estado.seo, estado.aeo, estado.total]]);
  }
}

/** Cuántas solicitudes que gastan cupo lleva este correo, y cuántas hay entre todos en las últimas 24 horas. */
function contarUso_(hoja, correo) {
  const filas = hoja.getDataRange().getValues().slice(1);
  const hace24h = Date.now() - 24 * 3600 * 1000;
  let delCorreo = 0;
  let delDia = 0;
  filas.forEach(function (f) {
    if (ESTADOS_QUE_CUENTAN.indexOf(String(f[COL.ESTADO - 1])) < 0) return;
    if (String(f[COL.CORREO - 1]).toLowerCase() === String(correo).toLowerCase()) delCorreo += 1;
    const fecha = f[COL.FECHA - 1] instanceof Date ? f[COL.FECHA - 1].getTime() : new Date(f[COL.FECHA - 1]).getTime();
    if (fecha >= hace24h) delDia += 1;
  });
  return { delCorreo: delCorreo, delDia: delDia };
}

/* ============================ pendientes y disparadores ============================ */

function leerPendientes_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('PENDIENTES') || '[]'); } catch (e) { return []; }
}

function guardarPendientes_(lista) {
  PropertiesService.getScriptProperties().setProperty('PENDIENTES', JSON.stringify(lista));
}

/** El revisor de cada minuto solo existe mientras hay solicitudes en proceso. */
function asegurarRevision_() {
  const existe = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'revisarPendientes'; });
  if (!existe) ScriptApp.newTrigger('revisarPendientes').timeBased().everyMinutes(1).create();
}

function quitarRevision_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'revisarPendientes') ScriptApp.deleteTrigger(t); });
}

/* ================================== GitHub ================================== */

function cabeceras_() {
  return {
    Authorization: 'Bearer ' + PropertiesService.getScriptProperties().getProperty('TOKEN_GITHUB'),
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function github_(metodo, ruta, cuerpo) {
  const opciones = { method: metodo, headers: cabeceras_(), muteHttpExceptions: true };
  if (cuerpo) { opciones.contentType = 'application/json'; opciones.payload = JSON.stringify(cuerpo); }
  const r = UrlFetchApp.fetch('https://api.github.com' + ruta, opciones);
  let json = null;
  try { json = JSON.parse(r.getContentText()); } catch (e) { json = null; }
  return { codigo: r.getResponseCode(), json: json };
}

function ramaPrincipal_() {
  const cache = CacheService.getScriptCache();
  const guardada = cache.get('RAMA');
  if (guardada) return guardada;
  const repo = github_('get', '/repos/' + CONFIG.REPO);
  const rama = (repo.json && repo.json.default_branch) || 'main';
  cache.put('RAMA', rama, 21600);
  return rama;
}
