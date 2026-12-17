// Service worker del Analizador FV CFE.
//
// REESCRITO 2026-12-17 (correccion de fondo). Antes: "red primero, cache de respaldo POR
// ARCHIVO" -- cada archivo se pedia a la red y, si ese archivo fallaba, se rellenaba con
// la copia vieja guardada DE ESE ARCHIVO. Con un despliegue nuevo y una sola peticion
// fallida (red mala, 5xx) la app arrancaba con modulos de dos versiones distintas
// (ej. lote40Vista.js nuevo importando de util.js viejo) y la ventana "Lote de 40"
// quedaba en blanco. Ademas, una peticion fallida de CUALQUIER cosa (un modulo, un
// fetch) se contestaba con index.html -- un modulo recibia HTML.
//
// AHORA, cada version del service worker es un juego COMPLETO y COHERENTE:
//   1. install: baja TODOS los archivos de ARCHIVOS_APP_SHELL a un cache propio de esta
//      version (con reintentos). Si alguno no baja, la instalacion falla y sigue
//      mandando la version anterior ENTERA -- nunca una mezcla.
//   2. Los archivos del sitio se sirven SIEMPRE del cache de la version activa
//      (nunca de la red "por archivo" ni de caches de otras versiones).
//   3. Solo la pagina principal ("/") va red-primero, con limite de 4 s: si la red tarda
//      o falla se abre la copia de esta version. Si la red trae una pagina de una
//      version MAS NUEVA que este service worker (<meta name="cfe-version">), no se
//      mezcla: se sirve la copia de esta version y se pide actualizar el service worker.
//   4. index.html como respaldo SOLO para navegaciones (mode === "navigate"); jamas
//      como respuesta a un modulo u otro recurso.
//   5. Solo se guardan respuestas buenas (ok) y del mismo dominio. Lo de otro dominio
//      (Supabase, CDN) ni se intercepta; /acceso y /api/* tampoco (son del servidor).
//
// IMPORTANTE para quien despliegue: como los archivos salen del cache de la version, un
// despliegue SOLO llega a los usuarios si cambia CACHE_NOMBRE. No se hace a mano:
//   npm run sellar     (scripts/sellar_version.mjs: sube vNNN, la HUELLA y el <meta
//                       cfe-version> de index.html cuando cambia algun archivo de abajo)
// y `npm test` falla si se olvido.
//
// Los datos (clientes, cotizaciones) NUNCA pasan por aqui: viven en localStorage.

const CACHE_PREFIJO = "cfe-analizador-";
const CACHE_NOMBRE = "cfe-analizador-v160";
// HUELLA: e4795ff073a218850a6d5c0149fc5e35ca63747e (la escribe scripts/sellar_version.mjs)

const LIMITE_PAGINA_MS = 4000; // pagina principal: si la red no contesta en 4 s, copia guardada
const REINTENTOS_INSTALACION = 3;
const PARALELO_INSTALACION = 6; // no abrir 60 conexiones a la vez en una red mala

const ARCHIVOS_APP_SHELL = [
  "./",
  "index.html",
  "cliente.html",
  "lote40.html",
  "mislotes.html",
  "manifest.json",
  "css/styles.css",
  "css/vista-previa.css",
  "vista-previa.html",
  "vista-previa-compartida.html",
  "js/app.js",
  "js/vistaPrevia.js",
  "js/vistaPreviaCompartida.js",
  "js/vistaPreviaComun.js",
  "js/clienteForm.js",
  "js/lote40Vista.js",
  "js/lote40Resumen.js",
  "js/tarifas.js",
  "js/formularioRecibo.js",
  "js/formulariosPorTarifa.js",
  "js/archivosAPdf.js",
  "js/textosGlobales.js",
  "js/supabase.js",
  "js/motor.js",
  "js/recibo.js",
  "js/pdftext.js",
  "js/ocr.js",
  "js/leerRecibo.js",
  "js/bloques.js",
  "js/notas.js",
  "js/util.js",
  "js/charts.js",
  "js/clientes.js",
  "js/comercial.js",
  "js/resultado.js",
  "js/secciones.js",
  "js/propuesta.js",
  "js/propuestaDom.js",
  "js/resumen.js",
  "js/imagenes.js",
  "js/sembrador.js",
  "js/pdfComponents.js",
  "js/nube.js",
  "js/lote40.js",
  "js/lotesPropios.js",
  "js/mislotesVista.js",
  "js/serviciosExtra.js",
  "js/excel.js",
  "js/formatoFijo.js",
  "js/tarifaDoctrina.js",
  "js/identidadRecibo.js",
  "lib/jspdf.umd.min.js",
  "lib/pdf.min.js",
  "lib/pdf.worker.min.js",
  "lib/tesseract.min.js",
  "lib/tesseract-worker.min.js",
  "lib/exceljs.min.js",
  "lib/jszip.min.js",
  "assets/icon-192.png",
  "assets/icon-512.png",
  "assets/apple-touch-icon.png",
];

