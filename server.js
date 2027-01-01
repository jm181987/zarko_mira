"use strict";
/*
 * MiraMais / MiraMás — servidor mínimo (http nativo de Node + pg).
 * - Sitio público:  GET /            (public/index.html)
 * - Privacidad:     GET /privacidade y /privacidad (public/privacidade.html, PT/ES)
 * - Panel admin:    GET /admin       (public/admin.html)
 * - API pública:    GET /api/content, POST /api/flash/:id/reserve
 * - API admin:      /api/admin/*     (cookie de sesión firmada)
 * - Salud:          GET /healthz
 *
 * Variables de entorno (ver .env.example y README.md):
 *   PORT, DATABASE_URL, ADMIN_USER, ADMIN_PASSWORD, SESSION_SECRET
 * Nunca se hardcodean credenciales. Sin DATABASE_URL funciona en memoria
 * (solo para desarrollo/prueba; en producción Coolify debe tenerla).
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = parseInt(process.env.PORT || "3000", 10);
const PUBLIC_DIR = path.join(__dirname, "public");
/* Favicon/OG en base64 (assets-data.js): se decodifican una vez al arrancar. */
const ASSETS = require(path.join(PUBLIC_DIR, "assets-data.js"));
const ASSET_BUFFERS = {};
for (const key of Object.keys(ASSETS)) ASSET_BUFFERS[key] = Buffer.from(ASSETS[key], "base64");
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
/* Si falta SESSION_SECRET se deriva de ADMIN_PASSWORD (nunca un valor fijo
 * en el código). Igual se recomienda definir SESSION_SECRET propio. */
const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  (ADMIN_PASSWORD
    ? crypto.createHash("sha256").update("miramais-session:" + ADMIN_PASSWORD).digest("hex")
    : "");
const SESSION_COOKIE = "mm_session";
const SESSION_MAX_AGE = 7 * 24 * 60 * 60; // 7 días

