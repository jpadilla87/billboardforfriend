// Bulletin board API: posts, checkmarks and photos stored in Netlify Blobs.
// Anyone with the link can read the board and save checkmarks.
// Creating, editing, taking down posts and uploading photos needs the edit password,
// which is checked here on the server.
import { getStore } from "@netlify/blobs";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import SEED from "./seed.json" with { type: "json" };

// SHA-256 of the default edit password. Set EDIT_PASSWORD in Netlify to change it.
const DEFAULT_HASH = "00a7bb8a1f2d9e9969b802e2c421ad7992cfdf864465f5e488edff8d3def8ca6";
const IMG_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_IMG = 8 * 1024 * 1024;
const CATS = new Set(["home", "license", "job", "skills", "life", "future"]);

const board = () => getStore({ name: "board", consistency: "strong" });
const images = () => getStore({ name: "board-images", consistency: "strong" });
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const sha = (t) => createHash("sha256").update(String(t)).digest();
const idOk = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const https = (u) => typeof u === "string" && /^https:\/\/\S+$/.test(u) && u.length < 2000;

function authorized(key) {
  if (!key) return false;
  const want = process.env.EDIT_PASSWORD ? sha(process.env.EDIT_PASSWORD) : Buffer.from(DEFAULT_HASH, "hex");
  return timingSafeEqual(sha(key), want);
}

function cleanQuest(d = {}, old = {}) {
  return {
    title: str(d.title, 120) || "Untitled",
    cat: CATS.has(d.cat) ? d.cat : "job",
    due: /^\d{4}-\d{2}-\d{2}$/.test(d.due || "") ? d.due : "",
    why: str(d.why, 600),
    steps: (Array.isArray(d.steps) ? d.steps : []).map((s) => str(s, 300)).filter(Boolean).slice(0, 40),
    details: str(d.details, 2000),
    where: str(d.where, 1000),
    links: (Array.isArray(d.links) ? d.links : []).filter((l) => l && https(l.url)).slice(0, 20).map((l) => ({ label: str(l.label, 80), url: l.url })),
    contacts: (Array.isArray(d.contacts) ? d.contacts : []).filter((c) => c && (c.name || c.phone)).slice(0, 20)
      .map((c) => ({ name: str(c.name, 120), phone: str(c.phone, 40), hours: str(c.hours, 120), address: str(c.address, 200), source: https(c.source) ? c.source : "" })),
    cover: idOk(d.cover) ? d.cover : null,
    photos: (Array.isArray(d.photos) ? d.photos : []).filter(idOk).slice(0, 30),
    created: Number.isFinite(old.created) ? old.created : Number.isFinite(d.created) ? d.created : Date.now(),
    updated: Date.now(),
  };
}

function cleanProgress(d = {}) {
  const arr = (a, f) => (Array.isArray(a) ? a.slice(0, 40).map(f) : []);
  return {
    steps: arr(d.steps, (v) => v === true),
    stepsAt: arr(d.stepsAt, (v) => (Number.isFinite(v) ? v : null)),
    done: d.done === true,
    doneAt: Number.isFinite(d.doneAt) ? d.doneAt : null,
    seen: d.seen === true,
  };
}

async function readAll(prefix) {
  const s = board();
  const { blobs } = await s.list();
  const out = {};
  await Promise.all(blobs.filter((b) => b.key.startsWith(prefix)).map(async (b) => {
    const v = await s.get(b.key, { type: "json" });
    if (v) out[b.key.slice(prefix.length)] = v;
  }));
  return out;
}

// Bump SEED_VERSION when seed.json changes: the next visit replaces all posts and checkmarks with the new set.
const SEED_VERSION = "3";
async function seedOnce() {
  const s = board();
  if ((await s.get("meta/seeded")) === SEED_VERSION) return;
  const { blobs } = await s.list();
  for (const b of blobs) if (b.key.startsWith("q/") || b.key.startsWith("p/")) await s.delete(b.key);
  for (const { id, data } of SEED) await s.setJSON("q/" + id, data);
  await s.set("meta/seeded", SEED_VERSION);
}

export default async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "");
  const m = req.method;
  try {
    if (path === "state" && m === "GET") {
      await seedOnce();
      const [q, p] = await Promise.all([readAll("q/"), readAll("p/")]);
      return json({ quests: Object.entries(q).map(([id, d]) => ({ id, ...d })), progress: p });
    }

    if (path.startsWith("img/") && m === "GET") {
      const id = path.slice(4);
      if (!idOk(id)) return new Response("Not found", { status: 404 });
      const r = await images().getWithMetadata(id, { type: "arrayBuffer" });
      if (!r) return new Response("Not found", { status: 404 });
      return new Response(r.data, { headers: { "content-type": r.metadata?.type || "application/octet-stream", "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
    }

    if (path === "progress" && m === "POST") {
      const { id, data } = await req.json().catch(() => ({}));
      if (!idOk(id) || !data || typeof data !== "object") return json({ error: "bad request" }, 400);
      if (!(await board().get("q/" + id))) return json({ error: "not found" }, 404);
      await board().setJSON("p/" + id, cleanProgress(data));
      return json({ ok: true });
    }

    if (path === "login" && m === "POST") {
      const { password } = await req.json().catch(() => ({}));
      return authorized(password) ? json({ ok: true }) : json({ error: "wrong password" }, 401);
    }

    // Everything below needs the edit password.
    if (!authorized(req.headers.get("x-edit-key"))) return json({ error: "unauthorized" }, 401);

    if (path === "quests" && m === "POST") {
      const { upserts = [], deletes = [] } = await req.json().catch(() => ({}));
      const s = board();
      for (const id of deletes.filter(idOk).slice(0, 100)) { await s.delete("q/" + id); await s.delete("p/" + id); }
      const ids = [];
      for (const u of upserts.slice(0, 100)) {
        const id = idOk(u?.id) ? u.id : "p" + randomBytes(9).toString("hex");
        const old = (await s.get("q/" + id, { type: "json" })) || {};
        await s.setJSON("q/" + id, cleanQuest(u?.data, old));
        ids.push(id);
      }
      return json({ ok: true, ids });
    }

    if (path === "upload" && m === "POST") {
      const type = (req.headers.get("content-type") || "").split(";")[0].trim();
      if (!IMG_TYPES.has(type)) return json({ error: "Use a JPG, PNG, GIF or WebP picture." }, 415);
      const buf = await req.arrayBuffer();
      if (!buf.byteLength) return json({ error: "Empty file." }, 400);
      if (buf.byteLength > MAX_IMG) return json({ error: "That picture is over 8 MB." }, 413);
      const id = "i" + randomBytes(12).toString("hex");
      await images().set(id, buf, { metadata: { type } });
      return json({ id });
    }

    return json({ error: "not found" }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
};

export const config = { path: "/api/*" };
