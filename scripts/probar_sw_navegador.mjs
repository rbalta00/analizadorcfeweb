// Banco de pruebas en Chromium REAL del service worker (2026-12-17). No es parte de
// `npm test` (necesita Playwright + Chromium); se corre a mano:
//   node scripts/probar_sw_navegador.mjs
//
// Levanta un servidor local que imita a Vercel (cleanUrls: /lote40.html -> 308 -> /lote40),
// con varios "despliegues" intercambiables y fallos inyectables por archivo, y comprueba:
//   S1  REPRODUCCION del fallo original: SW v158 activo + despliegue nuevo + UN archivo que
//       falla -> "Lote de 40" en blanco (mezcla de versiones).
//   S2  Lo mismo pero el despliegue nuevo trae esta correccion: la pagina nueva muestra
//       "Reparar"; al pulsarlo la app abre y localStorage sigue intacto.
//   S3  Estado estable (SW corregido activo) + despliegue nuevo + archivo que falla: abre
//       el juego coherente de la version instalada; al sanar la red pasa a la nueva;
//       "Actualizar" lleva a la nueva.
//   S4  Red intermitente (25 % de peticiones fallan) + red lenta en la principal: siempre abre.
//   S5  Sin conexion: editor, Lote de 40 e import() dinamico salen del cache.
//   S6  /acceso y /api/* nunca se cachean ni se sirven del cache; otro dominio (Supabase)
//       no se intercepta; un 404 no se guarda.
//   S7  Un modulo que nunca carga (app.js colgado) -> a los 15 s aparece "Reparar".
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // (se resuelve por NODE_PATH / instalacion global)
import http from "node:http";
import { execSync } from "node:child_process";
import { mkdtempSync, cpSync, readFileSync, writeFileSync, existsSync, statSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve, join, extname } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASE_DIR = process.env.SW_BANCO_DIR || mkdtempSync(join(tmpdir(), "sw-banco-"));
const resultados = [];
const ok = (nombre, condicion, detalle = "") => {
  resultados.push({ nombre, ok: !!condicion, detalle });
  console.log(`${condicion ? "  PASA" : "  FALLA"}  ${nombre}${detalle ? "  -> " + detalle : ""}`);
};

// ---------------------------------------------------------------- despliegues
function copiar(origen, destino) {
  mkdirSync(destino, { recursive: true });
  execSync(`tar -C "${origen}" --exclude=.git --exclude=node_modules -cf - . | tar -C "${destino}" -xf -`);
}
const PARCHE = (dir) => {
  // "Despliegue nuevo" realista: util.js estrena una exportacion y lote40Vista.js la importa.
  // Si lote40Vista.js (nuevo) se mezcla con un util.js VIEJO, el grafo de modulos revienta.
  const u = join(dir, "js/util.js");
  writeFileSync(u, readFileSync(u, "utf8") + "\nexport const MARCA_DESPLIEGUE = 'P';\n");
  const l = join(dir, "js/lote40Vista.js");
  let t = readFileSync(l, "utf8");
  if (!t.includes("import { M, PCT } from './util.js';")) throw new Error("el parche no encaja en lote40Vista.js");
  t = t.replace("import { M, PCT } from './util.js';", "import { M, PCT, MARCA_DESPLIEGUE } from './util.js';\nwindow.__lote40Marca = MARCA_DESPLIEGUE;");
  writeFileSync(l, t);
};
const d158 = join(BASE_DIR, "d158");        // lo que hay en produccion hoy (HEAD antes de esta correccion)
const d158b = join(BASE_DIR, "d158b");      // siguiente despliegue con la logica VIEJA del SW (v159 "mala")
const d159 = join(BASE_DIR, "d159");        // esta correccion
const d160 = join(BASE_DIR, "d160");        // esta correccion + un despliegue posterior (con el parche)
if (!existsSync(d160)) {
  rmSync(BASE_DIR, { recursive: true, force: true });
  mkdirSync(d158, { recursive: true });
  execSync(`git -C "${RAIZ}" archive HEAD | tar -x -C "${d158}"`);
  copiar(d158, d158b); PARCHE(d158b);
  const swb = join(d158b, "service-worker.js");
  writeFileSync(swb, readFileSync(swb, "utf8").replace("cfe-analizador-v158", "cfe-analizador-v159"));
  copiar(RAIZ, d159);
  copiar(d159, d160); PARCHE(d160);
  execSync(`node "${join(d160, "scripts/sellar_version.mjs")}" --raiz "${d160}"`, { stdio: "pipe" });
}
const versionDe = (dir) => /CACHE_NOMBRE = "([^"]+)"/.exec(readFileSync(join(dir, "service-worker.js"), "utf8"))[1];
const VA = versionDe(d159); // esta correccion
const VB = versionDe(d160); // despliegue posterior
console.log("Despliegues:", { d158: versionDe(d158), d158b: versionDe(d158b), d159: versionDe(d159), d160: versionDe(d160) });

