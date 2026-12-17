// Pruebas del service worker, la red de seguridad "Reparar" y el sellado de version
// (2026-12-17). Sin navegador: el service worker real se ejecuta en un contexto `vm` con
// un Cache API y un fetch falsos. La prueba en Chromium de verdad (SW viejo + despliegue
// nuevo + un archivo que falla) esta en scripts/probar_sw_navegador.mjs.
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve, relative, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { estadoSellado, listaArchivos } from "../scripts/sellar_version.mjs";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const leer = (r) => readFileSync(resolve(RAIZ, r), "utf8");
let n = 0;
const prueba = async (nombre, fn) => { await fn(); n++; console.log("ok -", nombre); };

const SW = leer("service-worker.js");
const PRECACHE = listaArchivos(SW);

// ------------------------------------------------------------ estaticas

await prueba("la version esta sellada (huella al dia y <meta cfe-version> = CACHE_NOMBRE) -- si falla: npm run sellar", () => {
  const e = estadoSellado(RAIZ);
  assert.equal(e.huella, e.huellaGuardada, "cambio un archivo del cache sin correr `npm run sellar`: los usuarios NO recibirian el cambio");
  assert.equal(e.metaVersion, e.cacheNombre);
});

await prueba("todo archivo precargado existe, sin duplicados, y /acceso no esta (nunca se cachea)", () => {
  for (const a of PRECACHE) if (a !== "./") assert.ok(existsSync(resolve(RAIZ, a)), "falta " + a);
  assert.equal(new Set(PRECACHE).size, PRECACHE.length);
  assert.ok(!PRECACHE.some((a) => /acceso|api\//.test(a)));
});

function dependenciasDe(rutaRel) {
  // Imports estaticos y dinamicos relativos de un modulo.
  const texto = leer(rutaRel);
  const salida = [];
  for (const m of texto.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    salida.push(posix.normalize(posix.join(posix.dirname(rutaRel), m[1])));
  }
  return salida;
}

await prueba("el precache cubre TODO lo que cargan las paginas (incluidos import() dinamicos, p. ej. lote40Vista -> propuesta.js)", () => {
  const paginas = PRECACHE.filter((a) => a.endsWith(".html"));
  assert.ok(paginas.includes("lote40.html") && paginas.includes("index.html"));
  const necesarios = new Set();
  const visitados = new Set();
  const visitar = (modulo) => {
    if (visitados.has(modulo)) return;
    visitados.add(modulo);
    necesarios.add(modulo);
    for (const d of dependenciasDe(modulo)) visitar(d);
  };
  for (const p of paginas) {
    const html = leer(p);
    for (const m of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) {
      if (/^https?:/.test(m[1])) continue;
      necesarios.add(m[1]);
      if (/type="module"/.test(m[0])) visitar(m[1]);
    }
    for (const m of html.matchAll(/<link[^>]*\shref="([^"#]+)"/g)) if (!/^https?:/.test(m[1])) necesarios.add(m[1]);
  }
  const faltan = [...necesarios].filter((a) => !PRECACHE.includes(a));
  assert.deepEqual(faltan, [], "las paginas cargan archivos que el service worker no precarga: " + faltan.join(", "));
});

await prueba("la red de seguridad en linea es identica en index/lote40/mislotes y cada pagina marca __cfeArranco", () => {
  const bloques = ["index.html", "lote40.html", "mislotes.html"].map((p) => {
    const m = /<script id="redSeguridadCfe">[\s\S]*?<\/script>/.exec(leer(p));
    assert.ok(m, "falta la red de seguridad en " + p);
    return m[0];
  });
  assert.equal(bloques[1], bloques[0]);
  assert.equal(bloques[2], bloques[0]);
  const red = bloques[0];
  assert.ok(/cfe-analizador-/.test(red) && /unregister/.test(red) && /__cfeArranco/.test(red) && /15000/.test(red));
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(red), "la reparacion NO debe tocar el almacenamiento de datos");
  for (const f of ["js/app.js", "js/lote40Vista.js", "js/mislotesVista.js"]) assert.ok(/window\.__cfeArranco = true;\s*$/.test(leer(f)), f + " no marca arranco al final");
});

// ------------------------------------------------------------ service worker en vm

const ORIGEN = "https://sitio.test";
function resp(cuerpo, { status = 200, tipo = "text/html", url = ORIGEN + "/" } = {}) {
  const r = new Response(cuerpo, { status, headers: { "content-type": tipo } });
  Object.defineProperty(r, "url", { value: url });
  Object.defineProperty(r, "type", { value: "basic" }); // como una respuesta real del mismo dominio
  return r;
}

function montar({ fetchFalso, escala = 1 }) {
  const almacen = new Map(); // nombreCache -> Map(url -> {cuerpo, status, headers})
  const abiertos = [];
  const clave = (x) => {
    const u = new URL(typeof x === "string" ? x : x.url, ORIGEN + "/");
    return u;
  };
  function crearCache(nombre) {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    return {
      async put(k, r) { mapa.set(clave(k).href, { cuerpo: await r.clone().text(), status: r.status, headers: [...r.headers] }); },
      async match(k, op = {}) {
        let u = clave(k);
        for (const [kk, v] of mapa) {
          const ku = new URL(kk);
          const igual = op.ignoreSearch ? ku.origin + ku.pathname === u.origin + u.pathname : kk === u.href;
          if (igual) return new Response(v.cuerpo, { status: v.status, headers: v.headers });
        }
        return undefined;
      },
    };
  }
  const caches = {
    async open(nombre) { abiertos.push(nombre); return crearCache(nombre); },
    async keys() { return [...almacen.keys()]; },
    async delete(nombre) { return almacen.delete(nombre); },
  };
  const manejadores = {};
  const actualizaciones = [];
  const self = {
    location: new URL(ORIGEN + "/service-worker.js"),
    addEventListener: (t, fn) => { manejadores[t] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: { update: async () => { actualizaciones.push(1); } },
  };
  const contexto = vm.createContext({
    self, caches, fetch: (...a) => fetchFalso(...a), Response, Request: class extends Request { constructor(u, i) { super(new URL(u, ORIGEN + "/").href, i); } }, URL, Headers, AbortController, console,
    setTimeout: (fn, ms) => setTimeout(fn, ms / escala), clearTimeout,
  });
  vm.runInContext(SW, contexto);
  const nombreCache = /const CACHE_NOMBRE = "([^"]+)"/.exec(SW)[1];
  async function peticion(ruta, { mode = "cors", method = "GET", headers = {} } = {}) {
    const url = ruta.startsWith("http") ? ruta : ORIGEN + ruta;
    const request = { url, method, mode, headers: new Headers(headers), signal: null };
    let promesa = null;
    manejadores.fetch({ request, respondWith: (p) => { promesa = p; } });
    return promesa ? { interceptada: true, respuesta: await promesa } : { interceptada: false };
  }
  return { peticion, manejadores, almacen, caches, actualizaciones, nombreCache, self };
}

const PAGINA = (version) => `<!doctype html><meta name="cfe-version" content="${version}"><title>editor ${version}</title>`;
const NOMBRE = /const CACHE_NOMBRE = "([^"]+)"/.exec(SW)[1];

