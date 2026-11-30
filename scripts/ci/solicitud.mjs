#!/usr/bin/env node
// Lee una solicitud de calificación para GitHub Actions y valida la liga antes de gastar en agentes.
//
// Origen de los datos:
//   - Ejecución manual (workflow_dispatch): variables SOLICITUD_URL y SOLICITUD_NOMBRE.
//   - Issue del formulario: el cuerpo del issue en GITHUB_EVENT_PATH ("### Liga de tu sitio", "### Tu nombre…").
//
// Escribe en GITHUB_OUTPUT (o en la consola, si se corre a mano):
//   ok=true|false · url · nombre · motivo · numero (del issue)
//   estado = calificar | invalida | en-espera | limite | cupo     confiable = (estado es "calificar")
//   limite (calificaciones por persona) · restantes (las que le quedan a quien abrió el issue)
//
// La liga se rechaza si no es http(s), si apunta a una IP o a un dominio que resuelve a una red interna
// (para que nadie use el servidor de GitHub para asomarse a direcciones privadas).
//
// Quién puede calificar desde un issue (cada calificación gasta la API key):
//   - Alguien del repo, o cualquier solicitud a la que un organizador le ponga la etiqueta "aprobado": siempre.
//   - Cualquier otra persona: sin aprobación, hasta LIMITE_POR_PERSONA solicitudes (3) y mientras no se rebase
//     LIMITE_DIARIO en las últimas 24 horas (50). Pasado el límite queda "limite" o "cupo" y espera aprobación.
//   - Con REQUIERE_APROBACION=true todo lo de fuera espera aprobación, como antes.
// Los límites se cuentan con la API de GitHub (GH_TOKEN con issues: read) por orden de llegada (número de issue),
// así abrir varias solicitudes a la vez no deja pasar de más. Si la API falla, la solicitud queda en espera.
import fs from 'node:fs';
import dns from 'node:dns/promises';
import net from 'node:net';
import { pathToFileURL } from 'node:url';

const salidas = {};
const poner = (k, v) => { salidas[k] = String(v ?? '').replace(/[\r\n]+/g, ' ').trim(); };

function limpiarNombre(t) {
  return String(t || '')
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ')
    .replace(/[<>`*_#[\]|\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

// GitHub arma el cuerpo de un formulario como "### Etiqueta\n\nvalor\n\n### Otra etiqueta\n\nvalor".
export function leerFormulario(cuerpo) {
  const secciones = {};
  String(cuerpo || '').replace(/\r/g, '').split(/^###\s+/m).slice(1).forEach((s) => {
    const i = s.indexOf('\n');
    const etiqueta = (i < 0 ? s : s.slice(0, i)).trim();
    const valor = i < 0 ? '' : s.slice(i + 1).trim();
    secciones[etiqueta] = valor === '_No response_' ? '' : valor;
  });
  const buscar = (re) => { const k = Object.keys(secciones).find((x) => re.test(x)); return k ? secciones[k] : ''; };
  return { url: buscar(/liga|url/i), nombre: buscar(/nombre/i) };
}

export function ipInterna(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const x = ip.toLowerCase();
  if (x.startsWith('::ffff:')) return ipInterna(x.slice(7));
  return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe8') || x.startsWith('fe9')
    || x.startsWith('fea') || x.startsWith('feb') || x.startsWith('ff');
}

export async function validarUrl(texto) {
  let t = String(texto || '').trim();
  const encontrada = t.match(/https?:\/\/[^\s<>()"'`]+/i);
  t = encontrada ? encontrada[0] : t.split(/\s+/)[0] || '';
  t = t.replace(/[.,;:!?]+$/, '');
  if (!t) return { ok: false, motivo: 'No escribiste ninguna liga.' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = `https://${t}`;
  let u;
  try { u = new URL(t); } catch { return { ok: false, motivo: 'La liga no tiene un formato válido.' }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, motivo: 'La liga debe empezar con http:// o https://.' };
  if (u.username || u.password) return { ok: false, motivo: 'La liga no puede llevar usuario ni contraseña.' };
  if (u.port && !['80', '443'].includes(u.port)) return { ok: false, motivo: 'Solo se revisan sitios en los puertos normales (80 o 443).' };
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(host)) return { ok: false, motivo: 'Escribe el dominio del sitio, no una dirección IP.' };
  if (!host.includes('.') || /\.(local|localhost|internal|lan|home|corp|intranet)$/.test(host) || host === 'localhost') {
    return { ok: false, motivo: 'La liga debe ser un dominio público (por ejemplo tusitio.com).' };
  }
  let direcciones;
  try { direcciones = await dns.lookup(host, { all: true, verbatim: true }); } catch {
    return { ok: false, motivo: `No encontré el dominio ${host}. Revisa que esté bien escrito.` };
  }
  if (!direcciones.length || direcciones.some((d) => ipInterna(d.address))) {
    return { ok: false, motivo: `El dominio ${host} apunta a una red interna; solo se califican sitios públicos.` };
  }
  u.hash = '';
  return { ok: true, url: u.href };
}