// ---------------------------------------------------------------- servidor (imita Vercel)
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
const servidor = { dir: d158, fallos: new Map(), hits: new Map(), azar: 0, semilla: 1, retrasoPrincipal: 0, colgar: new Set() };
function azar() { let t = (servidor.semilla += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const hits = (ruta) => servidor.hits.get(ruta) || 0;
function reiniciar(dir) { servidor.dir = dir; servidor.fallos.clear(); servidor.hits.clear(); servidor.azar = 0; servidor.retrasoPrincipal = 0; servidor.colgar.clear(); }

const http1 = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const ruta = url.pathname;
  servidor.hits.set(ruta, hits(ruta) + 1);
  const cab = { "cache-control": "public, max-age=0, must-revalidate" };
  if (servidor.colgar.has(ruta)) return; // nunca contesta
  const f = servidor.fallos.get(ruta);
  if (f && (f.veces === undefined || f.veces > 0)) {
    if (f.veces !== undefined) f.veces--;
    if (f.tipo === "destruir") return req.socket.destroy();
    res.writeHead(f.status || 503, cab); return res.end("fallo inyectado");
  }
  if (servidor.azar && ruta !== "/acceso" && !ruta.startsWith("/api/") && azar() < servidor.azar) {
    if (azar() < 0.5) return req.socket.destroy();
    res.writeHead(503, cab); return res.end("red mala");
  }
  if (ruta === "/acceso") { res.writeHead(200, { "content-type": TIPOS[".html"], "cache-control": "no-store" }); return res.end(readFileSync(join(servidor.dir, "acceso.html"))); }
  if (ruta.startsWith("/api/")) { res.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" }); return res.end('{"ok":false}'); }
  if (ruta.endsWith(".html")) { // cleanUrls
    const limpia = ruta === "/index.html" ? "/" : ruta.slice(0, -5);
    res.writeHead(308, { ...cab, location: limpia + url.search }); return res.end();
  }
  let rel = ruta === "/" ? "index.html" : ruta.slice(1);
  let archivo = join(servidor.dir, rel);
  if (!(existsSync(archivo) && statSync(archivo).isFile())) archivo += ".html";
  if (!(existsSync(archivo) && statSync(archivo).isFile())) { res.writeHead(404, cab); return res.end("no existe"); }
  const enviar = () => { res.writeHead(200, { ...cab, "content-type": TIPOS[extname(archivo)] || "application/octet-stream" }); res.end(readFileSync(archivo)); };
  if (ruta === "/" && servidor.retrasoPrincipal) return setTimeout(enviar, servidor.retrasoPrincipal);
  enviar();
});
const http2 = http.createServer((req, res) => { servidor.hits.set("otro:" + req.url, 1); res.writeHead(200, { "access-control-allow-origin": "*" }); res.end("otro dominio"); });
await new Promise((r) => http1.listen(0, "127.0.0.1", r));
await new Promise((r) => http2.listen(0, "127.0.0.1", r));
const URL1 = `http://localhost:${http1.address().port}`;
const URL2 = `http://localhost:${http2.address().port}`;

// ---------------------------------------------------------------- ayudas de navegador
const navegador = await chromium.launch();
async function contextoNuevo() {
  const ctx = await navegador.newContext();
  await ctx.route(/supabase\.co/, (r) => r.abort()); // nunca tocar la nube real
  return ctx;
}
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperarControl(page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
}
const cachesDe = (page) => page.evaluate(async () => { const o = {}; for (const n of await caches.keys()) o[n] = (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname); return o; });
const versionSW = (page) => page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); const w = r && (r.active || r.waiting || r.installing); return w ? { estado: w.state } : null; });
async function esperarCache(page, nombre, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const c = await cachesDe(page).catch(() => ({})); if (c[nombre] && Object.keys(c).length === 1) return true; await pausa(150); }
  return false;
}
async function irAPagina(ctx, ruta, esperaMs = 1500) {
  const page = await ctx.newPage();
  const errores = []; page.on("pageerror", (e) => errores.push(String(e.message || e)));
  page.on("console", (m) => { if (m.type() === "error") errores.push("consola: " + m.text()); });
  await page.goto(URL1 + ruta, { waitUntil: "load" }).catch((e) => errores.push("goto: " + e.message));
  await pausa(esperaMs);
  page.errores = errores;
  return page;
}
const estadoEditor = (page) => page.evaluate(() => ({
  arranco: window.__cfeArranco === true,
  hayClientes: !!document.getElementById("pantallaClientes"),
  version: document.querySelector('meta[name="cfe-version"]')?.content || null,
  reparar: !!document.getElementById("btnRepararCfe"),
}));
const estadoLote = (page) => page.evaluate(() => ({
  arranco: window.__cfeArranco === true,
  tabla: (document.getElementById("lote40Totales")?.children.length || 0) > 0,
  marca: window.__lote40Marca || null,
  reparar: !!document.getElementById("btnRepararCfe"),
}));
const forzarActualizacion = (page) => page.evaluate(async () => { try { const r = await navigator.serviceWorker.getRegistration(); await r.update(); } catch (e) { return "error: " + e.message; } return "ok"; });
const CENTINELA = ["cfe_centinela_datos", "clientes y cotizaciones intactos"];