// fetch falso del sitio completo de esta version: todos los archivos del precache responden bien.
function sitioOk({ version = NOMBRE, fallan = {}, llamadas = [] } = {}) {
  return async (req) => {
    const url = new URL(typeof req === "string" ? req : req.url, ORIGEN + "/");
    llamadas.push(url.pathname);
    const f = fallan[url.pathname];
    if (f) { if (f.veces === undefined || f.veces-- > 0) { if (f.status) return resp("x", { status: f.status, url: url.href }); throw new TypeError("Failed to fetch"); } }
    const esPrincipal = url.pathname === "/" || url.pathname === "/index.html";
    return resp(esPrincipal ? PAGINA(version) : "contenido de " + url.pathname, { url: url.href, tipo: esPrincipal ? "text/html" : "text/javascript" });
  };
}

async function instalar(sw) {
  let p;
  sw.manejadores.install({ waitUntil: (x) => { p = x; } });
  return p;
}

await prueba("instalacion: baja el juego completo y lo guarda en el cache de SU version", async () => {
  const sw = montar({ fetchFalso: sitioOk() });
  await instalar(sw);
  const guardados = sw.almacen.get(NOMBRE);
  assert.ok(guardados);
  for (const a of PRECACHE.filter((x) => x !== "./")) assert.ok([...guardados.keys()].some((k) => k.endsWith("/" + a === "index.html" ? "/" : "/" + a)), "no se guardo " + a);
});