// La pagina principal se guarda con estas dos llaves (las dos formas de pedirla).
const LLAVES_PAGINA_PRINCIPAL = ["./", "index.html"];

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- instalacion

// Una respuesta que vino de una redireccion (Vercel con cleanUrls: lote40.html -> /lote40)
// NO se puede entregar a una navegacion; se reconstruye igual pero sin la marca.
async function sinRedireccion(resp) {
  if (!resp.redirected) return resp;
  return new Response(await resp.blob(), { status: resp.status, statusText: resp.statusText, headers: resp.headers });
}

async function bajarConReintentos(entrada) {
  let ultimoError;
  for (let intento = 1; intento <= REINTENTOS_INSTALACION; intento++) {
    const control = new AbortController();
    const temporizador = setTimeout(() => control.abort(), 30000);
    try {
      // cache: "reload" -- ignora el cache HTTP del navegador: el juego de esta version
      // se baja SIEMPRE fresco del servidor (si no, podria traer copias de otra version).
      const resp = await fetch(new Request(entrada, { cache: "reload", signal: control.signal }));
      if (!resp.ok) throw new Error(`${entrada}: HTTP ${resp.status}`);
      return { resp: await sinRedireccion(resp), urlFinal: resp.url };
    } catch (e) {
      ultimoError = e;
      if (intento < REINTENTOS_INSTALACION) await esperar(400 * intento);
    } finally {
      clearTimeout(temporizador);
    }
  }
  throw ultimoError;
}

function versionDePagina(texto) {
  const m = /<meta\s+name="cfe-version"\s+content="([^"]+)"/.exec(texto);
  return m ? m[1] : null;
}

async function instalar() {
  // 1) Se baja TODO a memoria sin tocar ningun cache; 2) solo cuando esta completo se
  // abre el cache de esta version y se guarda. Asi una instalacion que falla (o que sigue
  // reintentando) no deja ni siquiera un cache vacio de la version nueva.
  const pendientes = ARCHIVOS_APP_SHELL.filter((e) => e !== "index.html"); // "./" e index.html son la misma pagina: se baja una vez
  const resultados = [];
  let siguiente = 0;
  async function trabajador() {
    while (siguiente < pendientes.length) {
      const entrada = pendientes[siguiente++];
      // Un fallo (despues de los reintentos) tumba la instalacion completa.
      resultados.push({ entrada, ...(await bajarConReintentos(entrada)) });
    }
  }
  await Promise.all(Array.from({ length: PARALELO_INSTALACION }, trabajador));

  const aGuardar = []; // [llave, respuesta]
  for (const { entrada, resp, urlFinal } of resultados) {
    if (entrada === "./") {
      // Sin sesion, "/" redirige a /acceso: esa copia NO es el editor, no se guarda
      // (el editor se abre sin cache hasta que haya sesion; ver "Cerrar sesion").
      const texto = await resp.clone().text();
      const version = versionDePagina(texto);
      if (new URL(urlFinal).pathname === "/acceso" || version === null) continue;
      if (version !== CACHE_NOMBRE) {
        // Se desplego otra version mientras esta se instalaba: no se mezcla.
        throw new Error(`La pagina principal es ${version} y este service worker es ${CACHE_NOMBRE}`);
      }
      for (const llave of LLAVES_PAGINA_PRINCIPAL) aGuardar.push([llave, resp]);
      continue;
    }
    aGuardar.push([entrada, resp]);
    if (urlFinal && new URL(urlFinal).href !== new URL(entrada, self.location).href) aGuardar.push([urlFinal, resp]);
  }
  try {
    const cache = await caches.open(CACHE_NOMBRE);
    for (const [llave, resp] of aGuardar) await cache.put(llave, resp.clone());
  } catch (e) {
    await caches.delete(CACHE_NOMBRE); // (ej. sin espacio) nunca dejar un juego a medias
    throw e;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(instalar().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((nombres) =>
      Promise.all(nombres.filter((n) => n.startsWith(CACHE_PREFIJO) && n !== CACHE_NOMBRE).map((n) => caches.delete(n)))
    ).then(() => self.clients.claim())
  );
});