// ---------- quién puede calificar sin aprobación ----------
const MARCA_FORMULARIO = '### Liga de tu sitio';
// Solicitudes que no llegaron a calificarse solas: no gastan el cupo de nadie.
export const ETIQUETAS_SIN_CUPO = ['invalida', 'no-abre', 'limite', 'cupo'];

const entero = (v, porDefecto) => { const n = Number.parseInt(String(v ?? '').trim(), 10); return Number.isFinite(n) && n >= 0 ? n : porDefecto; };
export function leerLimites(env = process.env) {
  return {
    requiereAprobacion: /^(true|1|si|sí|yes)$/i.test(String(env.REQUIERE_APROBACION || '').trim()),
    porPersona: entero(env.LIMITE_POR_PERSONA, 3),
    diario: entero(env.LIMITE_DIARIO, 50),
  };
}

const cuentaParaElCupo = (issue) => !issue.pull_request
  && String(issue.body || '').includes(MARCA_FORMULARIO)
  && !(issue.labels || []).some((l) => ETIQUETAS_SIN_CUPO.includes(typeof l === 'string' ? l : l?.name));

/** Issues del repo por páginas (API REST). `pedir(ruta)` devuelve el arreglo JSON de una página. */
async function listarIssues(pedir, repo, parametros, maxPaginas = 5) {
  const todos = [];
  for (let pagina = 1; pagina <= maxPaginas; pagina += 1) {
    const q = new URLSearchParams({ state: 'all', per_page: '100', page: String(pagina), ...parametros });
    const lote = await pedir(`/repos/${repo}/issues?${q}`);
    if (!Array.isArray(lote)) throw new Error('respuesta inesperada de la API de GitHub');
    todos.push(...lote);
    if (lote.length < 100) break;
  }
  return todos;
}

function clienteGitHub(env = process.env) {
  const base = env.GITHUB_API_URL || 'https://api.github.com';
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  return async (ruta) => {
    if (!token) throw new Error('falta GH_TOKEN');
    const r = await fetch(base + ruta, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'calificando-hack' },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`GitHub respondió ${r.status}`);
    return r.json();
  };
}

/**
 * Decide qué hacer con un issue del formulario: { estado, porque, restantes? }.
 * estado: "calificar", "en-espera" (falta aprobación), "limite" (la persona ya usó las suyas) o "cupo" (se llenó el día).
 */