/* ================= datos semilla (exactos del HTML original) ================= */
const SEED_CATEGORIES = [
  { id: "comer", pt: "Comer", es: "Comer", icon: '<path d="M5 3v7a2 2 0 0 0 2 2h0a2 2 0 0 0 2-2V3M7 3v18M17 3c-1.7 1.2-2.5 3.4-2.5 6 0 2 .8 3 2.5 3v9"/>', sort_order: 1, active: true },
  { id: "comprar", pt: "Comprar", es: "Comprar", icon: '<path d="M5 8h14l-1.2 12.2a1.8 1.8 0 0 1-1.8 1.8H8a1.8 1.8 0 0 1-1.8-1.8L5 8Z"/><path d="M8.5 10V6.5a3.5 3.5 0 0 1 7 0V10"/>', sort_order: 2, active: true },
  { id: "beleza", pt: "Beleza", es: "Belleza", icon: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.8 20 19M8.5 16.2 20 5"/>', sort_order: 3, active: true },
  { id: "treino", pt: "Treino", es: "Entrenar", icon: '<path d="M7 8v8M17 8v8M4 10v4M20 10v4M7 12h10"/>', sort_order: 4, active: true },
  { id: "mais", pt: "Mais", es: "Más", icon: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>', sort_order: 5, active: true }
];

const SEED_BUSINESSES = [
  { id: 1, cat: "comer", pct: 20, color: "linear-gradient(140deg,#123f74,#071a33)", glyph: "M5 3v7a2 2 0 0 0 4 0V3M7 3v18M17 3c-1.7 1.2-2.5 3.4-2.5 6 0 2 .8 3 2.5 3v9",
    name: { pt: "Burger da Fronteira", es: "Burger de la Frontera" }, kind: { pt: "Hamburgueria", es: "Hamburguesería" }, city: "Rivera",
    offer: { pt: "20% em todos os combos, de segunda a quinta.", es: "20% en todos los combos, de lunes a jueves." }, sort_order: 1, active: true },
  { id: 2, cat: "comer", pct: 15, color: "linear-gradient(140deg,#0d6e3f,#07331d)", glyph: "M12 3a9 9 0 1 0 9 9M12 3v9l6.5-6.5M12 3a9 9 0 0 1 9 9h-9",
    name: { pt: "Pizzaria Boa Praça", es: "Pizzería Buena Plaza" }, kind: { pt: "Pizzaria", es: "Pizzería" }, city: "Sant'Ana do Livramento",
    offer: { pt: "15% na pizza família + refri grátis no salão.", es: "15% en la pizza familiar + refresco gratis en el local." }, sort_order: 2, active: true },
  { id: 3, cat: "comprar", pct: 25, color: "linear-gradient(140deg,#5b2a86,#241040)", glyph: "M5 8h14l-1.2 12.2a1.8 1.8 0 0 1-1.8 1.8H8a1.8 1.8 0 0 1-1.8-1.8L5 8ZM8.5 10V6.5a3.5 3.5 0 0 1 7 0V10",
    name: { pt: "Loja Vitrine Sul", es: "Tienda Vitrina Sur" }, kind: { pt: "Moda e calçados", es: "Moda y calzado" }, city: "Rivera",
    offer: { pt: "25% em peças selecionadas, todo mês.", es: "25% en prendas seleccionadas, todo el mes." }, sort_order: 3, active: true },
  { id: 4, cat: "beleza", pct: 30, color: "linear-gradient(140deg,#a4135c,#4a0a2c)", glyph: "M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm2.5-7.2L20 19M8.5 16.2 20 5",
    name: { pt: "Studio Corte Certo", es: "Studio Corte Justo" }, kind: { pt: "Barbearia e salão", es: "Barbería y salón" }, city: "Sant'Ana do Livramento",
    offer: { pt: "30% no corte de terça a quinta, com hora marcada.", es: "30% en el corte de martes a jueves, con cita." }, sort_order: 4, active: true },
  { id: 5, cat: "treino", pct: 40, color: "linear-gradient(140deg,#0b6e8c,#05303f)", glyph: "M7 8v8M17 8v8M4 10v4M20 10v4M7 12h10",
    name: { pt: "Academia Corpo Livre", es: "Gimnasio Cuerpo Libre" }, kind: { pt: "Academia", es: "Gimnasio" }, city: "Rivera",
    offer: { pt: "40% na primeira mensalidade e matrícula grátis.", es: "40% en la primera mensualidad y matrícula gratis." }, sort_order: 5, active: true },
  { id: 6, cat: "mais", pct: 10, color: "linear-gradient(140deg,#0d7a52,#063d29)", glyph: "M12 4v16M4 12h16",
    name: { pt: "Farmácia Saúde Já", es: "Farmacia Salud Ya" }, kind: { pt: "Farmácia", es: "Farmacia" }, city: "Sant'Ana do Livramento",
    offer: { pt: "10% em perfumaria e higiene, todo dia.", es: "10% en perfumería e higiene, todos los días." }, sort_order: 6, active: true },
  { id: 7, cat: "mais", pct: 20, color: "linear-gradient(140deg,#8c5a0b,#3f2805)", glyph: "M7 10a2.2 2.2 0 1 0 0-4.4A2.2 2.2 0 0 0 7 10Zm10 0a2.2 2.2 0 1 0 0-4.4A2.2 2.2 0 0 0 17 10ZM12 8a2.4 2.4 0 1 0 0-4.8A2.4 2.4 0 0 0 12 8Zm0 4c3 0 5.5 2.2 5.5 4.7 0 1.9-1.6 3.3-3.7 3.3-1 0-1.2-.3-1.8-.3s-.8.3-1.8.3c-2.1 0-3.7-1.4-3.7-3.3C6.5 14.2 9 12 12 12Z",
    name: { pt: "Pet Amigo Fiel", es: "Pet Amigo Fiel" }, kind: { pt: "Pet shop", es: "Pet shop" }, city: "Rivera",
    offer: { pt: "20% no banho e tosa de segunda a quarta.", es: "20% en baño y corte de lunes a miércoles." }, sort_order: 7, active: true },
  { id: 8, cat: "comprar", pct: 35, color: "linear-gradient(140deg,#274b8f,#0d1f42)", glyph: "M3 12c2.5-3.5 5.5-5 9-5s6.5 1.5 9 5c-2.5 3.5-5.5 5-9 5s-6.5-1.5-9-5Zm9 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
    name: { pt: "Ótica Olhar Claro", es: "Óptica Mirada Clara" }, kind: { pt: "Ótica", es: "Óptica" }, city: "Sant'Ana do Livramento",
    offer: { pt: "35% em armações selecionadas na compra da lente.", es: "35% en armazones seleccionados con la compra del lente." }, sort_order: 8, active: true }
];

const SEED_FLASH = [
  { id: "f1", qty: 7, color: "linear-gradient(140deg,#5b2a86,#241040)", glyph: "M4 16c4-1 7-3.5 9-7l2 3 5 1.5V17a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-1Z",
    title: { pt: "Tênis de corrida (pares selecionados)", es: "Zapatillas de correr (pares seleccionados)" },
    shop: { pt: "Loja Vitrine Sul · Rivera", es: "Tienda Vitrina Sur · Rivera" },
    from: { pt: 399.90, es: 3290 }, to: { pt: 239.90, es: 1990 }, sort_order: 1, active: true },
  { id: "f2", qty: 12, color: "linear-gradient(140deg,#0d6e3f,#07331d)", glyph: "M12 3a9 9 0 1 0 9 9M12 3v9l6.5-6.5M12 3a9 9 0 0 1 9 9h-9",
    title: { pt: "Pizza família + borda recheada", es: "Pizza familiar + borde relleno" },
    shop: { pt: "Pizzaria Boa Praça · Livramento", es: "Pizzería Buena Plaza · Livramento" },
    from: { pt: 89.90, es: 740 }, to: { pt: 54.90, es: 450 }, sort_order: 2, active: true },
  { id: "f3", qty: 5, color: "linear-gradient(140deg,#a4135c,#4a0a2c)", glyph: "M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm2.5-7.2L20 19M8.5 16.2 20 5",
    title: { pt: "Corte + barba completa", es: "Corte + barba completa" },
    shop: { pt: "Studio Corte Certo · Livramento", es: "Studio Corte Justo · Livramento" },
    from: { pt: 70, es: 580 }, to: { pt: 39.90, es: 330 }, sort_order: 3, active: true }
];

const SEED_PRICES = {
  pt: { founder: "R$ 11,50", regular: "R$ 14,70" },
  es: { founder: "$U 95", regular: "$U 120" }
};

/* ================= utilidades ================= */
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
function sortByOrder(list) {
  return list.slice().sort(function (a, b) {
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    return String(a.id) < String(b.id) ? -1 : 1;
  });
}
function publicContent(data) {
  return {
    categories: sortByOrder(data.categories.filter((c) => c.active)),
    businesses: sortByOrder(data.businesses.filter((b) => b.active)),
    flash: sortByOrder(data.flash.filter((f) => f.active)),
    prices: data.prices,
    /* Modo demostración: por defecto SÍ (contenido semilla). Solo pasa a
     * false cuando la administración lo desmarca en /admin tras cargar
     * empresas/ofertas/precios reales. */
    demo: data.demo !== false
  };
}
function adminContent(data) {
  return {
    categories: sortByOrder(data.categories),
    businesses: sortByOrder(data.businesses),
    flash: sortByOrder(data.flash),
    prices: data.prices,
    demo: data.demo !== false
  };
}

/* ================= validación ================= */
function reqStr(v, field, max) {
  if (typeof v !== "string" || !v.trim()) throw httpError(400, "Falta el campo requerido: " + field);
  const s = v.trim();
  if (s.length > (max || 600)) throw httpError(400, "Campo demasiado largo: " + field);
  return s;
}
function reqPair(v, field, max) {
  if (!v || typeof v !== "object") throw httpError(400, "Falta el campo requerido: " + field);
  return { pt: reqStr(v.pt, field + " (PT)", max), es: reqStr(v.es, field + " (ES)", max) };
}
function reqNum(v, field, min, max) {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : Number(v);
  if (!Number.isFinite(n)) throw httpError(400, "Debe ser un número: " + field);
  if (min !== undefined && n < min) throw httpError(400, field + " debe ser >= " + min);
  if (max !== undefined && n > max) throw httpError(400, field + " debe ser <= " + max);
  return n;
}
function reqInt(v, field, min, max) {
  const n = reqNum(v, field, min, max);
  if (!Number.isInteger(n)) throw httpError(400, field + " debe ser un entero");
  return n;
}
function optBool(v, def) { return v === undefined ? def : !!v; }
function optOrder(v) { return v === undefined || v === "" ? 0 : reqInt(v, "Orden", -100000, 100000); }

function validateCategory(body) {
  const id = reqStr(body.id, "Id de categoría", 40).toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(id)) throw httpError(400, "El id de categoría solo admite letras, números, guion y guion bajo");
  return {
    id: id,
    pt: reqStr(body.pt, "Etiqueta PT", 60),
    es: reqStr(body.es, "Etiqueta ES", 60),
    icon: reqStr(body.icon, "Icono SVG", 2000),
    sort_order: optOrder(body.sort_order),
    active: optBool(body.active, true)
  };
}
function validateBusiness(body) {
  return {
    cat: reqStr(body.cat, "Categoría", 40),
    pct: reqInt(body.pct, "% de descuento", 0, 100),
    color: reqStr(body.color, "Color/gradiente", 300),
    glyph: reqStr(body.glyph, "Glyph SVG (path d)", 3000),
    name: reqPair(body.name, "Nombre", 120),
    kind: reqPair(body.kind, "Rubro", 120),
    city: reqStr(body.city, "Ciudad", 120),
    offer: reqPair(body.offer, "Oferta", 400),
    sort_order: optOrder(body.sort_order),
    active: optBool(body.active, true)
  };
}
function validateFlash(body) {
  const from = {
    pt: reqNum(body.from && body.from.pt, "Precio desde PT", 0),
    es: reqNum(body.from && body.from.es, "Precio desde ES", 0)
  };
  const to = {
    pt: reqNum(body.to && body.to.pt, "Precio hasta PT", 0),
    es: reqNum(body.to && body.to.es, "Precio hasta ES", 0)
  };
  return {
    qty: reqInt(body.qty, "Cantidad", 0, 1000000),
    color: reqStr(body.color, "Color/gradiente", 300),
    glyph: reqStr(body.glyph, "Glyph SVG (path d)", 3000),
    title: reqPair(body.title, "Título", 200),
    shop: reqPair(body.shop, "Comercio", 200),
    from: from,
    to: to,
    sort_order: optOrder(body.sort_order),
    active: optBool(body.active, true)
  };
}
function validatePrices(body) {
  if (!body || typeof body !== "object") throw httpError(400, "Faltan los precios");
  return {
    pt: {
      founder: reqStr(body.pt && body.pt.founder, "Precio fundador PT", 40),
      regular: reqStr(body.pt && body.pt.regular, "Precio regular PT", 40)
    },
    es: {
      founder: reqStr(body.es && body.es.founder, "Precio fundador ES", 40),
      regular: reqStr(body.es && body.es.regular, "Precio regular ES", 40)
    }
  };
}
const VALIDATORS = { categories: validateCategory, businesses: validateBusiness, flash: validateFlash };

/* ================= store en memoria (sin DATABASE_URL) ================= */
class MemoryStore {
  constructor() {
    this.mode = "memory";
    this.data = {
      categories: clone(SEED_CATEGORIES),
      businesses: clone(SEED_BUSINESSES),
      flash: clone(SEED_FLASH),
      prices: clone(SEED_PRICES),
      demo: true
    };
  }
  async init() {}
  async getAll() { return clone(this.data); }
  async reserve(id) {
    const f = this.data.flash.find((x) => String(x.id) === String(id));
    if (!f || !f.active) throw httpError(404, "Queima no encontrada");
    if (f.qty <= 0) throw httpError(409, "Sin stock");
    f.qty -= 1;
    return { id: f.id, qty: f.qty };
  }
  async create(entity, item) {
    const list = this.data[entity];
    if (entity === "categories") {
      if (list.some((x) => x.id === item.id)) throw httpError(409, "Ya existe una categoría con ese id");
    } else if (entity === "businesses") {
      item.id = list.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
    } else if (entity === "flash") {
      item.id = "f" + Date.now().toString(36) + crypto.randomBytes(2).toString("hex");
    }
    list.push(clone(item));
    return clone(item);
  }
  async update(entity, id, item) {
    const list = this.data[entity];
    const idx = list.findIndex((x) => String(x.id) === String(id));
    if (idx < 0) throw httpError(404, "No encontrado");
    item.id = list[idx].id;
    list[idx] = clone(item);
    return clone(item);
  }
  async remove(entity, id) {
    const list = this.data[entity];
    const idx = list.findIndex((x) => String(x.id) === String(id));
    if (idx < 0) throw httpError(404, "No encontrado");
    list.splice(idx, 1);
  }
  async setPrices(prices, demo) {
    this.data.prices = clone(prices);
    if (demo !== undefined) this.data.demo = !!demo;
    return clone(prices);
  }
}

/* ================= store PostgreSQL ================= */
function pgConfig(databaseUrl) {
  let sslmode = (process.env.PGSSLMODE || "").toLowerCase();
  let connectionString = databaseUrl;
  try {
    const u = new URL(databaseUrl);
    if (u.searchParams.get("sslmode")) sslmode = u.searchParams.get("sslmode").toLowerCase();
    u.searchParams.delete("sslmode");
    connectionString = u.toString();
  } catch (e) { /* si la URL no parsea, pg dará el error al conectar */ }
  let ssl = false;
  if (sslmode === "require" || sslmode === "prefer" || sslmode === "verify-ca") {
    ssl = { rejectUnauthorized: false };
  } else if (sslmode === "verify-full") {
    ssl = { rejectUnauthorized: true };
  }
  /* Por defecto (IP directa, sin sslmode): sin SSL, para no romper la conexión. */
  return { connectionString: connectionString, ssl: ssl, max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 };
}

class PgStore {
  constructor(databaseUrl) {
    this.mode = "postgres";
    const { Pool } = require("pg");
    this.pool = new Pool(pgConfig(databaseUrl));
    this.pool.on("error", (err) => console.error("[pg] error de pool:", err.message));
  }
  async init() {
    const q = (sql, params) => this.pool.query(sql, params);
    await q(`CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY, label_pt TEXT NOT NULL, label_es TEXT NOT NULL,
      icon TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0,
      active BOOLEAN NOT NULL DEFAULT TRUE)`);
    await q(`CREATE TABLE IF NOT EXISTS businesses (
      id SERIAL PRIMARY KEY, category_id TEXT NOT NULL, pct INTEGER NOT NULL,
      color TEXT NOT NULL, glyph TEXT NOT NULL,
      name_pt TEXT NOT NULL, name_es TEXT NOT NULL,
      kind_pt TEXT NOT NULL, kind_es TEXT NOT NULL, city TEXT NOT NULL,
      offer_pt TEXT NOT NULL, offer_es TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT TRUE)`);
    await q(`CREATE TABLE IF NOT EXISTS flash_offers (
      id TEXT PRIMARY KEY, qty INTEGER NOT NULL, color TEXT NOT NULL, glyph TEXT NOT NULL,
      title_pt TEXT NOT NULL, title_es TEXT NOT NULL,
      shop_pt TEXT NOT NULL, shop_es TEXT NOT NULL,
      from_pt NUMERIC NOT NULL, from_es NUMERIC NOT NULL,
      to_pt NUMERIC NOT NULL, to_es NUMERIC NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT TRUE)`);
    await q(`CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY, value JSONB NOT NULL)`);

    /* Sembrar SOLO si cada tabla está vacía */
    const count = async (table) => {
      const r = await q("SELECT COUNT(*)::int AS n FROM " + table);
      return r.rows[0].n;
    };
    if ((await count("categories")) === 0) {
      for (const c of SEED_CATEGORIES) {
        await q("INSERT INTO categories (id,label_pt,label_es,icon,sort_order,active) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING",
          [c.id, c.pt, c.es, c.icon, c.sort_order, c.active]);
      }
      console.log("[db] categorías sembradas:", SEED_CATEGORIES.length);
    }
    if ((await count("businesses")) === 0) {
      for (const b of SEED_BUSINESSES) {
        await q(`INSERT INTO businesses (id,category_id,pct,color,glyph,name_pt,name_es,kind_pt,kind_es,city,offer_pt,offer_es,sort_order,active)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO NOTHING`,
          [b.id, b.cat, b.pct, b.color, b.glyph, b.name.pt, b.name.es, b.kind.pt, b.kind.es, b.city, b.offer.pt, b.offer.es, b.sort_order, b.active]);
      }
      await q("SELECT setval(pg_get_serial_sequence('businesses','id'), (SELECT COALESCE(MAX(id),1) FROM businesses))");
      console.log("[db] empresas sembradas:", SEED_BUSINESSES.length);
    }
    if ((await count("flash_offers")) === 0) {
      for (const f of SEED_FLASH) {
        await q(`INSERT INTO flash_offers (id,qty,color,glyph,title_pt,title_es,shop_pt,shop_es,from_pt,from_es,to_pt,to_es,sort_order,active)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO NOTHING`,
          [f.id, f.qty, f.color, f.glyph, f.title.pt, f.title.es, f.shop.pt, f.shop.es, f.from.pt, f.from.es, f.to.pt, f.to.es, f.sort_order, f.active]);
      }
      console.log("[db] queimas sembradas:", SEED_FLASH.length);
    }
    const s = await q("SELECT value FROM settings WHERE key='prices'");
    if (s.rows.length === 0) {
      await q("INSERT INTO settings (key,value) VALUES ('prices',$1::jsonb) ON CONFLICT (key) DO NOTHING", [JSON.stringify(SEED_PRICES)]);
      console.log("[db] precios de planes sembrados");
    }
  }
  async getAll() {
    const cats = await this.pool.query("SELECT * FROM categories ORDER BY sort_order, id");
    const biz = await this.pool.query("SELECT * FROM businesses ORDER BY sort_order, id");
    const flash = await this.pool.query("SELECT * FROM flash_offers ORDER BY sort_order, id");
    const set = await this.pool.query("SELECT key, value FROM settings WHERE key IN ('prices','demo')");
    const pricesRow = set.rows.find((r) => r.key === "prices");
    const demoRow = set.rows.find((r) => r.key === "demo");
    return {
      categories: cats.rows.map((r) => ({ id: r.id, pt: r.label_pt, es: r.label_es, icon: r.icon, sort_order: r.sort_order, active: r.active })),
      businesses: biz.rows.map((r) => ({
        id: r.id, cat: r.category_id, pct: r.pct, color: r.color, glyph: r.glyph,
        name: { pt: r.name_pt, es: r.name_es }, kind: { pt: r.kind_pt, es: r.kind_es },
        city: r.city, offer: { pt: r.offer_pt, es: r.offer_es },
        sort_order: r.sort_order, active: r.active
      })),
      flash: flash.rows.map((r) => ({
        id: r.id, qty: r.qty, color: r.color, glyph: r.glyph,
        title: { pt: r.title_pt, es: r.title_es }, shop: { pt: r.shop_pt, es: r.shop_es },
        from: { pt: Number(r.from_pt), es: Number(r.from_es) },
        to: { pt: Number(r.to_pt), es: Number(r.to_es) },
        sort_order: r.sort_order, active: r.active
      })),
      prices: pricesRow ? pricesRow.value : clone(SEED_PRICES),
      /* Sin ajuste guardado = demostración (la base sembrada es demo). */
      demo: demoRow ? demoRow.value === true : true
    };
  }
  async reserve(id) {
    /* Decremento atómico: solo si hay stock */
    const r = await this.pool.query(
      "UPDATE flash_offers SET qty = qty - 1 WHERE id = $1 AND active = TRUE AND qty > 0 RETURNING id, qty", [id]);
    if (r.rows.length) return { id: r.rows[0].id, qty: r.rows[0].qty };
    const exists = await this.pool.query("SELECT id FROM flash_offers WHERE id = $1 AND active = TRUE", [id]);
    if (!exists.rows.length) throw httpError(404, "Queima no encontrada");
    throw httpError(409, "Sin stock");
  }
  async create(entity, item) {
    try {
      if (entity === "categories") {
        await this.pool.query("INSERT INTO categories (id,label_pt,label_es,icon,sort_order,active) VALUES ($1,$2,$3,$4,$5,$6)",
          [item.id, item.pt, item.es, item.icon, item.sort_order, item.active]);
        return item;
      }
      if (entity === "businesses") {
        const r = await this.pool.query(
          `INSERT INTO businesses (category_id,pct,color,glyph,name_pt,name_es,kind_pt,kind_es,city,offer_pt,offer_es,sort_order,active)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          [item.cat, item.pct, item.color, item.glyph, item.name.pt, item.name.es, item.kind.pt, item.kind.es, item.city, item.offer.pt, item.offer.es, item.sort_order, item.active]);
        item.id = r.rows[0].id;
        return item;
      }
      item.id = "f" + Date.now().toString(36) + crypto.randomBytes(2).toString("hex");
      await this.pool.query(
        `INSERT INTO flash_offers (id,qty,color,glyph,title_pt,title_es,shop_pt,shop_es,from_pt,from_es,to_pt,to_es,sort_order,active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [item.id, item.qty, item.color, item.glyph, item.title.pt, item.title.es, item.shop.pt, item.shop.es, item.from.pt, item.from.es, item.to.pt, item.to.es, item.sort_order, item.active]);
      return item;
    } catch (e) {
      if (e.code === "23505") throw httpError(409, "Ya existe un registro con ese id");
      throw e;
    }
  }
  async update(entity, id, item) {
    let r;
    if (entity === "categories") {
      r = await this.pool.query("UPDATE categories SET label_pt=$2,label_es=$3,icon=$4,sort_order=$5,active=$6 WHERE id=$1 RETURNING id",
        [id, item.pt, item.es, item.icon, item.sort_order, item.active]);
      item.id = id;
    } else if (entity === "businesses") {
      r = await this.pool.query(
        `UPDATE businesses SET category_id=$2,pct=$3,color=$4,glyph=$5,name_pt=$6,name_es=$7,kind_pt=$8,kind_es=$9,city=$10,offer_pt=$11,offer_es=$12,sort_order=$13,active=$14
         WHERE id=$1 RETURNING id`,
        [id, item.cat, item.pct, item.color, item.glyph, item.name.pt, item.name.es, item.kind.pt, item.kind.es, item.city, item.offer.pt, item.offer.es, item.sort_order, item.active]);
      item.id = Number(id);
    } else {
      r = await this.pool.query(
        `UPDATE flash_offers SET qty=$2,color=$3,glyph=$4,title_pt=$5,title_es=$6,shop_pt=$7,shop_es=$8,from_pt=$9,from_es=$10,to_pt=$11,to_es=$12,sort_order=$13,active=$14
         WHERE id=$1 RETURNING id`,
        [id, item.qty, item.color, item.glyph, item.title.pt, item.title.es, item.shop.pt, item.shop.es, item.from.pt, item.from.es, item.to.pt, item.to.es, item.sort_order, item.active]);
      item.id = id;
    }
    if (!r.rows.length) throw httpError(404, "No encontrado");
    return item;
  }
  async remove(entity, id) {
    const table = entity === "categories" ? "categories" : entity === "businesses" ? "businesses" : "flash_offers";
    const r = await this.pool.query("DELETE FROM " + table + " WHERE id = $1 RETURNING id", [id]);
    if (!r.rows.length) throw httpError(404, "No encontrado");
  }
  async setPrices(prices, demo) {
    await this.pool.query(
      "INSERT INTO settings (key,value) VALUES ('prices',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [JSON.stringify(prices)]);
    if (demo !== undefined) {
      await this.pool.query(
        "INSERT INTO settings (key,value) VALUES ('demo',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        [JSON.stringify(!!demo)]);
    }
    return prices;
  }
}

/* ================= auth admin (cookie firmada) ================= */
function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function signSession(user) {
  const payload = b64url(JSON.stringify({ u: user, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE }));
  const sig = b64url(crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest());
  return payload + "." + sig;
}
function verifySession(token) {
  if (!token || !SESSION_SECRET) return null;
  const parts = String(token).split(".");
  if (parts.length !== 2) return null;
  const expected = b64url(crypto.createHmac("sha256", SESSION_SECRET).update(parts[0]).digest());
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (!data.u || !data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data.u;
  } catch (e) { return null; }
}
function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || "").split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function sessionCookie(req, value, maxAge) {
  const secure = String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
  return SESSION_COOKIE + "=" + encodeURIComponent(value) +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + maxAge + (secure ? "; Secure" : "");
}

/* límite simple de intentos de login por IP */
const loginAttempts = new Map();
function loginRateLimited(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip) || { count: 0, until: 0 };
  if (rec.until > now) return true;
  return false;
}
function noteLoginFailure(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip) || { count: 0, until: 0, first: now };
  if (now - rec.first > 15 * 60 * 1000) { rec.count = 0; rec.first = now; }
  rec.count += 1;
  if (rec.count >= 10) { rec.until = now + 15 * 60 * 1000; rec.count = 0; rec.first = now; }
  loginAttempts.set(ip, rec);
}

/* ================= HTTP ================= */
let store = null;

function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  }, extraHeaders || {}));
  res.end(body);
}
function sendFile(res, file, contentType) {
  fs.readFile(file, (err, data) => {
    if (err) { sendJson(res, 500, { error: "No se pudo leer " + path.basename(file) }); return; }
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin"
    });
    res.end(data);
  });
}
function sendAsset(res, buffer, contentType) {
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": buffer.length,
    "Cache-Control": "public, max-age=604800",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(buffer);
}
/* Index con URL absoluta para OG/Twitter según el dominio real (Coolify
 * pasa x-forwarded-proto/host). Reemplaza el marcador __SITE_URL__. */
