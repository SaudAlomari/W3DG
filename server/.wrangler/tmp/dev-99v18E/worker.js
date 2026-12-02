var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
import { DurableObject } from "cloudflare:workers";

// accounts.js
var ITERATIONS = 1e5;
var SESSION_DAYS = 30;
var MAX_FAILS = 8;
var LOCK_SECONDS = 5 * 60;
var MAX_BODY = 2048;
var USERNAME = /^[a-z0-9_-]{3,16}$/;
var EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
var ORIGINS = [/^https:\/\/saudalomari\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
var enc = new TextEncoder();
var hex = /* @__PURE__ */ __name((buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""), "hex");
var unhex = /* @__PURE__ */ __name((s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16))), "unhex");
async function hashPassword(password, salt, iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}
__name(hashPassword, "hashPassword");
var sha256 = /* @__PURE__ */ __name(async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s))), "sha256");
function sameBytes(a, b) {
  a = new Uint8Array(a);
  b = new Uint8Array(b);
  if (a.length !== b.length) return false;
  return crypto.subtle.timingSafeEqual ? crypto.subtle.timingSafeEqual(a, b) : a.every((v, i) => v === b[i]);
}
__name(sameBytes, "sameBytes");
function cors(request) {
  const origin = request.headers.get("Origin") ?? "";
  const h = { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400", Vary: "Origin" };
  if (ORIGINS.some((re) => re.test(origin))) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
__name(cors, "cors");
var reply = /* @__PURE__ */ __name((request, status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store", ...cors(request) }
}), "reply");
async function getJSON(bucket, key) {
  const obj = await bucket.get(key);
  return obj ? obj.json() : null;
}
__name(getJSON, "getJSON");
var putJSON = /* @__PURE__ */ __name((bucket, key, value, onlyIfNew = false) => bucket.put(key, JSON.stringify(value), {
  httpMetadata: { contentType: "application/json" },
  ...onlyIfNew ? { onlyIf: { etagDoesNotMatch: "*" } } : {}
}), "putJSON");
async function newSession(bucket, user) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await putJSON(bucket, `sessions/${await sha256(token)}`, { username: user.username, expires: Date.now() + SESSION_DAYS * 864e5 });
  return { token, username: user.username, email: user.email };
}
__name(newSession, "newSession");
async function sessionUser(bucket, request) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get("Authorization") ?? "");
  if (!m) return null;
  const key = `sessions/${await sha256(m[1])}`;
  const s = await getJSON(bucket, key);
  if (!s) return null;
  if (s.expires < Date.now()) {
    await bucket.delete(key);
    return null;
  }
  const user = await getJSON(bucket, `users/${s.username}`);
  return user ? { user, key } : null;
}
__name(sessionUser, "sessionUser");
async function register(bucket, body) {
  const email = String(body.email ?? "").trim().toLowerCase();
  const username = String(body.username ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (!EMAIL.test(email) || email.length > 100) return [400, { error: "THAT EMAIL DOES NOT LOOK RIGHT" }];
  if (!USERNAME.test(username)) return [400, { error: "USERNAME: 3-16 LETTERS, DIGITS, - OR _" }];
  if (password.length < 8 || password.length > 64) return [400, { error: "PASSWORD: 8 TO 64 CHARACTERS" }];
  if (!await putJSON(bucket, `emails/${email}`, { username }, true)) return [409, { error: "THAT EMAIL ALREADY HAS AN ACCOUNT" }];
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const user = {
    username,
    email,
    salt: hex(salt),
    hash: hex(await hashPassword(password, salt)),
    iterations: ITERATIONS,
    created: Date.now(),
    fails: 0,
    lockedUntil: 0
  };
  if (!await putJSON(bucket, `users/${username}`, user, true)) {
    await bucket.delete(`emails/${email}`);
    return [409, { error: "THAT USERNAME IS TAKEN" }];
  }
  return [200, await newSession(bucket, user)];
}
__name(register, "register");
async function login(bucket, body) {
  const name = String(body.login ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const wrong = [401, { error: "WRONG USERNAME/EMAIL OR PASSWORD" }];
  if (!name || !password || password.length > 64) return wrong;
  let username = name;
  if (name.includes("@")) username = (await getJSON(bucket, `emails/${name}`))?.username;
  else if (!USERNAME.test(name)) return wrong;
  const user = username && await getJSON(bucket, `users/${username}`);
  if (!user) {
    await hashPassword(password, new Uint8Array(16));
    return wrong;
  }
  if (user.lockedUntil > Date.now()) return [429, { error: "TOO MANY TRIES: WAIT A FEW MINUTES" }];
  const ok = sameBytes(await hashPassword(password, unhex(user.salt), user.iterations), unhex(user.hash));
  if (!ok) {
    user.fails = (user.fails ?? 0) + 1;
    if (user.fails >= MAX_FAILS) {
      user.fails = 0;
      user.lockedUntil = Date.now() + LOCK_SECONDS * 1e3;
    }
    await putJSON(bucket, `users/${username}`, user);
    return wrong;
  }
  if (user.fails) {
    user.fails = 0;
    await putJSON(bucket, `users/${username}`, user);
  }
  return [200, await newSession(bucket, user)];
}
__name(login, "login");
async function handleAuth(request, env) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/auth/")) return null;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(request) });
  const bucket = env.ACCOUNTS;
  if (!bucket) return reply(request, 503, { error: "ACCOUNTS ARE NOT SET UP ON THE SERVER" });
  try {
    if (pathname === "/auth/me" && request.method === "GET") {
      const s = await sessionUser(bucket, request);
      return s ? reply(request, 200, { username: s.user.username, email: s.user.email }) : reply(request, 401, { error: "PLEASE LOG IN AGAIN" });
    }
    if (request.method !== "POST") return reply(request, 405, { error: "NOT ALLOWED" });
    if (pathname === "/auth/logout") {
      const s = await sessionUser(bucket, request);
      if (s) await bucket.delete(s.key);
      return reply(request, 200, { ok: true });
    }
    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply(request, 413, { error: "TOO LONG" });
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(request, 400, { error: "BAD REQUEST" });
    }
    if (!body || typeof body !== "object") return reply(request, 400, { error: "BAD REQUEST" });
    let out;
    if (pathname === "/auth/register") out = await register(bucket, body);
    else if (pathname === "/auth/login") out = await login(bucket, body);
    else return reply(request, 404, { error: "NOT FOUND" });
    return reply(request, out[0], out[1]);
  } catch (e) {
    console.error(e);
    return reply(request, 500, { error: "SERVER ERROR, TRY AGAIN" });
  }
}
__name(handleAuth, "handleAuth");

