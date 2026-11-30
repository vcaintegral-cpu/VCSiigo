/**
 * ESTRUCTURA DE UN ARCHIVO EXCEL SIN SUS DATOS (para compartir el formato con quien construye la herramienta).
 *   npm run estructura -- "C:\ruta\RECIBIDOS.xlsx"
 * Lee el archivo SOLO en su computador y guarda `estructura-<nombre>.json` con: hojas, número de filas, la fila de
 * encabezados (tal cual) y, de las filas de datos, solo el TIPO de cada celda (<fecha>, <entero>, <texto:12>...).
 * No guarda nombres, NIT, cifras ni textos. Revise el .json antes de compartirlo.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { formaTabla } from "../src/lib/diagnostico";
import { hojasDeExcel } from "../src/lib/excel-lector";

const ruta = process.argv[2];
if (!ruta) { console.error('Uso: npm run estructura -- "C:\\ruta\\archivo.xlsx"'); process.exit(1); }
const hojas = hojasDeExcel(readFileSync(ruta));
const salida = {
  archivo: basename(ruta).replace(/[0-9]{6,}/g, "<n>"),
  hojas: hojas.map((h) => ({ nombre: h.nombre, filas: h.filas.length, columnas: Math.max(0, ...h.filas.slice(0, 50).map((f) => f.length)), ...formaTabla(h.filas) })),
};
const destino = `estructura-${basename(ruta).replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "_")}.json`;
writeFileSync(destino, JSON.stringify(salida, null, 2), "utf8");
console.log(`Listo: ${destino} (${hojas.length} hoja(s)). Revíselo y compártalo.`);
