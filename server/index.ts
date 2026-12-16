import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import multer from "multer";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import sharp from "sharp";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, ".local-data"));
process.umask(0o077);
const uploadDir = path.join(dataDir, "uploads"); fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
const db = new Database(path.join(dataDir, "leads.sqlite")); db.pragma("journal_mode = WAL"); db.pragma("foreign_keys = ON");
db.exec(`CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, name TEXT, phone TEXT NOT NULL, photo_name TEXT, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', purge_at TEXT NOT NULL, closed_at TEXT);
CREATE TABLE IF NOT EXISTS consent_proofs (lead_id TEXT PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE, server_time TEXT NOT NULL, version TEXT NOT NULL, text_hash TEXT NOT NULL, action TEXT NOT NULL, form_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS telegram_delivery (lead_id TEXT PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, next_attempt TEXT NOT NULL, last_error TEXT, sent_at TEXT, message_id INTEGER);
CREATE TABLE IF NOT EXISTS telegram_recipient_delivery (lead_id TEXT REFERENCES telegram_delivery(lead_id) ON DELETE CASCADE, chat_id TEXT NOT NULL, message_id INTEGER NOT NULL, PRIMARY KEY (lead_id, chat_id));
CREATE TABLE IF NOT EXISTS access_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, lead_id TEXT);
CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);`);
const deliveryColumns = db.pragma("table_info(telegram_delivery)") as { name: string }[];
if (!deliveryColumns.some(column => column.name === "mode")) {
  db.exec("ALTER TABLE telegram_delivery ADD COLUMN mode TEXT NOT NULL DEFAULT 'full'");
}
const telegramMode = process.env.TELEGRAM_FULL_LEADS_ENABLED === "true" ? "full"
  : process.env.TELEGRAM_NOTIFICATIONS_ENABLED === "true" ? "notice" : null;
const telegramChats = [...new Set((process.env.TELEGRAM_CHAT_IDS || process.env.TELEGRAM_CHAT_ID || "")
  .split(",").map(value => value.trim()).filter(Boolean))];
