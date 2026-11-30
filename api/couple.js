// Food Dates live sync: each phone stores its swipes for a couple; the partner polls for them.
// Data: couple id (random, unguessable), a per-phone member id, a first name, and two bitsets.
import { neon } from "@neondatabase/serverless";

const ID = /^(?:[a-z0-9]{6,12}|[a-z]{2,10}-[a-z]{2,10}-\d{3})$/;
const MEMBER = /^[a-z0-9]{10}$/;
const BITS = /^[A-Za-z0-9_-]{0,80}$/;
let ready = null;

function db() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  return url ? neon(url) : null;
}
async function init(sql) {
  ready ||= sql`create table if not exists couple_picks (
    couple_id text not null, member text not null, name text not null default '',
    swiped text not null default '', liked text not null default '', n int not null default 0,
    updated_at bigint not null, primary key (couple_id, member))`;
  return ready;
}
async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 4000) throw new Error("too large"); }
  return JSON.parse(raw || "{}");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const sql = db();
  if (!sql) return res.status(503).json({ error: "not_configured" });
  try {
    await init(sql);
    const q = req.query || {};
    if (req.method === "GET") {
      if (!ID.test(String(q.id || ""))) return res.status(400).json({ error: "bad_id" });
      const rows = await sql`select member, name, swiped, liked, n, updated_at from couple_picks where couple_id = ${q.id} order by updated_at desc limit 6`;
      return res.status(200).json({ members: rows.map((r) => ({ ...r, updated_at: Number(r.updated_at) })) });
    }
    if (req.method === "POST") {
      const b = await readBody(req);
      const name = String(b.name || "").replace(/[^\p{L}\p{N} '’-]/gu, "").trim().slice(0, 20);
      const n = Number(b.n);
      if (!ID.test(String(b.id || "")) || !MEMBER.test(String(b.member || "")) || !BITS.test(String(b.s || "")) || !BITS.test(String(b.l || "")) || !Number.isInteger(n) || n < 1 || n > 600)
        return res.status(400).json({ error: "bad_input" });
      const at = Date.now();
      await sql`insert into couple_picks (couple_id, member, name, swiped, liked, n, updated_at)
        values (${b.id}, ${b.member}, ${name}, ${b.s}, ${b.l}, ${n}, ${at})
        on conflict (couple_id, member) do update set name = excluded.name, swiped = excluded.swiped,
        liked = excluded.liked, n = excluded.n, updated_at = excluded.updated_at`;
      return res.status(200).json({ ok: true, at });
    }
    if (req.method === "DELETE") {
      if (!ID.test(String(q.id || "")) || !MEMBER.test(String(q.member || ""))) return res.status(400).json({ error: "bad_input" });
      await sql`delete from couple_picks where couple_id = ${q.id} and member = ${q.member}`;
      return res.status(200).json({ ok: true });
    }
    res.setHeader("Allow", "GET, POST, DELETE");
    return res.status(405).json({ error: "method" });
  } catch (e) {
    return res.status(500).json({ error: "server" });
  }
}
