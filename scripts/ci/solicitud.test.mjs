// Pruebas de quién puede calificar sin aprobación (node --test scripts/ci).
import test from 'node:test';
import assert from 'node:assert/strict';
import { decidirIssue, leerLimites, leerFormulario } from './solicitud.mjs';

const AHORA = Date.parse('2026-12-01T12:00:00Z');
const haceHoras = (h) => new Date(AHORA - h * 3600 * 1000).toISOString();
const CUERPO = '### Liga de tu sitio\n\nhttps://ejemplo.com\n\n### Tu nombre (para la portada del PDF)\n\n_No response_';
const issue = (number, login, extra = {}) => ({ number, user: { login }, body: CUERPO, labels: [], created_at: haceHoras(1), author_association: 'NONE', ...extra });

// Imita lo que hace GET /repos/{repo}/issues: filtra por creator, pagina de 100 en 100 y cuenta las llamadas.
function repoFalso(issues) {
  const llamadas = [];
  const pedir = async (ruta) => {
    llamadas.push(ruta);
    const q = new URL(`https://x${ruta}`).searchParams;
    let lista = issues.slice().sort((a, b) => b.number - a.number);
    if (q.get('creator')) lista = lista.filter((i) => i.user.login === q.get('creator'));
    const pagina = Number(q.get('page') || 1);
    return lista.slice((pagina - 1) * 100, pagina * 100);
  };
  return { pedir, llamadas };
}
const decidir = (ev, issues, env = {}) => {
  const { pedir, llamadas } = repoFalso(issues);
  return decidirIssue(ev, { limites: leerLimites(env), pedir, repo: 'o/r', ahora: AHORA }).then((d) => ({ ...d, llamadas }));
};
const abierto = (i) => ({ action: 'opened', issue: i });

test('límites por defecto y lectura de variables', () => {
  assert.deepEqual(leerLimites({}), { requiereAprobacion: false, porPersona: 3, diario: 50 });
  assert.deepEqual(leerLimites({ REQUIERE_APROBACION: 'true', LIMITE_POR_PERSONA: '5', LIMITE_DIARIO: '0' }), { requiereAprobacion: true, porPersona: 5, diario: 0 });
  assert.deepEqual(leerLimites({ LIMITE_POR_PERSONA: 'muchas', LIMITE_DIARIO: '-4' }), { requiereAprobacion: false, porPersona: 3, diario: 50 });
});

test('la etiqueta "aprobado" siempre pasa, sin consultar límites', async () => {
  const actual = issue(9, 'ana');
  const d = await decidir({ action: 'labeled', label: { name: 'aprobado' }, issue: actual }, [issue(1, 'ana'), issue(2, 'ana'), issue(3, 'ana'), actual], { REQUIERE_APROBACION: 'true' });
  assert.equal(d.estado, 'calificar');
  assert.equal(d.llamadas.length, 0);
});

test('otra etiqueta no aprueba nada', async () => {
  const actual = issue(4, 'ana');
  const d = await decidir({ action: 'labeled', label: { name: 'bug' }, issue: actual }, [issue(1, 'ana'), issue(2, 'ana'), issue(3, 'ana'), actual]);
  assert.equal(d.estado, 'limite');
});

test('alguien del repo pasa siempre', async () => {
  const d = await decidir(abierto(issue(5, 'duena', { author_association: 'OWNER' })), [], { REQUIERE_APROBACION: 'true' });
  assert.equal(d.estado, 'calificar');
});

test('con REQUIERE_APROBACION la gente de fuera espera', async () => {
  const d = await decidir(abierto(issue(5, 'ana')), [], { REQUIERE_APROBACION: 'true' });
  assert.equal(d.estado, 'en-espera');
});

test('primera solicitud de alguien de fuera: califica y le quedan 2', async () => {
  const actual = issue(7, 'ana');
  const d = await decidir(abierto(actual), [issue(3, 'beto'), actual]);
  assert.equal(d.estado, 'calificar');
  assert.equal(d.restantes, 2);
});