const telegramToken = process.env.TELEGRAM_BOT_TOKEN;
if (telegramMode && (!telegramToken || !telegramChats.length || telegramChats.some(chat => !/^-?\d+$/.test(chat)))) {
  throw new Error("Telegram включён. Проверьте TELEGRAM_BOT_TOKEN и числовые TELEGRAM_CHAT_IDS.");
}
const adminUrl = new URL(process.env.ADMIN_LOGIN_URL || "https://xn----7sbiiolclhhjf4s.xn--p1ai/admin");
if (adminUrl.protocol !== "https:" || adminUrl.username || adminUrl.password) {
  throw new Error("ADMIN_LOGIN_URL должен быть HTTPS-адресом панели.");
}
const app = express(); const production = process.env.NODE_ENV === "production";
app.disable("x-powered-by");
app.set("trust proxy", "loopback");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'", "https://mc.yandex.ru"],
      connectSrc: ["'self'", "https://mc.yandex.ru"],
      imgSrc: ["'self'", "data:", "blob:", "https://mc.yandex.ru"],
      upgradeInsecureRequests: production ? [] : null,
    },
  },
  crossOriginResourcePolicy: { policy: "same-site" },
}));
app.use(cookieParser());
app.use("/api", (_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 5, parts: 7, fieldSize: 1024 } });
const attempts = new Map<string, { count: number; reset: number }>();
const sha = (v: string | Buffer) => crypto.createHash("sha256").update(v).digest("hex"); const now = () => new Date().toISOString(); const days = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const sessionHash = (token: string) => sha(JSON.stringify([token, process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD_HASH]));
const origins = (process.env.ALLOWED_ORIGINS || "http://localhost:5173,http://localhost:4173,http://localhost:3000").split(",").map(value => value.trim());
const originGuard: express.RequestHandler = (req, res, next) => { const origin = req.get("origin"); if (origin && !origins.includes(origin)) return res.status(403).json({ error: "Недопустимый источник запроса" }); next(); };
const auth: express.RequestHandler = (req, res, next) => { const token = req.cookies.admin_session; const session = typeof token === "string" && db.prepare("SELECT expires_at FROM admin_sessions WHERE token_hash=?").get(sessionHash(token)) as { expires_at: number } | undefined; if (!session || session.expires_at <= Date.now()) return res.status(401).json({ error: "Требуется вход" }); next(); };
const rate = (req: express.Request, key: string, max: number, windowMs: number) => { const id = `${key}:${req.ip}`; const current = attempts.get(id); const t = Date.now(); if (!current || current.reset < t) { attempts.set(id, { count: 1, reset: t + windowMs }); return true; } current.count++; return current.count <= max; };
app.get("/api/health", (_req, res) => res.json({ ok: true, collectionEnabled: process.env.DATA_COLLECTION_ENABLED === "true" }));
app.post("/api/leads", originGuard, (req, res, next) => {
  if (process.env.DATA_COLLECTION_ENABLED !== "true") return res.status(503).json({ error: "Онлайн-заявки пока недоступны. Свяжитесь с нами по телефону." });
  if (!rate(req, "lead", 8, 3600_000)) return res.status(429).json({ error: "Слишком много запросов" });
  if (!req.is("multipart/form-data")) return res.status(415).json({ error: "Неверный формат запроса" });
  next();
}, upload.single("photo"), async (req, res) => {
  const { name = "", phone = "", consent, consentVersion, formId } = req.body; const expected = process.env.CONSENT_VERSION;
  if (consent !== "true" || !expected || consentVersion !== expected) return res.status(400).json({ error: "Не подтверждено актуальное согласие" });
  if (typeof phone !== "string" || !/^\+?[0-9 ()-]{10,22}$/.test(phone) || !/^[78]\d{10}$/.test(phone.replace(/\D/g, "")) || typeof name !== "string" || name.length > 100 || typeof formId !== "string" || formId.length > 80) return res.status(400).json({ error: "Проверьте поля формы" });
  const key = req.get("Idempotency-Key") || ""; if (!/^[\w-]{16,100}$/.test(key)) return res.status(400).json({ error: "Некорректный ключ запроса" });
  const previous = db.prepare("SELECT id FROM leads WHERE idempotency_key=?").get(key) as { id: string } | undefined; if (previous) return res.json({ id: previous.id });
  const id = crypto.randomUUID(); let photoName: string | null = null;
  try {
    if (req.file) { const meta = await sharp(req.file.buffer).metadata(); if (!["jpeg", "png", "webp"].includes(meta.format || "")) return res.status(415).json({ error: "Недопустимый формат фото" }); photoName = `${crypto.randomUUID()}.webp`; await sharp(req.file.buffer, { failOn: "error" }).rotate().resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true }).webp({ quality: 86 }).toFile(path.join(uploadDir, photoName)); }
    const saved = db.prepare("SELECT id FROM leads WHERE idempotency_key=?").get(key) as { id: string } | undefined;
    if (saved) {
      if (photoName) fs.rmSync(path.join(uploadDir, photoName), { force: true });
      return res.json({ id: saved.id });
    }
    const at = now(); const consentText = process.env.CONSENT_TEXT || `consent:${expected}`;
    db.transaction(() => {
      db.prepare("INSERT INTO leads VALUES (?,?,?,?,?,?, 'new',?,NULL)").run(id, key, name.trim() || null, phone.trim(), photoName, at, days(90));
      db.prepare("INSERT INTO consent_proofs VALUES (?,?,?,?,?,?)").run(id, at, expected, sha(consentText), "checkbox-and-submit", formId);
      if (telegramMode) db.prepare("INSERT INTO telegram_delivery(lead_id,next_attempt,mode) VALUES(?,?,?)").run(id, at, telegramMode);
    })();
    void deliverTelegramLead(id); return res.status(201).json({ id });
  } catch { if (photoName) fs.rmSync(path.join(uploadDir, photoName), { force: true }); return res.status(500).json({ error: "Не удалось сохранить заявку" }); }
});
const html = (value: unknown) => String(value ?? "").replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);
const activeDeliveries = new Set<string>();
async function deliverTelegramLead(id: string) {
  const token = telegramToken;
  if (!telegramMode || !token || activeDeliveries.has(id)) return;
  const lead = db.prepare("SELECT id,name,phone,photo_name,created_at FROM leads WHERE id=?").get(id) as { id: string; name?: string; phone: string; photo_name?: string; created_at: string } | undefined;
  const delivery = db.prepare("SELECT attempts,status,mode FROM telegram_delivery WHERE lead_id=?").get(id) as { attempts: number; status: string; mode: string } | undefined;
  if (!lead || !delivery || delivery.status === "sent") return;
  const sentChats = new Set((db.prepare("SELECT chat_id FROM telegram_recipient_delivery WHERE lead_id=?").all(id) as { chat_id: string }[]).map(row => row.chat_id));
  activeDeliveries.add(id);
  const full = telegramMode === "full" && delivery.mode === "full";
  const caption = `<b>Новая заявка с сайта</b>\n\n<b>Имя:</b> ${html(lead.name || "не указано")}\n<b>Телефон:</b> <code>${html(lead.phone)}</code>\n<b>Получена:</b> ${html(new Date(lead.created_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }))} МСК`;
  const apiBase = (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/$/, "");
  try {
    const photoBytes = full && lead.photo_name ? await sharp(path.join(uploadDir, path.basename(lead.photo_name))).jpeg({ quality: 88 }).toBuffer() : null;
    const notice = '<b>Новая заявка с сайта</b>\n<a href="' + html(adminUrl.href).replace(/"/g, "&quot;") + '">Открыть панель заявок</a>';
    const deliveries = await Promise.allSettled(telegramChats.filter(chat => !sentChats.has(chat)).map(async chat => {
      let response: Response;
      if (photoBytes) {
        const body = new FormData(); body.set("chat_id", chat); body.set("caption", caption); body.set("parse_mode", "HTML"); body.set("protect_content", "true"); body.set("photo", new Blob([photoBytes], { type: "image/jpeg" }), "object.jpg");
        response = await fetch(`${apiBase}/bot${token}/sendPhoto`, { method: "POST", body, signal: AbortSignal.timeout(15_000) });
      } else {
        response = await fetch(`${apiBase}/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: full ? caption : notice, parse_mode: "HTML", protect_content: true, link_preview_options: { is_disabled: true } }), signal: AbortSignal.timeout(15_000) });
      }
      const result = await response.json().catch(() => ({})) as { ok?: boolean; result?: { message_id?: number } };
      const messageId = result.result?.message_id;
      if (!response.ok || !result.ok || !Number.isInteger(messageId)) throw new Error("Telegram recipient delivery failed");
      db.prepare("INSERT OR IGNORE INTO telegram_recipient_delivery VALUES (?,?,?)").run(id, chat, messageId!);
    }));
    if (deliveries.some(result => result.status === "rejected")) throw new Error("Telegram delivery incomplete");
    db.prepare("UPDATE telegram_delivery SET status='sent',attempts=attempts+1,sent_at=?,last_error=NULL WHERE lead_id=?").run(now(), id);
  } catch (error) {
    const attempts = delivery.attempts + 1; const delayMinutes = Math.min(60, 2 ** Math.min(attempts, 6));
    db.prepare("UPDATE telegram_delivery SET status=?,attempts=?,next_attempt=?,last_error=? WHERE lead_id=?").run(attempts >= 10 ? "failed" : "pending", attempts, new Date(Date.now() + delayMinutes * 60_000).toISOString(), String(error instanceof Error ? error.message : error).slice(0, 300), id);
  } finally { activeDeliveries.delete(id); }
}
const sessionCookie = { httpOnly: true, secure: production, sameSite: "strict" as const, path: "/api/admin" };
const sessionLifetime = 90 * 24 * 3600_000;
app.post("/api/admin/login", originGuard, (req, res, next) => {
  if (!rate(req, "login", 6, 15 * 60_000)) return res.status(429).json({ error: "Вход временно ограничен" });
  next();
}, express.json({ limit: "4kb", inflate: false }), async (req, res) => {
  const { username, password } = req.body ?? {};
  const hash = process.env.ADMIN_PASSWORD_HASH;
  if (!hash || !process.env.ADMIN_USERNAME || username !== process.env.ADMIN_USERNAME ||
      typeof password !== "string" || Buffer.byteLength(password) > 72 || !(await bcrypt.compare(password, hash))) {
    return res.status(401).json({ error: "Неверные данные" });
  }
  if (typeof req.cookies.admin_session === "string") db.prepare("DELETE FROM admin_sessions WHERE token_hash=?").run(sessionHash(req.cookies.admin_session));
  const token = crypto.randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO admin_sessions VALUES (?,?)").run(sessionHash(token), Date.now() + sessionLifetime);
  res.cookie("admin_session", token, { ...sessionCookie, maxAge: sessionLifetime }).status(204).end();
});
app.post("/api/admin/logout", originGuard, auth, (req, res) => {
  db.prepare("DELETE FROM admin_sessions WHERE token_hash=?").run(sessionHash(req.cookies.admin_session));
  res.clearCookie("admin_session", sessionCookie).status(204).end();
});
app.get("/api/admin/leads", auth, (_req, res) => res.json(db.prepare("SELECT l.id,l.name,l.phone,l.photo_name,l.created_at,l.status,t.status AS telegram_status FROM leads l LEFT JOIN telegram_delivery t ON t.lead_id=l.id ORDER BY l.created_at DESC").all()));
app.get("/api/admin/leads/:id/photo", auth, (req, res) => { const row = db.prepare("SELECT photo_name FROM leads WHERE id=?").get(req.params.id) as { photo_name?: string } | undefined; if (!row?.photo_name) return res.sendStatus(404); res.setHeader("Cache-Control", "no-store"); res.type("webp").sendFile(path.join(uploadDir, path.basename(row.photo_name))); });
const removeLead = (id: string) => { const row = db.prepare("SELECT photo_name FROM leads WHERE id=?").get(id) as { photo_name?: string } | undefined; db.prepare("DELETE FROM leads WHERE id=?").run(id); if (row?.photo_name) fs.rmSync(path.join(uploadDir, path.basename(row.photo_name)), { force: true }); };
app.post("/api/admin/leads/:id/close", originGuard, auth, (req, res) => { const result = db.prepare("UPDATE leads SET status='closed', closed_at=?, purge_at=min(purge_at,?) WHERE id=? AND status <> 'closed'").run(now(), days(30), req.params.id); if (result.changes) db.prepare("INSERT INTO access_log(at,action,lead_id) VALUES(?,?,?)").run(now(), "close", req.params.id); res.sendStatus(204); });
app.post("/api/admin/leads/:id/delete", originGuard, auth, (req, res) => { const id = String(req.params.id); removeLead(id); db.prepare("INSERT INTO access_log(at,action,lead_id) VALUES(?,?,?)").run(now(), "delete", id); res.sendStatus(204); });
const purge = () => { (db.prepare("SELECT id FROM leads WHERE purge_at <= ?").all(now()) as { id: string }[]).forEach(r => removeLead(r.id)); db.prepare("DELETE FROM access_log WHERE at <= ?").run(new Date(Date.now() - 30 * 864e5).toISOString()); };
const retryTelegram = () => { const rows = db.prepare("SELECT lead_id FROM telegram_delivery WHERE status='pending' AND next_attempt<=? LIMIT 20").all(now()) as { lead_id: string }[]; rows.forEach(row => void deliverTelegramLead(row.lead_id)); };
setInterval(purge, 6 * 3600_000).unref(); setInterval(retryTelegram, 60_000).unref(); purge(); retryTelegram();
setInterval(() => {
  const time = Date.now();
  db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").run(time);
  for (const [key, entry] of attempts) if (entry.reset <= time) attempts.delete(key);
}, 60_000).unref();
app.use("/api", (_req, res) => res.status(404).json({ error: "Маршрут не найден" }));
const apiError: express.ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof multer.MulterError) return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: "Проверьте размер фото и поля формы" });
  const status = [400, 413, 415].includes(error.status) ? error.status : 500;
  res.status(status).json({ error: status === 500 ? "Ошибка сервера" : "Некорректный запрос" });
};
app.use(apiError);
if (fs.existsSync(path.join(root, "dist"))) {
  app.use("/assets", express.static(path.join(root, "dist/assets"), { immutable: true, maxAge: "1y" }));
  app.use("/optimized", express.static(path.join(root, "dist/optimized"), { immutable: true, maxAge: "1y" }));
  app.use(express.static(path.join(root, "dist")));
  app.get("/admin", (_req, res) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }).sendFile(path.join(root, "dist", "index.html"));
  });
  app.get(["/privacy", "/consent", "/cookies", "/analytics-consent", "/requisites"], (_req, res) => {
    res.set("Cache-Control", "no-store").sendFile(path.join(root, "dist", "index.html"));
  });
}
app.listen(Number(process.env.PORT || 3000), process.env.BIND_HOST || "127.0.0.1", () => console.log(`Server listening on ${process.env.PORT || 3000}`));
