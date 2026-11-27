/* 키즈카페인 실시간 중계 서버 (Cloudflare Worker + Durable Object)
   - 지점(방)마다 Durable Object 하나: /room/b1, /room/b2 … , 우리끼리 방은 /room/r-코드
   - 지점 하나에 최대 100가족(접속 100개)
   - 각 가족은 자기 가족 상태만 보내고(초당 2~3번), 서버가 "가까운 가족"(반경 22m 안 가장 가까운 16가족)에게만 바로 넘겨줌
   - 먼 가족은 3초마다 위치만 한 번에 묶어서 보냄 → 100가족이어도 휴대폰 데이터·배터리 부담이 작음
   - 가족 구성·꾸미기(info)는 바뀔 때만 모두에게 보냄 */
const CAP = 100, NEAR_R = 22, NEAR_N = 16, FAR_MS = 3000, MAX_BYTES = 9000, MAX_RATE = 6;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROOM_RE = /^(b([1-9][0-9]?)|r-[a-z0-9]{4,8})$/;
const okOrigin = o => !o || /^https:\/\/kidscaffeine(-[a-z0-9-]+)?\.vercel\.app$/.test(o) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o) || o === 'http://kc.test';

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/' || u.pathname === '/health') return new Response('kidscaffeine relay ok', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const m = u.pathname.match(/^\/room\/([a-z0-9-]{2,12})$/);
    if (!m || !ROOM_RE.test(m[1])) return new Response('not found', { status: 404 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    if (!okOrigin(req.headers.get('Origin'))) return new Response('forbidden', { status: 403 });
    const id = u.searchParams.get('id') || '';
    if (!ID_RE.test(id)) return new Response('bad id', { status: 400 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
  }
};

export class Room {
  constructor(ctx, env) { this.ctx = ctx; this.c = new Map(); this.lastNear = 0; this.lastFar = 0; }
  async fetch(req) {
    const id = new URL(req.url).searchParams.get('id');
    const pair = new WebSocketPair(), cl = pair[0], ws = pair[1];
    ws.accept();
    const old = this.c.get(id); if (old) this.drop(id, old, true);
    if (this.c.size >= CAP) { try { ws.send('{"t":"full"}'); ws.close(4000, 'full'); } catch (e) {} return new Response(null, { status: 101, webSocket: cl }); }
    const me = { id, ws, x: 0, z: 0, g: 0, has: false, info: null, p: null, near: new Set(), sentAt: new Map(), win: 0, cnt: 0 };
    this.c.set(id, me);
    ws.addEventListener('message', e => this.onMsg(me, e.data));
    ws.addEventListener('close', () => this.drop(id, me, false));
    ws.addEventListener('error', () => this.drop(id, me, false));
    const n = this.c.size;
    this.send(me, { t: 'hello', n, cap: CAP });
    for (const o of this.c.values()) {
      if (o === me) continue;
      if (o.info) this.send(me, { t: 'i', k: o.id, i: o.info });
      this.send(o, { t: 'join', k: id, n });
    }
    this.sendFar(me);
    return new Response(null, { status: 101, webSocket: cl });
  }
  send(c, obj) { try { c.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch (e) {} }
  drop(id, c, replaced) {
    if (this.c.get(id) !== c) return;
    this.c.delete(id); try { c.ws.close(replaced ? 4001 : 1000, replaced ? 'replaced' : 'bye'); } catch (e) {}
    const n = this.c.size; for (const o of this.c.values()) { o.near.delete(id); o.sentAt.delete(id); this.send(o, { t: 'leave', k: id, n }); }
  }
  onMsg(c, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_BYTES) return;
    const now = Date.now(); if (now - c.win > 1000) { c.win = now; c.cnt = 0; } if (++c.cnt > MAX_RATE) return;
    let d; try { d = JSON.parse(raw); } catch (e) { return; }
    if (!d || d.t !== 's' || !d.p || typeof d.p !== 'object' || !Array.isArray(d.p.m)) return;
    const p = d.p;
    if (p.i && typeof p.i === 'object') {   // 가족 구성·꾸미기가 바뀌면 모두에게
      c.info = p.i; delete p.i;
      const msg = JSON.stringify({ t: 'i', k: c.id, i: c.info });
      for (const o of this.c.values()) if (o !== c) this.send(o, msg);
    }
    const ci = Number.isInteger(p.c) ? p.c : 0, row = p.m[ci] || p.m[0];
    if (Array.isArray(row) && typeof row[0] === 'number' && typeof row[2] === 'number') { c.x = row[0]; c.z = row[2]; c.has = true; }
    c.g = p.g === 1 ? 1 : 0; c.p = p;
    if (now - this.lastNear > 1000) { this.lastNear = now; this.calcNear(); }
    const msg = JSON.stringify({ t: 's', k: c.id, p });
    for (const o of this.c.values()) {
      if (o === c) continue;
      if (o.near.has(c.id) || c.near.has(o.id)) this.send(o, msg);
    }
    if (now - this.lastFar > FAR_MS) { this.lastFar = now; for (const o of this.c.values()) this.sendFar(o); }
  }
  calcNear() {   // 1초마다: 각 가족에게 가까운 가족 16개(22m 안)를 정해 둠
    const L = [...this.c.values()].filter(o => o.has);
    for (const a of L) {
      const cand = [];
      for (const b of L) { if (b === a) continue; const d = Math.hypot(a.x - b.x, a.z - b.z); if (d < NEAR_R) cand.push([d, b]); }
      cand.sort((p, q) => p[0] - q[0]);
      const nx = new Set(cand.slice(0, NEAR_N).map(e => e[1].id));
      for (const k of nx) if (!a.near.has(k)) { const b = this.c.get(k); if (b && b.p) this.send(a, { t: 's', k, p: b.p }); }   // 새로 가까워진 가족은 바로 한 번
      a.near = nx;
    }
  }
  sendFar(c) {   // 먼 가족 포함 모든 가족 위치를 3초마다 한 번에
    const a = [];
    for (const o of this.c.values()) if (o !== c && o.has) a.push([o.id, Math.round(o.x * 10) / 10, Math.round(o.z * 10) / 10, o.g]);
    this.send(c, { t: 'f', a, n: this.c.size });
  }
}
