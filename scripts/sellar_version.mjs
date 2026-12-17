// Sella la version del service worker (2026-12-17).
//
// Como el service worker sirve los archivos del sitio desde el cache de SU version
// (cache-primero), un despliegue solo llega a los usuarios si cambia CACHE_NOMBRE en
// service-worker.js. Olvidarlo = nadie recibe los cambios. Este script lo automatiza:
//   - calcula una HUELLA (sha1) del contenido de todos los archivos de ARCHIVOS_APP_SHELL
//     mas el codigo del propio service worker;
//   - si la huella cambio desde la ultima vez, sube vNNN -> vNNN+1 y reescribe, en
//     service-worker.js, CACHE_NOMBRE y la linea "// HUELLA:", y en index.html el
//     <meta name="cfe-version"> (la pagina principal declara de que version es).
//
//   npm run sellar              -> sella (usar antes de cada commit/despliegue)
//   node scripts/sellar_version.mjs --verificar   -> solo comprueba (lo usa npm test)
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ_PREDETERMINADA = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RE_NOMBRE = /const CACHE_NOMBRE = "(cfe-analizador-v)(\d+)";/;
const RE_HUELLA = /\/\/ HUELLA: ([0-9a-f]{40})/;
const RE_META = /<meta name="cfe-version" content="[^"]*" \/>/;

export function listaArchivos(textoSw) {
  const bloque = /const ARCHIVOS_APP_SHELL = \[([\s\S]*?)\n\];/.exec(textoSw);
  if (!bloque) throw new Error("No se encontro ARCHIVOS_APP_SHELL en service-worker.js");
  const lista = [...bloque[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  return lista;
}

export function estadoSellado(raiz = RAIZ_PREDETERMINADA) {
  const rutaSw = resolve(raiz, "service-worker.js");
  const sw = readFileSync(rutaSw, "utf8");
  const archivos = [...new Set(listaArchivos(sw).map((a) => (a === "./" ? "index.html" : a)))].sort();
  const h = createHash("sha1");
  for (const a of archivos) {
    let contenido = readFileSync(resolve(raiz, a), "utf8");
    if (a === "index.html") contenido = contenido.replace(RE_META, "<meta cfe-version />"); // la propia marca no cuenta
    h.update(a + "\0" + contenido + "\0");
  }
  const swNormal = sw.replace(RE_NOMBRE, "CACHE_NOMBRE").replace(RE_HUELLA, "// HUELLA");
  h.update("service-worker.js\0" + swNormal);
  const nombre = RE_NOMBRE.exec(sw);
  const guardada = RE_HUELLA.exec(sw);
  const index = readFileSync(resolve(raiz, "index.html"), "utf8");
  const meta = /<meta name="cfe-version" content="([^"]*)"/.exec(index);
  return {
    huella: h.digest("hex"),
    huellaGuardada: guardada ? guardada[1] : null,
    version: nombre ? Number(nombre[2]) : null,
    cacheNombre: nombre ? nombre[1] + nombre[2] : null,
    metaVersion: meta ? meta[1] : null,
    archivos,
  };
}

export function sellar(raiz = RAIZ_PREDETERMINADA) {
  const e = estadoSellado(raiz);
  const metaOk = e.metaVersion === e.cacheNombre;
  if (e.huella === e.huellaGuardada && metaOk) return { cambio: false, ...e };
  const rutaSw = resolve(raiz, "service-worker.js");
  const rutaIndex = resolve(raiz, "index.html");
  let sw = readFileSync(rutaSw, "utf8");
  const nuevaVersion = e.huella === e.huellaGuardada ? e.version : e.version + 1;
  const nuevoNombre = `cfe-analizador-v${nuevaVersion}`;
  sw = sw.replace(RE_NOMBRE, `const CACHE_NOMBRE = "${nuevoNombre}";`);
  let index = readFileSync(rutaIndex, "utf8");
  index = index.replace(RE_META, `<meta name="cfe-version" content="${nuevoNombre}" />`);
  writeFileSync(rutaIndex, index);
  // La huella se calcula con el nombre ya nuevo normalizado, asi que no cambia al escribirlo.
  writeFileSync(rutaSw, sw);
  const despues = estadoSellado(raiz);
  sw = readFileSync(rutaSw, "utf8").replace(RE_HUELLA, `// HUELLA: ${despues.huella}`);
  writeFileSync(rutaSw, sw);
  return { cambio: true, ...estadoSellado(raiz) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const raiz = process.argv.includes("--raiz") ? resolve(process.argv[process.argv.indexOf("--raiz") + 1]) : RAIZ_PREDETERMINADA;
  if (process.argv.includes("--verificar")) {
    const e = estadoSellado(raiz);
    const ok = e.huella === e.huellaGuardada && e.metaVersion === e.cacheNombre;
    console.log(ok ? `sellado: ${e.cacheNombre}` : `NO SELLADO (version ${e.cacheNombre}, meta ${e.metaVersion}). Corre: npm run sellar`);
    process.exit(ok ? 0 : 1);
  }
  const r = sellar(raiz);
  console.log(r.cambio ? `sellado: ${r.cacheNombre} (huella ${r.huella.slice(0, 10)})` : `sin cambios: ${r.cacheNombre}`);
}