function sendIndex(req, res) {
  fs.readFile(path.join(PUBLIC_DIR, "index.html"), "utf8", (err, html) => {
    if (err) { sendJson(res, 500, { error: "No se pudo leer index.html" }); return; }
    const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost").split(",")[0].trim();
    const safeHost = /^[A-Za-z0-9.\-:[\]]+$/.test(host) ? host : "localhost";
    const siteUrl = (proto === "https" ? "https" : "http") + "://" + safeHost;
    const body = html.split("__SITE_URL__").join(siteUrl);
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin"
    });
    res.end(body);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) { reject(httpError(413, "Cuerpo demasiado grande")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) { resolve({}); return; }
      try { resolve(JSON.parse(raw)); }
      catch (e) { reject(httpError(400, "JSON inválido")); }
    });
    req.on("error", reject);
  });
}
function requireAuth(req) {
  const user = verifySession(parseCookies(req)[SESSION_COOKIE]);
  if (!user) throw httpError(401, "No autenticado. Iniciá sesión en /admin.");
  return user;
}

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  const pathname = url.pathname;
  const method = req.method;

  /* ---- público ---- */
  if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    return sendIndex(req, res);
  }
  if (method === "GET" && (pathname === "/privacidade" || pathname === "/privacidad" || pathname === "/privacidade.html")) {
    return sendFile(res, path.join(PUBLIC_DIR, "privacidade.html"), "text/html; charset=utf-8");
  }
  if (method === "GET" && (pathname === "/admin" || pathname === "/admin.html")) {
    return sendFile(res, path.join(PUBLIC_DIR, "admin.html"), "text/html; charset=utf-8");
  }
  if (method === "GET" && pathname === "/favicon.svg") {
    return sendFile(res, path.join(PUBLIC_DIR, "favicon.svg"), "image/svg+xml");
  }
  if (method === "GET" && pathname === "/favicon.ico") {
    return sendAsset(res, ASSET_BUFFERS.faviconIco, "image/x-icon");
  }
  if (method === "GET" && pathname === "/favicon-32.png") {
    return sendAsset(res, ASSET_BUFFERS.favicon32, "image/png");
  }
  if (method === "GET" && pathname === "/apple-touch-icon.png") {
    return sendAsset(res, ASSET_BUFFERS.appleTouchIcon, "image/png");
  }
  if (method === "GET" && pathname === "/icon-512.png") {
    return sendAsset(res, ASSET_BUFFERS.icon512, "image/png");
  }
  if (method === "GET" && pathname === "/og-image.png") {
    return sendAsset(res, ASSET_BUFFERS.ogImage, "image/png");
  }
  if (method === "GET" && pathname === "/site.webmanifest") {
    const manifest = JSON.stringify({
      name: "MiraMais", short_name: "MiraMais", start_url: "/", display: "standalone",
      background_color: "#071a33", theme_color: "#071a33",
      icons: [
        { src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png" }
      ]
    });
    res.writeHead(200, { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=604800" });
    return res.end(manifest);
  }
  if (method === "GET" && pathname === "/healthz") {
    return sendJson(res, 200, { ok: true, db: store.mode });
  }
  if (method === "GET" && pathname === "/api/content") {
    return sendJson(res, 200, publicContent(await store.getAll()));
  }
  const reserveMatch = pathname.match(/^\/api\/flash\/([^/]+)\/reserve$/);
  if (method === "POST" && reserveMatch) {
    await readBody(req); // cuerpo opcional, se ignora
    const result = await store.reserve(decodeURIComponent(reserveMatch[1]));
    return sendJson(res, 200, { ok: true, id: result.id, qty: result.qty });
  }

  /* ---- admin: sesión ---- */
  if (method === "GET" && pathname === "/api/admin/me") {
    const user = verifySession(parseCookies(req)[SESSION_COOKIE]);
    return sendJson(res, 200, {
      authenticated: !!user,
      user: user || null,
      loginEnabled: !!ADMIN_PASSWORD
    });
  }
  if (method === "POST" && pathname === "/api/admin/login") {
    if (!ADMIN_PASSWORD) {
      throw httpError(503, "Login deshabilitado: falta definir ADMIN_PASSWORD en el servidor (Coolify → Environment Variables).");
    }
    const ip = req.socket.remoteAddress || "unknown";
    if (loginRateLimited(ip)) throw httpError(429, "Demasiados intentos. Esperá 15 minutos.");
    const body = await readBody(req);
    const userOk = safeEqual(body.username || "", ADMIN_USER);
    const passOk = safeEqual(body.password || "", ADMIN_PASSWORD);
    if (!userOk || !passOk) {
      noteLoginFailure(ip);
      throw httpError(401, "Usuario o contraseña incorrectos.");
    }
    loginAttempts.delete(ip);
    return sendJson(res, 200, { ok: true, user: ADMIN_USER },
      { "Set-Cookie": sessionCookie(req, signSession(ADMIN_USER), SESSION_MAX_AGE) });
  }
  if (method === "POST" && pathname === "/api/admin/logout") {
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
  }

  /* ---- admin: contenido ---- */
  if (pathname.startsWith("/api/admin/")) {
    requireAuth(req);
    if (method === "GET" && pathname === "/api/admin/content") {
      return sendJson(res, 200, adminContent(await store.getAll()));
    }
    if (method === "PUT" && pathname === "/api/admin/settings") {
      const body = await readBody(req);
      const prices = validatePrices(body);
      const demo = body.demo === undefined ? undefined : !!body.demo;
      await store.setPrices(prices, demo);
      const currentDemo = demo === undefined ? (await store.getAll()).demo !== false : demo;
      return sendJson(res, 200, { ok: true, prices: prices, demo: currentDemo });
    }
    const m = pathname.match(/^\/api\/admin\/(categories|businesses|flash)(?:\/([^/]+))?$/);
    if (m) {
      const entity = m[1];
      const id = m[2] ? decodeURIComponent(m[2]) : null;
      if (method === "POST" && !id) {
        const item = VALIDATORS[entity](await readBody(req));
        if (entity === "businesses") await assertCategoryExists(item.cat);
        const created = await store.create(entity, item);
        return sendJson(res, 201, { ok: true, item: created });
      }
      if (method === "PUT" && id) {
        const item = VALIDATORS[entity](await readBody(req));
        if (entity === "businesses") await assertCategoryExists(item.cat);
        const updated = await store.update(entity, id, item);
        return sendJson(res, 200, { ok: true, item: updated });
      }
      if (method === "DELETE" && id) {
        if (entity === "categories") {
          const all = await store.getAll();
          const inUse = all.businesses.filter((b) => b.cat === id).length;
          if (inUse > 0) throw httpError(409, "No se puede borrar: hay " + inUse + " empresa(s) en esta categoría. Movelas o borralas primero.");
        }
        await store.remove(entity, id);
        return sendJson(res, 200, { ok: true });
      }
    }
    throw httpError(404, "Ruta admin no encontrada");
  }

  if (pathname.startsWith("/api/")) throw httpError(404, "Ruta no encontrada");
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("404 — No encontrado. Volvé a /");
}

async function assertCategoryExists(catId) {
  const all = await store.getAll();
  if (!all.categories.some((c) => c.id === catId)) {
    throw httpError(400, "La categoría '" + catId + "' no existe. Creala primero en la pestaña Categorías.");
  }
}

async function main() {
  if (process.env.DATABASE_URL) {
    store = new PgStore(process.env.DATABASE_URL);
    let lastErr = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        await store.init();
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        console.error("[db] intento " + attempt + "/5 falló:", e.message);
        if (attempt < 5) await new Promise((r) => setTimeout(r, 2000));
      }
    }
    if (lastErr) {
      console.error("[db] No se pudo conectar a PostgreSQL. Revisá DATABASE_URL en Coolify.");
      process.exit(1);
    }
    console.log("[db] PostgreSQL conectado (DATABASE_URL), tablas listas.");
  } else {
    store = new MemoryStore();
    console.log("[db] SIN DATABASE_URL: datos semilla en memoria (solo desarrollo/prueba). En producción Coolify debe tener DATABASE_URL.");
  }
  if (!ADMIN_PASSWORD) {
    console.log("[admin] ADMIN_PASSWORD no definida: login de /admin deshabilitado.");
  } else if (!process.env.SESSION_SECRET) {
    console.log("[admin] SESSION_SECRET no definida: se deriva de ADMIN_PASSWORD. Se recomienda definirla en Coolify.");
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const status = err.status || 500;
      if (status >= 500) console.error("[http]", req.method, req.url, err);
      if (!res.headersSent) sendJson(res, status, { error: err.message || "Error interno" });
      else res.end();
    });
  });
  server.listen(PORT, "0.0.0.0", () => {
    console.log("MiraMais escuchando en http://0.0.0.0:" + PORT + "  (sitio /, admin /admin, salud /healthz)");
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error("Error fatal al arrancar:", err);
  process.exit(1);
});
