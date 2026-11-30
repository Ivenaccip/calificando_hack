#!/usr/bin/env node
// Arma estado.json: el resultado de una solicitud que llegó por el formulario de Google, en datos simples.
// El script del formulario (formulario/Codigo.gs) lo recoge junto con el PDF y arma el correo.
//
// Variables: SOLICITUD (id de la solicitud), ESTADO (calificado | no-abre | invalida | error), MOTIVO,
// CARPETA (donde está reporte.json si se calificó; ahí mismo se escribe estado.json).
// Aquí no viaja ningún correo: la dirección de la persona nunca sale de Google.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const texto = (t, max) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function armarEstado({ solicitud, estado, motivo, reporte }) {
  const base = { solicitud: texto(solicitud, 64), estado, motivo: texto(motivo, 400), generado: new Date().toISOString() };
  if (estado !== 'calificado' || !reporte) return { ...base, estado: estado === 'calificado' ? 'error' : estado };
  const etiqueta = (c) => `${String(c.area).toUpperCase()} ${c.numero}`;
  const evaluados = reporte.criterios.filter((c) => typeof c.puntaje === 'number');
  const pendientes = evaluados.filter((c) => c.puntaje < 2)
    .sort((a, b) => a.puntaje - b.puntaje || (a.area === b.area ? a.numero - b.numero : a.area === 'seo' ? -1 : 1));
  let sitio = '';
  try { sitio = new URL(reporte.url).hostname.replace(/^www\./, ''); } catch { /* sin dominio legible */ }
  return {
    ...base,
    url: texto(reporte.url, 300), sitio,
    seo: reporte.seo, aeo: reporte.aeo, total: reporte.total, maximo: reporte.maximoEvaluado ?? 40, completo: !!reporte.completo,
    sinEvaluar: reporte.criterios.filter((c) => typeof c.puntaje !== 'number').map(etiqueta),
    primero: pendientes.slice(0, 5).map((c) => ({ criterio: `${etiqueta(c)} · ${texto(c.nombre, 80)}`, puntaje: c.puntaje, mejora: texto((c.mejoras && c.mejoras[0]) || c.justificacion, 420) })),
    criterios: reporte.criterios.map((c) => ({ etiqueta: etiqueta(c), nombre: texto(c.nombre, 80), puntaje: typeof c.puntaje === 'number' ? c.puntaje : null })),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const E = process.env;
  const carpeta = E.CARPETA || '.';
  const rutaReporte = path.join(carpeta, 'reporte.json');
  let reporte = null;
  if (E.ESTADO === 'calificado') { try { reporte = JSON.parse(fs.readFileSync(rutaReporte, 'utf8')); } catch { /* sin reporte: queda como error */ } }
  const estado = armarEstado({ solicitud: E.SOLICITUD, estado: E.ESTADO || 'error', motivo: E.MOTIVO, reporte });
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(carpeta, 'estado.json'), `${JSON.stringify(estado, null, 2)}\n`);
  console.log(`estado.json: ${estado.estado}${estado.total !== undefined ? ` · ${estado.total}/${estado.maximo}` : ''}`);
}
