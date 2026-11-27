/* 키즈카페인 실시간 중계 서버 (Cloudflare Worker + Durable Object)
   - 지점(방)마다 Durable Object 하나: /room/b1, /room/b2 … , 우리끼리 방은 /room/r-코드
   - 지점 하나에 최대 100가족(접속 100개)
   - 모든 가족이 모든 가족을 봐요:
     · 가까운 가족(45m 안 가장 가까운 8~16가족, 기기마다 다름)은 움직임 전체를 바로(초당 2~3번)
     · 나머지 가족은 2초마다 가족 모두의 위치·방향·자세를 아주 작게 묶어서 한 번에
   - 말풍선은 30m 안 가족에게 바로 전달
   - 가족 구성·꾸미기(info)는 바뀔 때만 모두에게 */
const CAP = 100, NEAR_R = 45, FAR_MS = 2000, CHAT_R = 30, MAX_BYTES = 9000, MAX_RATE = 6;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROOM_RE = /^(b([1-9][0-9]?)|r-[a-z0-9]{4,8})$/;
const SITP = new Set(['sit', 'eat', 'phone', 'massage', 'type', 'draw', 'crysit', 'dig', 'rock', 'rockBig', 'slide', 'float']);
const LIEP = new Set(['lie', 'sleep', 'tantrum', 'sleepc']);
const okOrigin = o => !o || /^https:\/\/kidscaffeine(-[a-z0-9-]+)?\.vercel\.app$/.test(o) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o) || o === 'http://kc.test';
const num = v => typeof v === 'number' && isFinite(v) ? v : 0;
const r1 = v => Math.round(num(v) * 10) / 10;

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/' || u.pathname === '/health') return new Response('kidscaffeine relay ok', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const m = u.pathname.match(/^\/room\/([a-z0-9-]{2,12})$/);
    if (!m || !ROOM_RE.test(m[1])) return new Response('not found', { status: 404 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    if (!okOrigin(req.headers.get('Origin'))) return new Response('forbidden', { status: 403 });
    if (!ID_RE.test(u.searchParams.get('id') || '')) return new Response('bad id', { status: 400 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
  }
};

export class Room {
  constructor(ctx, env) { this.ctx = ctx; this.c = new Map(); this.lastNear = 0; this.lastFar = 0; }
  async fetch(req) {
    const sp = new URL(req.url).searchParams, id = sp.get('id'), nn = Math.max(4, Math.min(16, parseInt(sp.get('nn') || '16', 10) || 16));
    const pair = new WebSocketPair(), cl = pair[0], ws = pair[1];
    ws.accept();
    const old = this.c.get(id); if (old) this.drop(id, old, true);
    if (this.c.size >= CAP) { try { ws.send('{"t":"full"}'); ws.close(4000, 'full'); } catch (e) {} return new Response(null, { status: 101, webSocket: cl }); }
    const used = new Set([...this.c.values()].map(o => o.q)); let q = 1; while (used.has(q)) q++;
    const me = { id, q, nn, ws, x: 0, z: 0, g: 0, ci: 0, has: false, info: null, p: null, far: null, chSeq: null, near: new Set(), win: 0, cnt: 0 };
    this.c.set(id, me);
    ws.addEventListener('message', e => this.onMsg(me, e.data));
    ws.addEventListener('close', () => this.drop(id, me, false));
    ws.addEventListener('error', () => this.drop(id, me, false));
    const n = this.c.size;
    this.send(me, { t: 'hello', n, cap: CAP, q });
    for (const o of this.c.values()) {
      if (o === me) continue;
      if (o.info) this.send(me, { t: 'i', k: o.id, q: o.q, i: o.info });
      this.send(o, { t: 'join', k: id, q, n });
    }
    this.sendFar(me);
    return new Response(null, { status: 101, webSocket: cl });
  }
  send(c, obj) { try { c.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch (e) {} }
  drop(id, c, replaced) {
    if (this.c.get(id) !== c) return;
    this.c.delete(id); try { c.ws.close(replaced ? 4001 : 1000, replaced ? 'replaced' : 'bye'); } catch (e) {}
    const n = this.c.size; for (const o of this.c.values()) { o.near.delete(id); this.send(o, { t: 'leave', k: id, n }); }
  }
  onMsg(c, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_BYTES) return;
    const now = Date.now(); if (now - c.win > 1000) { c.win = now; c.cnt = 0; } if (++c.cnt > MAX_RATE) return;
    let d; try { d = JSON.parse(raw); } catch (e) { return; }
    if (!d || d.t !== 's' || !d.p || typeof d.p !== 'object' || !Array.isArray(d.p.m) || d.p.m.length > 8) return;
    const p = d.p;
    if (p.i && typeof p.i === 'object') {   // 가족 구성·꾸미기가 바뀌면 모두에게
      c.info = p.i; delete p.i;
      const msg = JSON.stringify({ t: 'i', k: c.id, q: c.q, i: c.info });
      for (const o of this.c.values()) if (o !== c) this.send(o, msg);
    }
    c.ci = Number.isInteger(p.c) && p.c >= 0 && p.c < p.m.length ? p.c : 0;
    const row = p.m[c.ci];
    if (Array.isArray(row)) { c.x = num(row[0]); c.z = num(row[2]); c.has = true; }
    c.g = p.g === 1 ? 1 : 0; c.p = p;
    // 먼 가족에게 보낼 작은 묶음: 가족마다 [번호, 입장, 조종중, (x, z, 방향, 코드)×식구]
    const far = [c.q, c.g, c.ci];
    for (const r of p.m) {
      if (!Array.isArray(r)) { far.push(0, 0, 0, 0); continue; }
      const pc = SITP.has(r[4]) ? 1 : LIEP.has(r[4]) ? 2 : 0, y = Math.max(-3, Math.min(12, num(r[1])));
      far.push(r1(r[0]), r1(r[2]), r1(r[3]), (num(r[5]) > 0.15 ? 1 : 0) | (pc << 1) | ((num(r[6]) & 4) ? 8 : 0) | ((Math.round(y * 10) + 30) << 4));
    }
    c.far = far;
    if (now - this.lastNear > 1000) { this.lastNear = now; this.calcNear(); }
    const msg = JSON.stringify({ t: 's', k: c.id, p });
    const ch = Array.isArray(p.ch) && Number.isInteger(p.ch[0]) && p.ch[0] !== c.chSeq ? p.ch : null; if (ch) c.chSeq = ch[0];
    const chMsg = ch ? JSON.stringify({ t: 'c', k: c.id, ch }) : null;
    for (const o of this.c.values()) {
      if (o === c) continue;
      if (o.near.has(c.id) || c.near.has(o.id)) this.send(o, msg);
      else if (chMsg && o.has && Math.hypot(o.x - c.x, o.z - c.z) < CHAT_R) this.send(o, chMsg);
    }
    if (now - this.lastFar > FAR_MS) { this.lastFar = now; for (const o of this.c.values()) this.sendFar(o); }
  }
  calcNear() {   // 1초마다: 각 가족에게 가까운 가족(45m 안, 기기에 맞춰 8~16가족)을 정해 둠
    const L = [...this.c.values()].filter(o => o.has);
    for (const a of L) {
      const cand = [];
      for (const b of L) { if (b === a) continue; const d = Math.hypot(a.x - b.x, a.z - b.z); if (d < NEAR_R) cand.push([d, b]); }
      cand.sort((p, q) => p[0] - q[0]);
      const nx = new Set(cand.slice(0, a.nn).map(e => e[1].id));
      for (const k of nx) if (!a.near.has(k)) { const b = this.c.get(k); if (b && b.p) this.send(a, { t: 's', k, p: b.p }); }   // 새로 가까워진 가족은 바로 한 번
      a.near = nx;
    }
  }
  sendFar(c) {   // 모든 가족의 식구 위치를 2초마다 한 번에(가까운 가족 포함)
    const a = [];
    for (const o of this.c.values()) if (o !== c && o.far) a.push(o.far);
    this.send(c, { t: 'f', a, n: this.c.size });
  }
}
