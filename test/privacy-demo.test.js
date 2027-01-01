"use strict";
/* Regresión privacidad/demo (9 puntos): política PT/ES enlazada, aviso demo
 * visible por defecto, admin protegido y sin cobro/renovación en el sitio.
 * Corre el servidor real en modo memoria (sin DATABASE_URL). */
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("child_process");
const path = require("path");

const PORT = 3217;
const BASE = "http://127.0.0.1:" + PORT;
let child;

before(async () => {
  child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: Object.assign({}, process.env, {
      PORT: String(PORT),
      ADMIN_USER: "admin",
      ADMIN_PASSWORD: "test-only-password",
      DATABASE_URL: ""
    }),
    stdio: "ignore"
  });
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(BASE + "/healthz");
      if (r.ok) return;
    } catch (e) { /* todavía no escucha */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("el servidor no arrancó");
});

after(() => { if (child) child.kill(); });

test("privacidad PT/ES existe en ambas rutas y dice finalidad/proveedores/sin IA", async () => {
  for (const route of ["/privacidade", "/privacidad"]) {
    const r = await fetch(BASE + route);
    assert.equal(r.status, 200, route);
    const html = await r.text();
    assert.match(html, /Política de privacidade/);
    assert.match(html, /Política de privacidad/);
    assert.match(html, /Google Fonts/);
    assert.match(html, /PostgreSQL/);
    assert.match(html, /não usa inteligência artificial/);
    assert.match(html, /no usa inteligencia artificial/);
    assert.match(html, /renovação automática|renovación automática/);
    assert.doesNotMatch(html, /fonts\.googleapis\.com\/css/);
  }
});

test("sitio enlaza privacidad y muestra aviso demo (sin 'precio real')", async () => {
  const html = await (await fetch(BASE + "/")).text();
  assert.match(html, /href="\/privacidade"/);
  assert.match(html, /id="demo-banner"/);
  assert.match(html, /Versão de demonstração/);
  assert.match(html, /Perfil de demonstração/);
  assert.doesNotMatch(html, /Preço de verdade|Precio real/);
  assert.doesNotMatch(html, /gtag|googletagmanager|facebook\.net|localStorage/);
});

test("contenido público es demo por defecto y admin exige sesión", async () => {
  const content = await (await fetch(BASE + "/api/content")).json();
  assert.equal(content.demo, true);
  assert.ok(content.businesses.length > 0);
  const denied = await fetch(BASE + "/api/admin/content");
  assert.equal(denied.status, 401);
});

test("admin puede apagar el modo demo solo explícitamente", async () => {
  const login = await fetch(BASE + "/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "test-only-password" })
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const put = await fetch(BASE + "/api/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      pt: { founder: "R$ 11,50", regular: "R$ 14,70" },
      es: { founder: "$U 95", regular: "$U 120" },
      demo: false
    })
  });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).demo, false);
  const content = await (await fetch(BASE + "/api/content")).json();
  assert.equal(content.demo, false);
});
