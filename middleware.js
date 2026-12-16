// Acceso al editor interno (index.html, "Datos y recibo" + las secciones de la
// cotizacion) con pantalla de acceso propia (acceso.html) y sesion por cookie.
//
// Historia: el 2026-11-03 esto se protegio con HTTP Basic Auth (el dialogo nativo del
// navegador). Pedido explicito del usuario, 2026-12-16: ese dialogo no deja ver la
// contraseña mientras se teclea (Isaac se equivoco escribiendola a ciegas en el
// telefono y pidio un "ojito"). Ahora el login es una pagina de la propia app, con el
// ojito para mostrar/ocultar, y la sesion vive en una cookie firmada.
//
// COMO FUNCIONA (todo en el servidor, nada de la contraseña llega al navegador):
//   - La contraseña real vive SOLO en la variable de entorno ADMIN_PASSWORD de Vercel
//     (el usuario es fijo: "admin", sin distinguir mayusculas -- los teclados de
//     telefono suelen poner la primera letra en mayuscula).
//   - POST /api/login valida usuario+contraseña AQUI, en el servidor, y si coinciden
//     responde con una cookie de sesion. El JS de acceso.html solo manda lo tecleado y
//     muestra el resultado; no conoce ni compara ninguna contraseña.
//   - La cookie ("cfe_sesion") es HttpOnly (el JS de la pagina no puede leerla),
//     Secure, SameSite=Lax, y dura 30 dias para no pedir la contraseña a cada rato en
//     el telefono. Su valor es "admin.<expira>.<firma>", con firma HMAC-SHA256 usando
//     ADMIN_PASSWORD como llave: no se puede fabricar ni alargar sin conocer la
//     contraseña, y si ADMIN_PASSWORD cambia, todas las sesiones abiertas dejan de
//     valer solas.
//   - Cada peticion a "/" o "/index.html" valida esa cookie; sin cookie valida se
//     redirige a /acceso (ya no 401 con Basic Auth).
//   - POST /api/logout borra la cookie ("Cerrar sesion" en la barra superior).
//
// QUE SIGUE PUBLICO: cliente.html (el formulario que se le manda a terceros para que
// suban su propio recibo, nunca debe quedar detras de una contraseña) y TODOS los
// archivos compartidos (js/, css/, lib/, assets/, manifest.json, service-worker.js,
// favicon), mas lote40.html, mislotes.html y las vistas previas -- exactamente lo
// mismo que ya era publico con Basic Auth. Por eso el matcher lista SOLO las rutas de
// abajo en vez de intentar excluir todo lo demas con una regex negativa (ese enfoque
// ya causo un error real en otro proyecto -- ver administradorinvitamx, donde
// /manual.html quedo atrapado sin querer por el matcher viejo).
//
// Mientras ADMIN_PASSWORD no exista, NO se bloquea nada (el editor queda publico, igual
// que antes) -- para no dejarlo inaccesible por un olvido de configuracion.
//
// Todo usa solo APIs web estandar (Request/Response, crypto.subtle, TextEncoder) --
// corre igual en el runtime edge de Vercel y en Node (js/test_acceso.mjs lo prueba).
export const config = {
  matcher: ["/", "/index.html", "/acceso", "/acceso.html", "/api/login", "/api/logout"],
};

const USUARIO = "admin";
const COOKIE_NOMBRE = "cfe_sesion";
const DURACION_SESION_S = 30 * 24 * 60 * 60; // 30 dias
const LIMITE_CUERPO = 4096; // el login solo manda 2 campos cortos
const encoder = new TextEncoder();