// ================================================================ S1
console.log("\nS1  REPRODUCCION del fallo original (SW v158 sin corregir + despliegue nuevo + un archivo falla)");
{
  reiniciar(d158);
  const ctx = await contextoNuevo();
  const p = await irAPagina(ctx, "/", 2500);
  await esperarControl(p);
  await p.evaluate(([k, v]) => localStorage.setItem(k, v), CENTINELA);
  const lote = await irAPagina(ctx, "/lote40");
  const base = await estadoLote(lote);
  ok("S1 antes del despliegue: Lote de 40 abre normal con el SW v158", base.tabla, JSON.stringify(base));
  await lote.close();
  reiniciar(d158b); // despliegue nuevo (SW con la misma logica vieja) ...
  servidor.fallos.set("/js/util.js", { status: 503 }); // ... y una sola peticion que falla
  const lote2 = await irAPagina(ctx, "/lote40", 2500);
  const est = await estadoLote(lote2);
  ok("S1 EL FALLO SE REPRODUCE: con util.js fallando, Lote de 40 queda en blanco (mezcla de versiones)", !est.arranco && !est.tabla, JSON.stringify({ ...est, error: lote2.errores[0]?.slice(0, 140) }));
  ok("S1 y no hay ningun boton de reparacion (la pagina vieja no lo tiene)", !est.reparar);
  await ctx.close();
}

// ================================================================ S2
console.log("\nS2  Mismo escenario, pero el despliegue nuevo ya trae la correccion (SW v158 viejo todavia activo)");
{
  reiniciar(d158);
  const ctx = await contextoNuevo();
  const p = await irAPagina(ctx, "/", 2500);
  await esperarControl(p);
  await p.evaluate(([k, v]) => localStorage.setItem(k, v), CENTINELA);
  reiniciar(d160);
  servidor.fallos.set("/js/util.js", { status: 503, veces: 1 }); // la peticion del SW viejo falla una vez
  const lote = await irAPagina(ctx, "/lote40", 3000);
  const est = await estadoLote(lote);
  ok("S2 el SW v158 aun mezcla: Lote de 40 en blanco esta vez (no se puede arreglar un SW ya instalado)", !est.arranco && !est.tabla, JSON.stringify(est));
  ok("S2 pero la pagina nueva YA muestra el boton «Reparar»", est.reparar);
  await lote.click("#btnRepararCfe");
  await lote.waitForLoadState("load");
  await pausa(2500);
  const despues = await estadoLote(lote);
  ok("S2 tras «Reparar» Lote de 40 abre completo, con la version nueva", despues.arranco && despues.tabla && despues.marca === "P", JSON.stringify(despues));
  const dato = await lote.evaluate((k) => localStorage.getItem(k), CENTINELA[0]);
  ok("S2 localStorage (clientes/cotizaciones) intacto tras reparar", dato === CENTINELA[1], String(dato));
  const regs = await lote.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  const cs = await cachesDe(lote);
  ok("S2 «Reparar» desregistro el SW y borro las caches cfe-analizador-*", regs === 0 && Object.keys(cs).length === 0, `registros=${regs} caches=${Object.keys(cs)}`);
  await ctx.close();
}

