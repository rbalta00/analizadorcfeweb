// Pruebas de middleware.js (pantalla de acceso + sesion por cookie, 2026-12-16).
// Se llama al middleware real con Request/Response de Node -- sin servidor ni red.
import assert from "node:assert/strict";

process.env.ACCESO_RETARDO_MS = "0"; // sin la pausa anti-fuerza-bruta en las pruebas
const PW = "clave-de-prueba-123";
process.env.ADMIN_PASSWORD = PW;
const { default: middleware, config } = await import("../middleware.js");

const BASE = "https://analizador.test";
const req = (ruta, { method = "GET", headers = {}, body } = {}) => new Request(BASE + ruta, { method, headers, body });
const login = (usuario, clave, extra = {}) =>
  middleware(req("/api/login", { method: "POST", headers: { "content-type": "application/json", ...extra }, body: JSON.stringify({ usuario, clave }) }));
const cookieDe = (res) => (res.headers.get("set-cookie") || "").split(";")[0];

let n = 0;
const prueba = async (nombre, fn) => { await fn(); n++; console.log("ok -", nombre); };

await prueba("matcher cubre el editor y los endpoints, y NO cliente.html ni archivos compartidos", () => {
  for (const r of ["/", "/index.html", "/acceso", "/api/login", "/api/logout"]) assert.ok(config.matcher.includes(r), r);
  for (const r of ["/cliente.html", "/cliente", "/js/app.js", "/css/styles.css", "/service-worker.js", "/manifest.json", "/lote40.html"])
    assert.ok(!config.matcher.includes(r), r + " no debe estar protegida");
});

await prueba("sin cookie, / e /index.html redirigen a /acceso (302, no-store) -- ya no 401 Basic", async () => {
  for (const ruta of ["/", "/index.html"]) {
    const res = await middleware(req(ruta));
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), BASE + "/acceso");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("www-authenticate"), null);
  }
});

await prueba("cookie basura, manipulada, expirada o de otra contraseña: se rechaza", async () => {
  const buena = cookieDe(await login("admin", PW));
  const valor = buena.split("=")[1];
  const [u, exp, firma] = valor.split(".");
  const malas = [
    "cfe_sesion=basura",
    `cfe_sesion=${u}.${Number(exp) + 99999}.${firma}`,          // alargada sin re-firmar
    `cfe_sesion=${u}.${exp}.${"0".repeat(firma.length)}`,        // firma falsa
    `cfe_sesion=otro.${exp}.${firma}`,                           // otro usuario
    `cfe_sesion=${u}.${Math.floor(Date.now() / 1000) - 10}.${firma}`, // expirada (la firma ya no coincide tampoco)
  ];
  for (const c of malas) {
    const res = await middleware(req("/", { headers: { cookie: c } }));
    assert.equal(res?.status, 302, c);
  }
  // misma cookie buena pero la contraseña del servidor cambio => todas las sesiones caen
  process.env.ADMIN_PASSWORD = "otra-clave";
  assert.equal((await middleware(req("/", { headers: { cookie: buena } })))?.status, 302);
  process.env.ADMIN_PASSWORD = PW;
});

await prueba("login con contraseña o usuario incorrectos: 401 con mensaje y SIN cookie", async () => {
  for (const [u, c] of [["admin", "mal"], ["admin", ""], ["otro", PW], ["admin", PW + " "]]) {
    const res = await login(u, c);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("set-cookie"), null);
    const d = await res.json();
    assert.equal(d.ok, false);
    assert.match(d.error, /incorrectos/);
  }
});

await prueba("login correcto: cookie HttpOnly+Secure+SameSite=Lax, ~30 dias, y la contraseña no viaja en la respuesta", async () => {
  const res = await login("admin", PW);
  assert.equal(res.status, 200);
  const sc = res.headers.get("set-cookie");
  assert.match(sc, /^cfe_sesion=admin\.\d+\.[0-9a-f]{64};/);
  assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Lax/); assert.match(sc, /Path=\//);
  assert.match(sc, /Max-Age=2592000/);
  assert.ok(!sc.includes(PW) && !(await res.clone().text()).includes(PW));
});

await prueba("usuario sin importar mayusculas (teclado de telefono): Admin / ADMIN entran", async () => {
  assert.equal((await login("Admin", PW)).status, 200);
  assert.equal((await login(" ADMIN ", PW)).status, 200);
});

await prueba("con cookie valida: / pasa (undefined) y /acceso manda de vuelta al editor", async () => {
  const c = cookieDe(await login("admin", PW));
  assert.equal(await middleware(req("/", { headers: { cookie: c } })), undefined);
  assert.equal(await middleware(req("/index.html", { headers: { cookie: `x=1; ${c}; y=2` } })), undefined);
  const res = await middleware(req("/acceso", { headers: { cookie: c } }));
  assert.equal(res.status, 302); assert.equal(res.headers.get("location"), BASE + "/");
});

await prueba("sin cookie, /acceso pasa (se sirve acceso.html)", async () => {
  assert.equal(await middleware(req("/acceso")), undefined);
});

await prueba("login por formulario sin JS: 303 al editor (con cookie) o a /acceso?e=1 (sin cookie)", async () => {
  const f = (clave) => middleware(req("/api/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ usuario: "admin", clave }).toString() }));
  const ok = await f(PW);
  assert.equal(ok.status, 303); assert.equal(ok.headers.get("location"), BASE + "/"); assert.match(ok.headers.get("set-cookie"), /^cfe_sesion=/);
  const mal = await f("mal");
  assert.equal(mal.status, 303); assert.equal(mal.headers.get("location"), BASE + "/acceso?e=1"); assert.equal(mal.headers.get("set-cookie"), null);
});

await prueba("logout borra la cookie (Max-Age=0); solo POST", async () => {
  const res = await middleware(req("/api/logout", { method: "POST" }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie"), /^cfe_sesion=;.*Max-Age=0/);
  assert.equal((await middleware(req("/api/logout"))).status, 405);
  assert.equal((await middleware(req("/api/login"))).status, 405);
});

await prueba("login desde otro origen (CSRF) y cuerpos malos se rechazan", async () => {
  assert.equal((await login("admin", PW, { origin: "https://malo.example" })).status, 403);
  assert.equal((await login("admin", PW, { origin: BASE })).status, 200);
  const roto = await middleware(req("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{no es json" }));
  assert.equal(roto.status, 400);
  const grande = await middleware(req("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: "admin", clave: "x".repeat(10000) }) }));
  assert.equal(grande.status, 400);
});

await prueba("sin ADMIN_PASSWORD: no se bloquea nada (como antes) y el login avisa", async () => {
  delete process.env.ADMIN_PASSWORD;
  assert.equal(await middleware(req("/")), undefined);
  assert.equal(await middleware(req("/index.html")), undefined);
  assert.equal((await middleware(req("/acceso"))).headers.get("location"), BASE + "/");
  assert.equal((await login("admin", "x")).status, 503);
  process.env.ADMIN_PASSWORD = PW;
});

console.log(`\n${n} pruebas de acceso OK`);