test('la cuarta solicitud queda en "limite"', async () => {
  const actual = issue(8, 'ana');
  const d = await decidir(abierto(actual), [issue(1, 'ana'), issue(2, 'ana'), issue(5, 'ana', { created_at: haceHoras(200) }), actual]);
  assert.equal(d.estado, 'limite');
});

test('ligas inválidas, sitios que no abren y rechazos no gastan cupo; tampoco PR ni issues que no son del formulario', async () => {
  const actual = issue(20, 'ana');
  const previos = [
    issue(1, 'ana', { labels: [{ name: 'invalida' }] }), issue(2, 'ana', { labels: [{ name: 'no-abre' }] }),
    issue(3, 'ana', { labels: [{ name: 'limite' }] }), issue(4, 'ana', { labels: ['cupo'] }),
    issue(5, 'ana', { pull_request: {} }), issue(6, 'ana', { body: 'Encontré un error en el README' }),
    issue(7, 'ana', { labels: [{ name: 'calificado' }] }),
  ];
  const d = await decidir(abierto(actual), [...previos, actual]);
  assert.equal(d.estado, 'calificar');
  assert.equal(d.restantes, 1);
});

test('cinco solicitudes abiertas a la vez: pasan las tres primeras y las otras dos no', async () => {
  const todas = [10, 11, 12, 13, 14].map((n) => issue(n, 'ana'));
  const estados = [];
  for (const i of todas) estados.push((await decidir(abierto(i), todas)).estado);
  assert.deepEqual(estados, ['calificar', 'calificar', 'calificar', 'limite', 'limite']);
});

test('tope diario: solo cuentan las solicitudes de las últimas 24 horas', async () => {
  const recientes = Array.from({ length: 50 }, (_, k) => issue(100 + k, `persona${k}`));
  const viejas = Array.from({ length: 30 }, (_, k) => issue(10 + k, `vieja${k}`, { created_at: haceHoras(30) }));
  const actual = issue(200, 'ana');
  assert.equal((await decidir(abierto(actual), [...viejas, ...recientes, actual])).estado, 'cupo');
  assert.equal((await decidir(abierto(actual), [...viejas, ...recientes.slice(1), actual])).estado, 'calificar');
  // Las rechazadas por cupo no ocupan lugar: la siguiente tampoco pasa, pero no por acumular rechazos.
  const conRechazo = [...viejas, ...recientes.slice(1), issue(199, 'otra', { labels: [{ name: 'cupo' }] }), actual];
  assert.equal((await decidir(abierto(actual), conRechazo)).estado, 'calificar');
});

test('más de 100 issues: recorre las páginas', async () => {
  const muchos = Array.from({ length: 150 }, (_, k) => issue(k + 1, 'ana', { body: 'otro tema', created_at: haceHoras(100) }));
  const actual = issue(500, 'ana');
  const d = await decidir(abierto(actual), [...muchos, issue(300, 'ana'), issue(301, 'ana'), issue(302, 'ana'), actual]);
  assert.equal(d.estado, 'limite');
  assert.ok(d.llamadas.some((r) => r.includes('page=2')));
});

test('si la API de GitHub falla, la solicitud queda en espera (no se gasta)', async () => {
  const d = await decidirIssue(abierto(issue(5, 'ana')), { limites: leerLimites({}), repo: 'o/r', ahora: AHORA, pedir: async () => { throw new Error('GitHub respondió 403'); } });
  assert.equal(d.estado, 'en-espera');
});

test('sin autor identificable queda en espera', async () => {
  const d = await decidir(abierto({ number: 5, body: CUERPO, user: null, author_association: 'NONE' }), []);
  assert.equal(d.estado, 'en-espera');
});

test('el formulario se lee igual que antes', () => {
  assert.deepEqual(leerFormulario(CUERPO), { url: 'https://ejemplo.com', nombre: '' });
});