await prueba("instalacion: si UN archivo no baja (tras reintentos) la instalacion falla y NO queda un juego a medias", async () => {
  const sw = montar({ fetchFalso: sitioOk({ fallan: { "/js/util.js": {} } }), escala: 1000 });
  await assert.rejects(instalar(sw));
  assert.ok(!sw.almacen.has(NOMBRE), "quedo un cache parcial");
});

await prueba("instalacion: un fallo intermitente (2 de 3 intentos) se absorbe con reintentos", async () => {
  const sw = montar({ fetchFalso: sitioOk({ fallan: { "/js/util.js": { veces: 2 } } }), escala: 1000 });
  await instalar(sw);
  assert.ok(sw.almacen.get(NOMBRE).size > 50);
});

await prueba("instalacion: 5xx persistente en un archivo tambien tumba la instalacion", async () => {
  const sw = montar({ fetchFalso: sitioOk({ fallan: { "/js/motor.js": { status: 503 } } }), escala: 1000 });
  await assert.rejects(instalar(sw));
});

await prueba("instalacion: una pagina principal de OTRA version (despliegue a media instalacion) no se mezcla", async () => {
  const sw = montar({ fetchFalso: sitioOk({ version: "cfe-analizador-v9999" }) });
  await assert.rejects(instalar(sw), /v9999/);
  assert.ok(!sw.almacen.has(NOMBRE));
});

await prueba("instalacion: sin sesion ('/' redirige a /acceso, 200) no se guarda esa pantalla como editor", async () => {
  const base = sitioOk();
  const f = async (req) => {
    const u = new URL(typeof req === "string" ? req : req.url, ORIGEN + "/");
    if (u.pathname === "/") return resp("<html>login</html>", { url: ORIGEN + "/acceso" });
    return base(req);
  };
  const sw = montar({ fetchFalso: f });
  await instalar(sw);
  const claves = [...sw.almacen.get(NOMBRE).keys()];
  assert.ok(!claves.includes(ORIGEN + "/"), "se guardo la pantalla de acceso como index");
});

async function conSitioInstalado(opciones = {}) {
  const llamadas = [];
  let fetchActual = sitioOk({ llamadas });
  const sw = montar({ fetchFalso: (...a) => fetchActual(...a), escala: opciones.escala || 1000 });
  await instalar(sw);
  llamadas.length = 0;
  return { sw, llamadas, ponerFetch: (f) => { fetchActual = f; } };
}

await prueba("archivos del sitio: salen del cache de la version (cero peticiones a la red) aunque la red este caida", async () => {
  const { sw, llamadas, ponerFetch } = await conSitioInstalado();
  ponerFetch(async () => { throw new TypeError("offline"); });
  for (const r of ["/js/lote40Vista.js", "/js/util.js", "/js/propuesta.js?v=3", "/lib/jspdf.umd.min.js", "/css/styles.css"]) {
    const { interceptada, respuesta } = await sw.peticion(r);
    assert.ok(interceptada);
    assert.equal(respuesta.status, 200, r);
    assert.match(await respuesta.text(), /contenido de/);
  }
  assert.equal(llamadas.length, 0);
});

await prueba("cache coherente: tras un despliegue nuevo con UN archivo fallando, los demas siguen siendo de la version instalada", async () => {
  const { sw, ponerFetch } = await conSitioInstalado();
  ponerFetch(async (req) => { const u = new URL(req.url || req, ORIGEN); if (u.pathname === "/js/util.js") throw new TypeError("x"); return resp("NUEVO " + u.pathname, { url: u.href }); });
  for (const r of ["/js/lote40Vista.js", "/js/util.js"]) {
    const { respuesta } = await sw.peticion(r);
    assert.match(await respuesta.text(), /^contenido de /, r + " no debe salir de la red");
  }
});

await prueba("punto 2: un modulo que falla NO se contesta con index.html (error de red, no HTML)", async () => {
  const { sw, ponerFetch } = await conSitioInstalado();
  ponerFetch(async () => { throw new TypeError("offline"); });
  const { respuesta } = await sw.peticion("/js/archivo-no-precargado.js", { mode: "cors" });
  assert.equal(respuesta.type, "error");
  const otra = await sw.peticion("/datos/algo.json");
  assert.equal(otra.respuesta.type, "error");
});

