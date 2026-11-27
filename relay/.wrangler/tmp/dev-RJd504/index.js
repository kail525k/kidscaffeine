var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
var CAP = 100;
var NEAR_R = 45;
var FAR_MS = 2e3;
var CHAT_R = 30;
var MAX_BYTES = 9e3;
var MAX_RATE = 6;
var ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
var ROOM_RE = /^(b([1-9][0-9]?)|r-[a-z0-9]{4,8})$/;
var SITP = /* @__PURE__ */ new Set(["sit", "eat", "phone", "massage", "type", "draw", "crysit", "dig", "rock", "rockBig", "slide", "float"]);
var LIEP = /* @__PURE__ */ new Set(["lie", "sleep", "tantrum", "sleepc"]);
var okOrigin = /* @__PURE__ */ __name((o) => !o || /^https:\/\/kidscaffeine(-[a-z0-9-]+)?\.vercel\.app$/.test(o) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o) || o === "http://kc.test", "okOrigin");
var num = /* @__PURE__ */ __name((v) => typeof v === "number" && isFinite(v) ? v : 0, "num");
var r1 = /* @__PURE__ */ __name((v) => Math.round(num(v) * 10) / 10, "r1");
var src_default = {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === "/" || u.pathname === "/health") return new Response("kidscaffeine relay ok", { headers: { "content-type": "text/plain; charset=utf-8" } });
    const m = u.pathname.match(/^\/room\/([a-z0-9-]{2,12})$/);
    if (!m || !ROOM_RE.test(m[1])) return new Response("not found", { status: 404 });
    if (req.headers.get("Upgrade") !== "websocket") return new Response("websocket only", { status: 426 });
    if (!okOrigin(req.headers.get("Origin"))) return new Response("forbidden", { status: 403 });
    if (!ID_RE.test(u.searchParams.get("id") || "")) return new Response("bad id", { status: 400 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
  }
};
var Room = class {
  static {
    __name(this, "Room");
  }
  constructor(ctx, env) {
    this.ctx = ctx;
    this.c = /* @__PURE__ */ new Map();
    this.lastNear = 0;
    this.lastFar = 0;
  }
  async fetch(req) {
    const sp = new URL(req.url).searchParams, id = sp.get("id"), nn = Math.max(4, Math.min(16, parseInt(sp.get("nn") || "16", 10) || 16));
    const pair = new WebSocketPair(), cl = pair[0], ws = pair[1];
    ws.accept();
    const old = this.c.get(id);
    if (old) this.drop(id, old, true);
    if (this.c.size >= CAP) {
      try {
        ws.send('{"t":"full"}');
        ws.close(4e3, "full");
      } catch (e) {
      }
      return new Response(null, { status: 101, webSocket: cl });
    }
    const used = new Set([...this.c.values()].map((o) => o.q));
    let q = 1;
    while (used.has(q)) q++;
    const me = { id, q, nn, ws, x: 0, z: 0, g: 0, ci: 0, has: false, info: null, p: null, far: null, chSeq: null, near: /* @__PURE__ */ new Set(), win: 0, cnt: 0 };
    this.c.set(id, me);
    ws.addEventListener("message", (e) => this.onMsg(me, e.data));
    ws.addEventListener("close", () => this.drop(id, me, false));
    ws.addEventListener("error", () => this.drop(id, me, false));
    const n = this.c.size;
    this.send(me, { t: "hello", n, cap: CAP, q });
    for (const o of this.c.values()) {
      if (o === me) continue;
      if (o.info) this.send(me, { t: "i", k: o.id, q: o.q, i: o.info });
      this.send(o, { t: "join", k: id, q, n });
    }
    this.sendFar(me);
    return new Response(null, { status: 101, webSocket: cl });
  }
  send(c, obj) {
    try {
      c.ws.send(typeof obj === "string" ? obj : JSON.stringify(obj));
    } catch (e) {
    }
  }
  drop(id, c, replaced) {
    if (this.c.get(id) !== c) return;
    this.c.delete(id);
    try {
      c.ws.close(replaced ? 4001 : 1e3, replaced ? "replaced" : "bye");
    } catch (e) {
    }
    const n = this.c.size;
    for (const o of this.c.values()) {
      o.near.delete(id);
      this.send(o, { t: "leave", k: id, n });
    }
  }
  onMsg(c, raw) {
    if (typeof raw !== "string" || raw.length > MAX_BYTES) return;
    const now = Date.now();
    if (now - c.win > 1e3) {
      c.win = now;
      c.cnt = 0;
    }
    if (++c.cnt > MAX_RATE) return;
    let d;
    try {
      d = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (!d || d.t !== "s" || !d.p || typeof d.p !== "object" || !Array.isArray(d.p.m) || d.p.m.length > 8) return;
    const p = d.p;
    if (p.i && typeof p.i === "object") {
      c.info = p.i;
      delete p.i;
      const msg2 = JSON.stringify({ t: "i", k: c.id, q: c.q, i: c.info });
      for (const o of this.c.values()) if (o !== c) this.send(o, msg2);
    }
    c.ci = Number.isInteger(p.c) && p.c >= 0 && p.c < p.m.length ? p.c : 0;
    const row = p.m[c.ci];
    if (Array.isArray(row)) {
      c.x = num(row[0]);
      c.z = num(row[2]);
      c.has = true;
    }
    c.g = p.g === 1 ? 1 : 0;
    c.p = p;
    const far = [c.q, c.g, c.ci];
    for (const r of p.m) {
      if (!Array.isArray(r)) {
        far.push(0, 0, 0, 0);
        continue;
      }
      const pc = SITP.has(r[4]) ? 1 : LIEP.has(r[4]) ? 2 : 0, y = Math.max(-3, Math.min(12, num(r[1])));
      far.push(r1(r[0]), r1(r[2]), r1(r[3]), (num(r[5]) > 0.15 ? 1 : 0) | pc << 1 | (num(r[6]) & 4 ? 8 : 0) | Math.round(y * 10) + 30 << 4);
    }
    c.far = far;
    if (now - this.lastNear > 1e3) {
      this.lastNear = now;
      this.calcNear();
    }
    const msg = JSON.stringify({ t: "s", k: c.id, p });
    const ch = Array.isArray(p.ch) && Number.isInteger(p.ch[0]) && p.ch[0] !== c.chSeq ? p.ch : null;
    if (ch) c.chSeq = ch[0];
    const chMsg = ch ? JSON.stringify({ t: "c", k: c.id, ch }) : null;
    for (const o of this.c.values()) {
      if (o === c) continue;
      if (o.near.has(c.id) || c.near.has(o.id)) this.send(o, msg);
      else if (chMsg && o.has && Math.hypot(o.x - c.x, o.z - c.z) < CHAT_R) this.send(o, chMsg);
    }
    if (now - this.lastFar > FAR_MS) {
      this.lastFar = now;
      for (const o of this.c.values()) this.sendFar(o);
    }
  }
  calcNear() {
    const L = [...this.c.values()].filter((o) => o.has);
    for (const a of L) {
      const cand = [];
      for (const b of L) {
        if (b === a) continue;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d < NEAR_R) cand.push([d, b]);
      }
      cand.sort((p, q) => p[0] - q[0]);
      const nx = new Set(cand.slice(0, a.nn).map((e) => e[1].id));
      for (const k of nx) if (!a.near.has(k)) {
        const b = this.c.get(k);
        if (b && b.p) this.send(a, { t: "s", k, p: b.p });
      }
      a.near = nx;
    }
  }
  sendFar(c) {
    const a = [];
    for (const o of this.c.values()) if (o !== c && o.far) a.push(o.far);
    this.send(c, { t: "f", a, n: this.c.size });
  }
};

// ../../relaytest/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../relaytest/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-b4KHy4/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// ../../relaytest/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-b4KHy4/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  Room,
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
