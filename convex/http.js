const { httpRouter, httpActionGeneric } = require("convex/server");
const { v } = require("convex/values");
const { makeFunctionReference } = require("convex/server");

const M = (name) => makeFunctionReference(name);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Sync-Secret",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function text(body, status = 200, contentType = "text/plain") {
  return new Response(body, { status, headers: { ...CORS, "Content-Type": contentType } });
}

function unauthorized(msg = "Unauthorized") {
  return json({ error: msg }, 401);
}

function forbidden(msg = "Forbidden") {
  return json({ error: msg }, 403);
}

function bad(msg = "Bad request") {
  return json({ error: msg }, 400);
}

function notFound(msg = "Not found") {
  return json({ error: msg }, 404);
}

function tooMany(msg = "Too many attempts") {
  return json({ error: msg }, 429);
}

async function sha256Hex(input) {
  const enc = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function pbkdf2(password, saltBytes, iterations) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

function randomBytes(n) {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

function randomToken() {
  return bytesToBase64(randomBytes(32)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await pbkdf2(password, salt, 210000);
  return {
    salt: bytesToBase64(salt),
    hash: bytesToBase64(hash),
    iterations: 210000,
  };
}

async function verifyPassword(password, saltB64, iterations, hashB64) {
  const salt = base64ToBytes(saltB64);
  const computed = await pbkdf2(password, salt, iterations);
  const a = bytesToBase64(computed);
  if (a.length !== hashB64.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ hashB64.charCodeAt(i);
  return diff === 0;
}

function validateUsername(username) {
  return typeof username === "string" && /^[a-z0-9][a-z0-9._-]{2,31}$/.test(username);
}

function validatePassword(password) {
  return typeof password === "string" && password.length >= 8 && password.length <= 128;
}

async function getSession(ctx, request) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const session = await ctx.runQuery(M("users:getSessionByTokenHash"), { tokenHash });
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    await ctx.runMutation(M("users:deleteSessionByTokenHash"), { tokenHash });
    return null;
  }
  const user = await ctx.runQuery(M("users:getUserById"), { id: session.userId });
  if (!user || !user.active) {
    await ctx.runMutation(M("users:deleteSessionByTokenHash"), { tokenHash });
    return null;
  }
  return { user, session, tokenHash };
}

async function requireSession(ctx, request) {
  const s = await getSession(ctx, request);
  if (!s) throw new Error("unauthorized");
  return s;
}

async function requireAdmin(ctx, request) {
  const s = await requireSession(ctx, request);
  if (s.user.role !== "admin") throw new Error("forbidden");
  return s;
}

function parsePath(request) {
  const url = new URL(request.url);
  return { url, path: url.pathname, params: url.searchParams };
}

const http = httpRouter();

// CORS preflight
http.route({
  pathPrefix: "/api/",
  method: "OPTIONS",
  handler: httpActionGeneric(async () => new Response(null, { status: 204, headers: CORS })),
});

// health
http.route({
  path: "/api/health",
  method: "GET",
  handler: httpActionGeneric(async () => json({ ok: true })),
});

// setup status
http.route({
  path: "/api/setup/status",
  method: "GET",
  handler: httpActionGeneric(async (ctx) => {
    try {
      const count = await ctx.runQuery(M("users:countUsers"), {});
      return json({ needsSetup: count === 0 });
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// setup (first admin)
http.route({
  path: "/api/setup",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      const count = await ctx.runQuery(M("users:countUsers"), {});
      if (count > 0) return forbidden("Setup already complete");
      const body = await request.json();
      const username = String(body.username || "").toLowerCase().trim();
      const password = String(body.password || "");
      if (!validateUsername(username)) return bad("Invalid user ID");
      if (!validatePassword(password)) return bad("Password must be at least 8 characters");
      const hp = await hashPassword(password);
      const userId = await ctx.runMutation(M("users:createUserInternal"), {
        username,
        passwordSalt: hp.salt,
        passwordHash: hp.hash,
        iterations: hp.iterations,
        role: "admin",
        active: true,
      });
      const token = randomToken();
      const tokenHash = await sha256Hex(token);
      await ctx.runMutation(M("users:createSessionInternal"), {
        userId,
        tokenHash,
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      return json({ token, user: { id: userId, username, role: "admin" } });
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// login
http.route({
  path: "/api/login",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      const body = await request.json();
      const username = String(body.username || "").toLowerCase().trim();
      const password = String(body.password || "");
      if (!validateUsername(username) || !password) return bad("Invalid credentials");

      const attempt = await ctx.runQuery(M("users:getLoginAttempts"), { username });
      if (attempt && attempt.lockedUntil > Date.now()) {
        return tooMany("Too many failed attempts. Try again later.");
      }

      const user = await ctx.runQuery(M("users:getUserByUsername"), { username });
      if (!user || !user.active) {
        await ctx.runMutation(M("users:upsertLoginAttempts"), {
          username,
          failures: (attempt ? attempt.failures : 0) + 1,
          lockedUntil: (attempt && attempt.failures + 1 >= 5) ? Date.now() + 5 * 60 * 1000 : 0,
        });
        return unauthorized("Invalid credentials");
      }
      const ok = await verifyPassword(password, user.passwordSalt, user.iterations, user.passwordHash);
      if (!ok) {
        const failures = (attempt ? attempt.failures : 0) + 1;
        await ctx.runMutation(M("users:upsertLoginAttempts"), {
          username,
          failures,
          lockedUntil: failures >= 5 ? Date.now() + 5 * 60 * 1000 : 0,
        });
        return unauthorized("Invalid credentials");
      }
      await ctx.runMutation(M("users:upsertLoginAttempts"), { username, failures: 0, lockedUntil: 0 });

      const token = randomToken();
      const tokenHash = await sha256Hex(token);
      await ctx.runMutation(M("users:createSessionInternal"), {
        userId: user._id,
        tokenHash,
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      return json({ token, user: { id: user._id, username: user.username, role: user.role } });
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// logout
http.route({
  path: "/api/logout",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      const s = await getSession(ctx, request);
      if (s) await ctx.runMutation(M("users:deleteSessionByTokenHash"), { tokenHash: s.tokenHash });
      return json({ ok: true });
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// me
http.route({
  path: "/api/me",
  method: "GET",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      const s = await requireSession(ctx, request);
      return json({ id: s.user._id, username: s.user.username, role: s.user.role });
    } catch (e) {
      return unauthorized();
    }
  }),
});

// meta
http.route({
  path: "/api/meta",
  method: "GET",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      await requireSession(ctx, request);
      const metaDoc = await ctx.runQuery(M("users:getDataFile"), { key: "meta" });
      if (!metaDoc) return notFound("Data not synced yet");
      const blob = await ctx.storage.get(metaDoc.storageIds[0]);
      const text = await blob.text();
      const parsed = JSON.parse(text);
      const files = await ctx.runQuery(M("users:listDataFiles"), {});
      const storage = {};
      for (const f of files) {
        if (f.key === "meta") continue;
        storage[f.key] = { chunks: f.storageIds.length, size: f.totalSize };
      }
      return json({ ...parsed, storage });
    } catch (e) {
      if (String(e).includes("unauthorized")) return unauthorized();
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// data
http.route({
  pathPrefix: "/api/data/",
  method: "GET",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      await requireSession(ctx, request);
      const url = new URL(request.url);
      const parts = url.pathname.split("/").filter(Boolean);
      // /api/data/:tf
      const tf = decodeURIComponent(parts[2] || "");
      const chunk = Number(url.searchParams.get("chunk") || "0");
      const doc = await ctx.runQuery(M("users:getDataFile"), { key: tf });
      if (!doc || !doc.storageIds || chunk < 0 || chunk >= doc.storageIds.length) {
        return notFound("Data not found");
      }
      const blob = await ctx.storage.get(doc.storageIds[chunk]);
      if (!blob) return notFound("Data missing");
      return new Response(blob, {
        status: 200,
        headers: {
          ...CORS,
          "Content-Type": "application/octet-stream",
          "Cache-Control": "private, max-age=3600",
        },
      });
    } catch (e) {
      if (String(e).includes("unauthorized")) return unauthorized();
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// admin: list users
http.route({
  path: "/api/admin/users",
  method: "GET",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      await requireAdmin(ctx, request);
      const users = await ctx.runQuery(M("users:listUsers"), {});
      return json({ users });
    } catch (e) {
      if (String(e).includes("unauthorized")) return unauthorized();
      if (String(e).includes("forbidden")) return forbidden();
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// admin: create user
http.route({
  path: "/api/admin/users",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      await requireAdmin(ctx, request);
      const body = await request.json();
      const username = String(body.username || "").toLowerCase().trim();
      const password = String(body.password || "");
      if (!validateUsername(username)) return bad("Invalid user ID");
      if (!validatePassword(password)) return bad("Password must be at least 8 characters");
      const existing = await ctx.runQuery(M("users:getUserByUsername"), { username });
      if (existing) return bad("User ID already exists");
      const hp = await hashPassword(password);
      const userId = await ctx.runMutation(M("users:createUserInternal"), {
        username,
        passwordSalt: hp.salt,
        passwordHash: hp.hash,
        iterations: hp.iterations,
        role: "user",
        active: true,
      });
      return json({ user: { id: userId, username, role: "user", active: true } });
    } catch (e) {
      if (String(e).includes("unauthorized")) return unauthorized();
      if (String(e).includes("forbidden")) return forbidden();
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// admin: reset password
http.route({
  pathPrefix: "/api/admin/users/",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      await requireAdmin(ctx, request);
      const url = new URL(request.url);
      const parts = url.pathname.split("/").filter(Boolean);
      // /api/admin/users/:id/password
      if (parts.length < 5 || parts[4] !== "password") return notFound();
      const id = parts[3];
      const body = await request.json();
      const password = String(body.password || "");
      if (!validatePassword(password)) return bad("Password must be at least 8 characters");
      const hp = await hashPassword(password);
      await ctx.runMutation(M("users:updateUserPasswordInternal"), {
        id,
        passwordSalt: hp.salt,
        passwordHash: hp.hash,
        iterations: hp.iterations,
      });
      await ctx.runMutation(M("users:deleteSessionsForUser"), { userId: id });
      return json({ ok: true });
    } catch (e) {
      if (String(e).includes("unauthorized")) return unauthorized();
      if (String(e).includes("forbidden")) return forbidden();
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// admin: set active
http.route({
  pathPrefix: "/api/admin/users/",
  method: "PUT",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      const s = await requireAdmin(ctx, request);
      const url = new URL(request.url);
      const parts = url.pathname.split("/").filter(Boolean);
      // /api/admin/users/:id/active
      if (parts.length < 5 || parts[4] !== "active") return notFound();
      const id = parts[3];
      if (id === s.user._id) return bad("Cannot change your own status");
      const body = await request.json();
      const active = !!body.active;
      await ctx.runMutation(M("users:updateUserActiveInternal"), { id, active });
      if (!active) await ctx.runMutation(M("users:deleteSessionsForUser"), { userId: id });
      return json({ ok: true });
    } catch (e) {
      if (String(e).includes("unauthorized")) return unauthorized();
      if (String(e).includes("forbidden")) return forbidden();
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// admin: delete user
http.route({
  pathPrefix: "/api/admin/users/",
  method: "DELETE",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      const s = await requireAdmin(ctx, request);
      const url = new URL(request.url);
      const parts = url.pathname.split("/").filter(Boolean);
      // /api/admin/users/:id
      if (parts.length < 4) return notFound();
      const id = parts[3];
      if (id === s.user._id) return bad("Cannot delete yourself");
      await ctx.runMutation(M("users:deleteSessionsForUser"), { userId: id });
      await ctx.runMutation(M("users:deleteUserInternal"), { id });
      return json({ ok: true });
    } catch (e) {
      if (String(e).includes("unauthorized")) return unauthorized();
      if (String(e).includes("forbidden")) return forbidden();
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// internal upload
http.route({
  path: "/api/internal/upload",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      const secret = process.env.DATA_SYNC_SECRET || "";
      if (!secret || request.headers.get("X-Sync-Secret") !== secret) return unauthorized("Bad sync secret");
      const url = new URL(request.url);
      const tf = url.searchParams.get("tf");
      const syncId = url.searchParams.get("syncId");
      const index = Number(url.searchParams.get("index"));
      const total = Number(url.searchParams.get("total"));
      if (!tf || !syncId || !Number.isFinite(index) || !Number.isFinite(total)) return bad("Missing params");
      const blob = await request.blob();
      const storageId = await ctx.storage.store(blob);
      const old = await ctx.runMutation(M("users:recordUpload"), {
        syncId,
        tf,
        index,
        storageId,
        size: blob.size,
      });
      if (old) {
        try { await ctx.storage.delete(old); } catch (e) {}
      }
      return json({ ok: true, storageId, size: blob.size });
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

// internal finalize
http.route({
  path: "/api/internal/finalize",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    try {
      const secret = process.env.DATA_SYNC_SECRET || "";
      if (!secret || request.headers.get("X-Sync-Secret") !== secret) return unauthorized("Bad sync secret");
      const body = await request.json();
      const tf = String(body.tf || "");
      const syncId = String(body.syncId || "");
      const total = Number(body.total);
      const size = Number(body.size || 0);
      if (!tf || !syncId || !Number.isFinite(total) || total <= 0) return bad("Missing params");
      const uploads = await ctx.runQuery(M("users:getUploads"), { syncId, tf });
      if (uploads.length < total) return bad("Missing chunks");
      const sorted = uploads.slice().sort((a, b) => a.index - b.index);
      const storageIds = sorted.map((u) => u.storageId);
      const old = await ctx.runQuery(M("users:getDataFile"), { key: tf });
      await ctx.runMutation(M("users:upsertDataFile"), {
        key: tf,
        syncId,
        storageIds,
        totalSize: size || storageIds.reduce((a, u) => a, 0),
      });
      if (old && old.storageIds) {
        for (const id of old.storageIds) {
          try { await ctx.storage.delete(id); } catch (e) {}
        }
      }
      await ctx.runMutation(M("users:deleteUploads"), { syncId, tf });
      return json({ ok: true });
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  }),
});

export default http;