await prueba("punto 2: index.html solo de respaldo para NAVEGACIONES a algo no precargado", async () => {
  const { sw, ponerFetch } = await conSitioInstalado();
  ponerFetch(async () => { throw new TypeError("offline"); });
  const { respuesta } = await sw.peticion("/ruta-desconocida", { mode: "navigate" });
  assert.equal(respuesta.status, 200);
  assert.match(await respuesta.text(), /editor /);
});

await prueba("punto 3: solo se guardan respuestas ok y del mismo dominio; un 404/500 no se guarda", async () => {
  const { sw, ponerFetch } = await conSitioInstalado();
  const antes = sw.almacen.get(NOMBRE).size;
  ponerFetch(async (req) => resp("no existe", { status: 404, url: req.url }));
  const r404 = await sw.peticion("/js/fantasma.js");
  assert.equal(r404.respuesta.status, 404);
  ponerFetch(async (req) => resp("error", { status: 500, url: req.url }));
  await sw.peticion("/js/otro-fantasma.js");
  assert.equal(sw.almacen.get(NOMBRE).size, antes, "se guardo una respuesta mala");
  ponerFetch(async (req) => resp("bueno", { url: req.url, tipo: "text/javascript" }));
  await sw.peticion("/js/nuevo-pero-bueno.js");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sw.almacen.get(NOMBRE).size, antes + 1);
});

await prueba("punto 3: Supabase y cualquier otro dominio NO se interceptan ni se guardan", async () => {
  const { sw } = await conSitioInstalado();
  const antes = sw.almacen.get(NOMBRE).size;
  for (const u of ["https://prchqgvwaepzmcohoehu.supabase.co/rest/v1/envios_cliente?select=*", "https://prchqgvwaepzmcohoehu.supabase.co/storage/v1/object/public/recibos/a.pdf", "https://cdn.otro.com/lib.js"]) {
    assert.equal((await sw.peticion(u)).interceptada, false, u);
  }
  assert.equal(sw.almacen.get(NOMBRE).size, antes);
});