// ================================================================ S3
console.log("\nS3  SW corregido (version A) activo -> despliegue nuevo (version B) con red mala");
{
  reiniciar(d159);
  const ctx = await contextoNuevo();
  const p = await irAPagina(ctx, "/", 2500);
  await esperarControl(p);
  ok("S3 se instalo el juego completo de la version", await esperarCache(p, VA), JSON.stringify(Object.keys(await cachesDe(p))));
  const cs = (await cachesDe(p))[VA] || [];
  ok("S3 el cache trae lote40Vista.js, propuesta.js y las 3 paginas (con URL limpia)", ["/js/lote40Vista.js", "/js/propuesta.js", "/", "/lote40", "/mislotes"].every((x) => cs.includes(x)), `${cs.length} archivos`);
  await p.evaluate(([k, v]) => localStorage.setItem(k, v), CENTINELA);
  await p.close();
  reiniciar(d160);
  servidor.fallos.set("/js/util.js", { status: 503 }); // persistente: el SW B NO puede instalarse
  const ed = await irAPagina(ctx, "/", 2500);
  await forzarActualizacion(ed); await pausa(2000);
  const e1 = await estadoEditor(ed);
  ok("S3 editor abre con el juego coherente A (la red ya servia B pero no se mezcla)", e1.arranco && e1.version === VA && !e1.reparar, JSON.stringify(e1));
  const lote = await irAPagina(ctx, "/lote40", 2000);
  const l1 = await estadoLote(lote);
  ok("S3 Lote de 40 abre completo (todo de A) con util.js fallando", l1.arranco && l1.tabla && l1.marca === null, JSON.stringify(l1));
  ok("S3 la instalacion de B fallo entera: sigue solo el cache A (nada a medias)", JSON.stringify(Object.keys(await cachesDe(lote))) === JSON.stringify([VA]), JSON.stringify(Object.keys(await cachesDe(lote))));
  servidor.fallos.clear(); // la red se recupera
  const ed2 = await irAPagina(ctx, "/", 1500);
  await forzarActualizacion(ed2);
  ok("S3 al sanar la red se instala B y se limpia A", await esperarCache(ed2, VB, 20000), JSON.stringify(Object.keys(await cachesDe(ed2))));
  await ed2.reload(); await pausa(1500);
  const e2 = await estadoEditor(ed2);
  ok("S3 tras recargar, editor en B", e2.arranco && e2.version === VB, JSON.stringify(e2));
  const lote2 = await irAPagina(ctx, "/lote40", 2000);
  const l2 = await estadoLote(lote2);
  ok("S3 «Lote de 40» tras la actualizacion de version: abre con lote40Vista.js y util.js NUEVOS", l2.arranco && l2.tabla && l2.marca === "P", JSON.stringify(l2));
  const dato = await ed2.evaluate((k) => localStorage.getItem(k), CENTINELA[0]);
  ok("S3 localStorage intacto a traves de la actualizacion", dato === CENTINELA[1]);
  await ctx.close();
}
console.log("\nS3b «Actualizar» (boton del editor) con el SW corregido: lleva a la version nueva sin cerrar la app");
{
  reiniciar(d159);
  const ctx = await contextoNuevo();
  const p = await irAPagina(ctx, "/", 2500);
  await esperarControl(p);
  await esperarCache(p, VA);
  reiniciar(d160);
  p.on("dialog", (d) => d.accept());
  await Promise.all([p.waitForNavigation({ waitUntil: "load", timeout: 30000 }).catch(() => {}), p.click("#btnRefrescar")]);
  await pausa(2000);
  const e = await estadoEditor(p);
  ok("S3b tras pulsar «Actualizar» el editor corre la version nueva (B) y arranco", e.arranco && e.version === VB, JSON.stringify(e));
  await ctx.close();
}

// ================================================================ S4
console.log("\nS4  Red intermitente y principal lenta");
{
  reiniciar(d159);
  const ctx = await contextoNuevo();
  const p = await irAPagina(ctx, "/", 2500);
  await esperarControl(p);
  await esperarCache(p, VA);
  await p.close();
  reiniciar(d160); servidor.azar = 0.25; servidor.semilla = 7;
  let fallos = 0; const N = 10;
  for (let i = 0; i < N; i++) {
    const ruta = i % 2 ? "/lote40" : "/";
    const pg = await irAPagina(ctx, ruta, 900);
    const e = ruta === "/" ? await estadoEditor(pg) : await estadoLote(pg);
    if (!e.arranco) { fallos++; console.log("     no arranco:", ruta, JSON.stringify(e), pg.errores[0]); }
    await pg.close();
  }
  ok(`S4 con 25 % de peticiones fallando, ${N}/${N} aperturas arrancan (nunca en blanco)`, fallos === 0, `fallos=${fallos}`);
  servidor.azar = 0; servidor.retrasoPrincipal = 9000;
  const t0 = Date.now();
  const lenta = await irAPagina(ctx, "/", 100);
  await lenta.waitForFunction(() => window.__cfeArranco === true, null, { timeout: 12000 }).catch(() => {});
  const dt = Date.now() - t0;
  ok("S4 la principal tarda 9 s en la red: abre la copia guardada en ~4 s (no espera los 9 s)", dt < 7500 && (await estadoEditor(lenta)).arranco, `${dt} ms`);
  await ctx.close();
}