export async function decidirIssue(ev, { limites, pedir, repo, ahora = Date.now() }) {
  const issue = ev.issue || {};
  // Solo quien tiene permiso de triage o más puede poner etiquetas: "aprobado" siempre pasa.
  if (ev.action === 'labeled' && ev.label?.name === 'aprobado') return { estado: 'calificar', porque: 'aprobado por un organizador' };
  if (['OWNER', 'MEMBER', 'COLLABORATOR'].includes(issue.author_association)) return { estado: 'calificar', porque: 'lo abrió alguien del repo' };
  if (limites.requiereAprobacion) return { estado: 'en-espera', porque: 'REQUIERE_APROBACION está activo' };
  const autor = issue.user?.login;
  if (!autor || !Number.isInteger(issue.number)) return { estado: 'en-espera', porque: 'no se pudo identificar a quien abrió el issue' };
  try {
    // Se cuentan las solicitudes anteriores (número de issue menor) más esta: el orden de llegada decide.
    const previas = (await listarIssues(pedir, repo, { creator: autor }))
      .filter((i) => cuentaParaElCupo(i) && i.number < issue.number).length;
    if (previas + 1 > limites.porPersona) return { estado: 'limite', porque: `${autor} ya tiene ${previas} solicitud(es); el límite es ${limites.porPersona}` };
    const desde = new Date(ahora - 24 * 3600 * 1000);
    const delDia = (await listarIssues(pedir, repo, { since: desde.toISOString(), sort: 'created', direction: 'desc' }))
      .filter((i) => cuentaParaElCupo(i) && i.number < issue.number && new Date(i.created_at) >= desde).length;
    if (delDia + 1 > limites.diario) return { estado: 'cupo', porque: `ya van ${delDia} solicitudes en 24 horas; el tope es ${limites.diario}` };
    return {
      estado: 'calificar', restantes: limites.porPersona - (previas + 1),
      porque: `solicitud ${previas + 1} de ${limites.porPersona} de ${autor}; ${delDia + 1} de ${limites.diario} en 24 horas`,
    };
  } catch (e) {
    // Ante la duda no se gasta: queda para que un organizador la apruebe.
    return { estado: 'en-espera', porque: `no se pudieron revisar los límites (${e.message})` };
  }
}

async function principal() {
  const evento = process.env.GITHUB_EVENT_NAME || 'manual';
  let urlTexto = process.env.SOLICITUD_URL || '';
  let nombre = process.env.SOLICITUD_NOMBRE || '';
  let ev = null;
  const limites = leerLimites();

  if (evento === 'issues') {
    ev = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const f = leerFormulario(ev.issue?.body);
    urlTexto = f.url;
    nombre = f.nombre;
    poner('numero', ev.issue?.number);
  }

  const v = await validarUrl(urlTexto);
  // Una liga inválida no gasta cupo ni consulta límites. Lo manual (Run workflow) solo lo puede lanzar alguien del repo.
  let decision = { estado: v.ok ? 'calificar' : 'invalida', porque: v.ok ? 'ejecución manual' : v.motivo };
  if (v.ok && ev) decision = await decidirIssue(ev, { limites, pedir: clienteGitHub(), repo: process.env.GITHUB_REPOSITORY });
  console.error(`Decisión: ${decision.estado} (${decision.porque})`);

  poner('ok', v.ok);
  poner('url', v.ok ? v.url : '');
  poner('motivo', v.ok ? '' : v.motivo);
  poner('nombre', limpiarNombre(nombre));
  poner('estado', decision.estado);
  poner('confiable', decision.estado === 'calificar');
  poner('limite', limites.porPersona);
  poner('restantes', decision.restantes ?? '');
  // Id que manda el formulario de Google para reconocer después su resultado. Solo letras, números y guiones.
  const idSolicitud = String(process.env.SOLICITUD_ID || '').trim();
  poner('solicitud', /^[A-Za-z0-9-]{8,64}$/.test(idSolicitud) ? idSolicitud : '');

  const lineas = Object.entries(salidas).map(([k, val]) => `${k}=${val}`).join('\n') + '\n';
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lineas);
  process.stdout.write(lineas);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((e) => { console.error(e); process.exit(1); });
}