await prueba("acceso: /acceso, /acceso.html y /api/* NO se interceptan (el SW v158 ya lo hacia; se conserva)", async () => {
  const { sw } = await conSitioInstalado();
  for (const r of ["/acceso", "/acceso.html", "/api/login", "/api/logout", "/api/lo-que-sea"]) assert.equal((await sw.peticion(r, { mode: r.startsWith("/acceso") ? "navigate" : "cors" })).interceptada, false, r);
  assert.equal((await sw.peticion("/api/login", { method: "POST" })).interceptada, false);
  // y nada de eso quedo guardado
  const claves = [...sw.almacen.get(NOMBRE).keys()];
  assert.ok(!claves.some((k) => /acceso|\/api\//.test(k)));
});

await prueba("pagina principal: red primero -- si responde, se sirve la de la red (y se refresca la copia)", async () => {
  const { sw, ponerFetch } = await conSitioInstalado();
  ponerFetch(async (req) => resp(PAGINA(NOMBRE) + "<!--fresca-->", { url: req.url }));
  const { respuesta } = await sw.peticion("/?cliente=1&proyecto=2", { mode: "navigate" });
  assert.match(await respuesta.text(), /fresca/);
  await new Promise((r) => setTimeout(r, 10));
  const copia = await (await sw.caches.open(NOMBRE)).match("./");
  assert.match(await copia.text(), /fresca/);
});

await prueba("pagina principal: red lenta (> 4 s) o caida -> copia guardada de esta version", async () => {
  const { sw, ponerFetch } = await conSitioInstalado({ escala: 1000 }); // 4 s -> 4 ms
  ponerFetch((req) => new Promise((_, rechazar) => { req.signal?.addEventListener?.("abort", () => rechazar(new TypeError("abortada"))); }));
  // el fetch falso de la principal recibe el `signal` por el segundo argumento
  let senal;
  ponerFetch((req, init) => new Promise((_, rechazar) => { senal = init?.signal; senal?.addEventListener("abort", () => rechazar(new TypeError("abortada"))); }));
  const t0 = Date.now();
  const lenta = await sw.peticion("/", { mode: "navigate" });
  assert.match(await lenta.respuesta.text(), /editor /);
  assert.ok(Date.now() - t0 < 1500);
  ponerFetch(async () => { throw new TypeError("offline"); });
  const caida = await sw.peticion("/index.html", { mode: "navigate" });
  assert.match(await caida.respuesta.text(), /editor /);
});

await prueba("pagina principal: la red trae una version MAS NUEVA -> se sirve la copia coherente y se pide actualizar el SW", async () => {
  const { sw, ponerFetch } = await conSitioInstalado();
  ponerFetch(async (req) => resp(PAGINA("cfe-analizador-v9999"), { url: req.url }));
  const { respuesta } = await sw.peticion("/", { mode: "navigate" });
  assert.ok((await respuesta.text()).includes(NOMBRE));
  assert.equal(sw.actualizaciones.length, 1);
  const copia = await (await sw.caches.open(NOMBRE)).match("./");
  assert.ok((await copia.text()).includes(NOMBRE), "la copia guardada se contamino con la version nueva");
});

await prueba("pagina principal: sesion vencida (redireccion / 401) la decide el servidor, no se tapa con la copia ni se guarda", async () => {
  const { sw, ponerFetch } = await conSitioInstalado();
  const copiaAntes = await (await sw.caches.open(NOMBRE)).match("./");
  const textoAntes = await copiaAntes.text();
  ponerFetch(async (req) => { const r = new Response(null, { status: 302, headers: { location: "/acceso" } }); return r; });
  const a = await sw.peticion("/", { mode: "navigate" });
  assert.equal(a.respuesta.status, 302);
  ponerFetch(async (req) => resp("no autorizado", { status: 401, url: req.url }));
  const b = await sw.peticion("/", { mode: "navigate" });
  assert.equal(b.respuesta.status, 401);
  const copiaDespues = await (await sw.caches.open(NOMBRE)).match("./");
  assert.equal(await copiaDespues.text(), textoAntes);
});

await prueba("activate: borra caches cfe-analizador-* de otras versiones y no toca las ajenas", async () => {
  const sw = montar({ fetchFalso: sitioOk() });
  await sw.caches.open("cfe-analizador-v1"); await sw.caches.open("cfe-analizador-v158"); await sw.caches.open(NOMBRE); await sw.caches.open("otra-cosa");
  let p; sw.manejadores.activate({ waitUntil: (x) => { p = x; } });
  await p;
  assert.deepEqual((await sw.caches.keys()).sort(), [NOMBRE, "otra-cosa"].sort());
});

// ------------------------------------------------------------ supabase.js: tiempos limite

await prueba("supabase.js: cada llamada lleva signal con limite de 10 s (subidas 60 s) y avisa en espanol al agotarse", async () => {
  const supa = await import("../js/supabase.js");
  assert.equal(supa.LIMITE_SUPABASE_MS, 10000);
  const pedidos = [];
  const timeoutOriginal = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => { // se registra el limite pedido y se dispara a los 20 ms (el timer real de Node no mantiene vivo el proceso)
    pedidos.push(ms);
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException("timeout", "TimeoutError")), 20);
    return c.signal;
  };
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = (url, init) => new Promise((_, rechazar) => init.signal.addEventListener("abort", () => rechazar(init.signal.reason)));
  try {
    const casos = [
      () => supa.supabaseListar("t", "a=b"),
      () => supa.supabaseInsertar("t", { a: 1 }),
      () => supa.supabaseActualizar("t", 1, { a: 1 }),
      () => supa.supabaseEliminar("t", 1),
      () => supa.supabaseActualizarPorFiltro("t", "x=eq.1", {}),
      () => supa.supabaseEliminarPorFiltro("t", "x=eq.1"),
      () => supa.supabaseUpsertar("t", {}, "id"),
      () => supa.supabaseEliminarArchivo("a/b.pdf"),
      () => supa.supabaseListarArchivos("cotizaciones"),
    ];
    for (const c of casos) await assert.rejects(c(), /La nube no respondió en 10 s/);
    await assert.rejects(supa.supabaseSubirArchivo("cotizaciones", new File(["x"], "a.pdf", { type: "application/pdf" })), /La nube no respondió en 60 s/);
    assert.deepEqual(pedidos, [...casos.map(() => 10000), 60000]);
  } finally {
    AbortSignal.timeout = timeoutOriginal;
    globalThis.fetch = fetchOriginal;
  }
});

console.log(`\n${n} pruebas de service worker / red de seguridad / supabase: OK`);