// ================================================================ S5
console.log("\nS5  Sin conexion");
{
  reiniciar(d159);
  const ctx = await contextoNuevo();
  const p = await irAPagina(ctx, "/", 2500);
  await esperarControl(p);
  await esperarCache(p, VA);
  await p.close();
  await ctx.setOffline(true);
  const ed = await irAPagina(ctx, "/", 1500);
  ok("S5 editor abre sin conexion", (await estadoEditor(ed)).arranco);
  const lote = await irAPagina(ctx, "/lote40", 1500);
  const l = await estadoLote(lote);
  ok("S5 Lote de 40 abre sin conexion", l.arranco && l.tabla, JSON.stringify(l));
  const dyn = await lote.evaluate(() => import("/js/propuesta.js").then((m) => typeof m.generarPdfCompletaDesdeVista).catch((e) => "ERR " + e.message));
  ok("S5 import() dinamico de propuesta.js (lote40Vista) sale del cache", dyn === "function", String(dyn));
  const ml = await irAPagina(ctx, "/mislotes", 1200);
  ok("S5 Mis lotes abre sin conexion", (await ml.evaluate(() => window.__cfeArranco === true)));
  await ctx.setOffline(false);
  await ctx.close();
}

// ================================================================ S6
console.log("\nS6  /acceso, /api, otro dominio y respuestas malas");
{
  reiniciar(d159);
  const ctx = await contextoNuevo();
  const p = await irAPagina(ctx, "/", 2500);
  await esperarControl(p);
  await esperarCache(p, VA);
  for (let i = 0; i < 3; i++) { await p.goto(URL1 + "/acceso"); }
  ok("S6 cada visita a /acceso llega al servidor (3 de 3, nunca del cache)", hits("/acceso") === 3, `hits=${hits("/acceso")}`);
  const login = await p.evaluate(async () => { const r = await fetch("/api/login", { method: "POST", body: "{}" }); return r.status; });
  ok("S6 POST /api/login llega al servidor intacto (401 del servidor)", login === 401 && hits("/api/login") === 1, `status=${login}`);
  await p.goto(URL1 + "/");
  await pausa(800);
  await p.evaluate(async (u) => { try { await fetch(u + "/supabase-falso"); } catch (e) {} await fetch("/js/no-existe.js").catch(() => {}); }, URL2);
  const cs = (await cachesDe(p))[VA] || [];
  ok("S6 ni /acceso ni /api ni el otro dominio ni el 404 quedaron en el cache", !cs.some((x) => /acceso|\/api\/|supabase-falso|no-existe/.test(x)), cs.filter((x) => /acceso|api|falso|existe/.test(x)).join(","));
  ok("S6 la peticion al otro dominio SI salio (no la trago el SW)", hits("otro:/supabase-falso") === 1);
  await ctx.setOffline(true);
  const acc = await p.goto(URL1 + "/acceso").then(() => "cargo").catch((e) => "sin red");
  ok("S6 sin conexion /acceso NO se sirve de cache (se ve el error de red, no un login viejo)", acc === "sin red", acc);
  await ctx.close();
}

// ================================================================ S7
console.log("\nS7  app.js no carga nunca");
{
  reiniciar(d158);
  const ctx = await contextoNuevo();
  const cuelga = await contextoNuevo(); void cuelga;
  reiniciar(d159); servidor.colgar.add("/js/app.js");
  const p = await ctx.newPage();
  await p.goto(URL1 + "/", { waitUntil: "commit" });
  await pausa(5000);
  ok("S7 a los 5 s todavia no hay boton (no molesta mientras carga)", !(await p.evaluate(() => !!document.getElementById("btnRepararCfe"))));
  await pausa(12000);
  ok("S7 a los ~15 s aparece «Reparar»", await p.evaluate(() => !!document.getElementById("btnRepararCfe")));
  await ctx.close();
}

await navegador.close();
http1.close(); http2.close();
const malos = resultados.filter((r) => !r.ok);
console.log(`\n${resultados.length - malos.length}/${resultados.length} comprobaciones en Chromium pasan.`);
if (!process.env.SW_BANCO_DIR) rmSync(BASE_DIR, { recursive: true, force: true });
process.exit(malos.length ? 1 : 0);