async function hmacHex(llave, mensaje) {
  const k = await crypto.subtle.importKey("raw", encoder.encode(llave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", k, encoder.encode(mensaje));
  return Array.from(new Uint8Array(firma), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Comparacion en tiempo constante (las dos cadenas son hex de HMAC, misma longitud).
function iguales(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Compara usuario+contraseña tecleados contra los reales SIN comparar las cadenas en
// crudo: ambas se pasan por el mismo HMAC y se comparan los resultados.
async function credencialesValidas(usuario, clave, adminPassword) {
  const intento = await hmacHex(adminPassword, JSON.stringify([String(usuario).trim().toLowerCase(), String(clave)]));
  const real = await hmacHex(adminPassword, JSON.stringify([USUARIO, adminPassword]));
  return iguales(intento, real);
}

async function crearToken(adminPassword) {
  const expira = Math.floor(Date.now() / 1000) + DURACION_SESION_S;
  const datos = `${USUARIO}.${expira}`;
  return `${datos}.${await hmacHex(adminPassword, datos)}`;
}

async function tokenValido(token, adminPassword) {
  if (!token) return false;
  const partes = token.split(".");
  if (partes.length !== 3 || partes[0] !== USUARIO) return false;
  const expira = Number(partes[1]);
  if (!Number.isFinite(expira) || expira < Math.floor(Date.now() / 1000)) return false;
  return iguales(partes[2], await hmacHex(adminPassword, `${partes[0]}.${partes[1]}`));
}

function leerCookie(request, nombre) {
  const crudo = request.headers.get("cookie");
  if (!crudo) return null;
  for (const trozo of crudo.split(";")) {
    const i = trozo.indexOf("=");
    if (i > 0 && trozo.slice(0, i).trim() === nombre) return trozo.slice(i + 1).trim();
  }
  return null;
}

// "Secure" siempre, salvo en localhost sobre http (pruebas locales: el navegador no
// guardaria una cookie Secure ahi). En Vercel el sitio siempre va por https.
function atributosCookie(url, maxAge) {
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${local ? "" : "; Secure"}`;
}

function redirigir(url, destino, status, extraHeaders = {}) {
  return new Response(null, {
    status,
    headers: { Location: new URL(destino, url).toString(), "Cache-Control": "no-store", ...extraHeaders },
  });
}

function json(status, cuerpo, extraHeaders = {}) {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders },
  });
}

async function leerLogin(request) {
  const texto = await request.text();
  if (texto.length > LIMITE_CUERPO) return null;
  const tipo = (request.headers.get("content-type") || "").toLowerCase();
  try {
    if (tipo.includes("application/json")) {
      const d = JSON.parse(texto);
      return { usuario: d?.usuario ?? "", clave: d?.clave ?? "", deFormulario: false };
    }
    const p = new URLSearchParams(texto);
    return { usuario: p.get("usuario") ?? "", clave: p.get("clave") ?? "", deFormulario: true };
  } catch (e) {
    return null;
  }
}

async function manejarLogin(request, url, adminPassword) {
  if (request.method !== "POST") return json(405, { ok: false, error: "Método no permitido." }, { Allow: "POST" });
  // Defensa barata contra un formulario de otro sitio que intente iniciar sesion aqui.
  const origen = request.headers.get("origin");
  if (origen && origen !== "null") {
    let host = null;
    try { host = new URL(origen).host; } catch (e) { /* origen invalido => se rechaza abajo */ }
    if (host !== url.host) return json(403, { ok: false, error: "Origen no permitido." });
  }
  const datos = await leerLogin(request);
  if (!datos) return json(400, { ok: false, error: "Solicitud no válida." });

  if (!(await credencialesValidas(datos.usuario, datos.clave, adminPassword))) {
    // Pequeña pausa para frenar el ensayo masivo de contraseñas (el edge no guarda
    // estado entre peticiones, asi que no hay un contador de intentos).
    const pausa = Number(process.env.ACCESO_RETARDO_MS ?? 700);
    if (pausa > 0) await new Promise((r) => setTimeout(r, pausa));
    return datos.deFormulario
      ? redirigir(url, "/acceso?e=1", 303)
      : json(401, { ok: false, error: "Usuario o contraseña incorrectos." });
  }

  const cookie = `${COOKIE_NOMBRE}=${await crearToken(adminPassword)}; ${atributosCookie(url, DURACION_SESION_S)}`;
  return datos.deFormulario
    ? redirigir(url, "/", 303, { "Set-Cookie": cookie })
    : json(200, { ok: true }, { "Set-Cookie": cookie });
}

export default async function middleware(request) {
  const url = new URL(request.url);
  const ruta = url.pathname;
  const adminPassword = process.env.ADMIN_PASSWORD;

  // Sin ADMIN_PASSWORD configurada no se bloquea nada (ver arriba). La pantalla de
  // acceso no tiene sentido sin contraseña: se manda de vuelta al editor.
  if (!adminPassword) {
    if (ruta === "/api/login") return json(503, { ok: false, error: "El acceso no está configurado en el servidor." });
    if (ruta === "/api/logout") return json(200, { ok: true });
    if (ruta === "/acceso" || ruta === "/acceso.html") return redirigir(url, "/", 302);
    return;
  }

  if (ruta === "/api/login") return manejarLogin(request, url, adminPassword);

  if (ruta === "/api/logout") {
    if (request.method !== "POST") return json(405, { ok: false, error: "Método no permitido." }, { Allow: "POST" });
    return json(200, { ok: true }, { "Set-Cookie": `${COOKIE_NOMBRE}=; ${atributosCookie(url, 0)}` });
  }

  const conSesion = await tokenValido(leerCookie(request, COOKIE_NOMBRE), adminPassword);

  if (ruta === "/acceso" || ruta === "/acceso.html") {
    // Ya con sesion: no hay nada que hacer en la pantalla de acceso.
    return conSesion ? redirigir(url, "/", 302) : undefined;
  }

  // "/" y "/index.html": el editor.
  if (!conSesion) return redirigir(url, "/acceso", 302);
}