// ---------------------------------------------------------------- peticiones

function esPaginaPrincipal(pathname) {
  return pathname === "/" || pathname === "/index.html";
}

async function paginaPrincipal(event) {
  const cache = await caches.open(CACHE_NOMBRE);
  const guardada = await cache.match("./");
  const control = new AbortController();
  // Con copia guardada se espera a la red como maximo 4 s; sin copia (primera vez) se
  // espera lo que haga falta -- no hay nada que ofrecer en su lugar.
  const temporizador = guardada ? setTimeout(() => control.abort(), LIMITE_PAGINA_MS) : null;
  try {
    // cache: "no-store" -- pedido explicito del usuario, 2026-11-10: "Actualizar" debe
    // traer los cambios sin cerrar la app; la pagina principal no usa el cache HTTP.
    const resp = await fetch(event.request, { cache: "no-store", signal: control.signal });
    clearTimeout(temporizador);
    // Redireccion (sesion vencida -> /acceso), 401, 404...: decide el servidor.
    if (resp.type === "opaqueredirect" || (resp.status >= 300 && resp.status < 500)) return resp;
    if (!resp.ok) return guardada || resp; // 5xx
    const version = versionDePagina(await resp.clone().text());
    if (version && version !== CACHE_NOMBRE) {
      // La red ya sirve una version distinta de la de este service worker: su JS no
      // esta aqui. Se abre la copia de ESTA version (coherente) y se pide la nueva.
      self.registration.update().catch(() => {});
      return guardada || resp;
    }
    for (const llave of LLAVES_PAGINA_PRINCIPAL) cache.put(llave, resp.clone());
    return resp;
  } catch (e) {
    clearTimeout(temporizador);
    if (guardada) return guardada;
    return Response.error();
  }
}

async function desdeCache(request) {
  const cache = await caches.open(CACHE_NOMBRE); // SOLO el cache de esta version
  const guardada = await cache.match(request, { ignoreSearch: true });
  if (guardada) return guardada;
  // Fuera del juego precargado: se pide a la red y se guarda solo si es buena.
  try {
    const resp = await fetch(request);
    if (resp.ok && resp.type === "basic" && !resp.redirected) cache.put(request, resp.clone());
    return resp;
  } catch (e) {
    if (request.mode === "navigate") {
      // El respaldo index.html es SOLO para navegaciones, nunca para modulos ni datos.
      const indice = await cache.match("./");
      if (indice) return indice;
    }
    return Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  // Otro dominio (Supabase, CDN, fuentes): no se intercepta.
  if (url.origin !== self.location.origin) return;
  // Pantalla de acceso y endpoints de sesion: NUNCA pasan por este cache -- ni se sirven
  // de el ni se guardan en el (una copia vieja de /acceso atraparia en un login obsoleto).
  const { pathname } = url;
  if (pathname === "/acceso" || pathname === "/acceso.html" || pathname.startsWith("/api/")) return;
  event.respondWith(esPaginaPrincipal(pathname) ? paginaPrincipal(event) : desdeCache(request));
});