// worker.js
var MAX_MESSAGE = 16 * 1024;
var ID = /^[a-z0-9]{1,12}$/;
var Lobby = class extends DurableObject {
  static {
    __name(this, "Lobby");
  }
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  async fetch(request) {
    const id = new URL(request.url).searchParams.get("id");
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [id]);
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, data) {
    if (typeof data !== "string" || data.length > MAX_MESSAGE) return;
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (!m || typeof m.channel !== "string" || !m.msg || typeof m.msg !== "object") return;
    const [from] = this.ctx.getTags(ws);
    const out = JSON.stringify({ channel: m.channel, msg: { ...m.msg, from } });
    let targets = [];
    if (m.channel === "pub") targets = this.ctx.getWebSockets().filter((s) => s !== ws);
    else if (m.channel.startsWith("to/") && ID.test(m.channel.slice(3))) targets = this.ctx.getWebSockets(m.channel.slice(3));
    for (const s of targets) {
      try {
        s.send(out);
      } catch {
      }
    }
  }
  webSocketClose(ws, code) {
    try {
      ws.close(code, "bye");
    } catch {
    }
  }
};
var worker_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const auth = await handleAuth(request, env);
    if (auth) return auth;
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("W3DG lobby: up and running.\n", { headers: { "content-type": "text/plain" } });
    }
    const id = (url.searchParams.get("id") ?? "").toLowerCase();
    if (!ID.test(id)) return new Response("player id needed", { status: 400 });
    return env.LOBBY.get(env.LOBBY.idFromName("main")).fetch(request);
  }
};

// ../../../../tmp/wr/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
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

// ../../../../tmp/wr/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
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

// .wrangler/tmp/bundle-ltwoX3/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = worker_default;

// ../../../../tmp/wr/node_modules/wrangler/templates/middleware/common.ts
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

// .wrangler/tmp/bundle-ltwoX3/middleware-loader.entry.ts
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
  Lobby,
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=worker.js.map
