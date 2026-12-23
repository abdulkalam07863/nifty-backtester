const { queryGeneric, mutationGeneric, internalQueryGeneric, internalMutationGeneric } = require("convex/server");
const { v } = require("convex/values");

const q = (args, handler) => queryGeneric({ args, handler });
const m = (args, handler) => mutationGeneric({ args, handler });
const iq = (args, handler) => internalQueryGeneric({ args, handler });
const im = (args, handler) => internalMutationGeneric({ args, handler });

// users
export const getUserByUsername = iq({ username: v.string() }, async (ctx, { username }) => {
  return await ctx.db.query("users").withIndex("by_username", (q) => q.eq("username", username)).first();
});

export const getUserById = iq({ id: v.id("users") }, async (ctx, { id }) => {
  return await ctx.db.get(id);
});

export const countUsers = iq({}, async (ctx) => {
  const rows = await ctx.db.query("users").collect();
  return rows.length;
});

export const createUserInternal = im(
  {
    username: v.string(),
    passwordSalt: v.string(),
    passwordHash: v.string(),
    iterations: v.number(),
    role: v.string(),
    active: v.boolean(),
  },
  async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("users", {
      username: args.username,
      passwordSalt: args.passwordSalt,
      passwordHash: args.passwordHash,
      iterations: args.iterations,
      role: args.role,
      active: args.active,
      createdAt: now,
      updatedAt: now,
    });
  }
);

export const updateUserPasswordInternal = im(
  { id: v.id("users"), passwordSalt: v.string(), passwordHash: v.string(), iterations: v.number() },
  async (ctx, args) => {
    await ctx.db.patch(args.id, {
      passwordSalt: args.passwordSalt,
      passwordHash: args.passwordHash,
      iterations: args.iterations,
      updatedAt: Date.now(),
    });
  }
);

export const updateUserActiveInternal = im(
  { id: v.id("users"), active: v.boolean() },
  async (ctx, args) => {
    await ctx.db.patch(args.id, { active: args.active, updatedAt: Date.now() });
  }
);

export const deleteUserInternal = im({ id: v.id("users") }, async (ctx, { id }) => {
  await ctx.db.delete(id);
});

export const listUsers = iq({}, async (ctx) => {
  const rows = await ctx.db.query("users").collect();
  return rows.map((u) => ({
    id: u._id,
    username: u.username,
    role: u.role,
    active: u.active,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  }));
});

// sessions
export const createSessionInternal = im(
  { userId: v.id("users"), tokenHash: v.string(), expiresAt: v.number() },
  async (ctx, args) => {
    const now = Date.now();
    await ctx.db.insert("sessions", {
      tokenHash: args.tokenHash,
      userId: args.userId,
      expiresAt: args.expiresAt,
      createdAt: now,
    });
  }
);

export const getSessionByTokenHash = iq({ tokenHash: v.string() }, async (ctx, { tokenHash }) => {
  return await ctx.db.query("sessions").withIndex("by_token", (q) => q.eq("tokenHash", tokenHash)).first();
});

export const deleteSessionByTokenHash = im({ tokenHash: v.string() }, async (ctx, { tokenHash }) => {
  const s = await ctx.db.query("sessions").withIndex("by_token", (q) => q.eq("tokenHash", tokenHash)).first();
  if (s) await ctx.db.delete(s._id);
});

export const deleteSessionsForUser = im({ userId: v.id("users") }, async (ctx, { userId }) => {
  const rows = await ctx.db.query("sessions").collect();
  for (const s of rows) {
    if (s.userId === userId) await ctx.db.delete(s._id);
  }
});

// login attempts
export const getLoginAttempts = iq({ username: v.string() }, async (ctx, { username }) => {
  return await ctx.db.query("loginAttempts").withIndex("by_username", (q) => q.eq("username", username)).first();
});

export const upsertLoginAttempts = im(
  { username: v.string(), failures: v.number(), lockedUntil: v.number() },
  async (ctx, args) => {
    const existing = await ctx.db.query("loginAttempts").withIndex("by_username", (q) => q.eq("username", args.username)).first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        failures: args.failures,
        lockedUntil: args.lockedUntil,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("loginAttempts", {
        username: args.username,
        failures: args.failures,
        lockedUntil: args.lockedUntil,
        updatedAt: Date.now(),
      });
    }
  }
);

// data
export const getDataFile = iq({ key: v.string() }, async (ctx, { key }) => {
  return await ctx.db.query("dataFiles").withIndex("by_key", (q) => q.eq("key", key)).first();
});

export const listDataFiles = iq({}, async (ctx) => {
  return await ctx.db.query("dataFiles").collect();
});

export const recordUpload = im(
  { syncId: v.string(), tf: v.string(), index: v.number(), storageId: v.id("_storage"), size: v.number() },
  async (ctx, args) => {
    const existing = await ctx.db
      .query("dataUploads")
      .withIndex("by_sync_tf_index", (q) => q.eq("syncId", args.syncId).eq("tf", args.tf).eq("index", args.index))
      .first();
    if (existing) {
      const old = existing.storageId;
      await ctx.db.patch(existing._id, { storageId: args.storageId, size: args.size, createdAt: Date.now() });
      return old;
    }
    await ctx.db.insert("dataUploads", {
      syncId: args.syncId,
      tf: args.tf,
      index: args.index,
      storageId: args.storageId,
      size: args.size,
      createdAt: Date.now(),
    });
    return null;
  }
);

export const getUploads = iq({ syncId: v.string(), tf: v.string() }, async (ctx, { syncId, tf }) => {
  return await ctx.db
    .query("dataUploads")
    .withIndex("by_sync_tf_index", (q) => q.eq("syncId", syncId).eq("tf", tf))
    .collect();
});

export const upsertDataFile = im(
  { key: v.string(), syncId: v.string(), storageIds: v.array(v.id("_storage")), totalSize: v.number() },
  async (ctx, args) => {
    const existing = await ctx.db.query("dataFiles").withIndex("by_key", (q) => q.eq("key", args.key)).first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        syncId: args.syncId,
        storageIds: args.storageIds,
        totalSize: args.totalSize,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("dataFiles", {
        key: args.key,
        syncId: args.syncId,
        storageIds: args.storageIds,
        totalSize: args.totalSize,
        updatedAt: Date.now(),
      });
    }
  }
);

export const deleteUploads = im({ syncId: v.string(), tf: v.string() }, async (ctx, { syncId, tf }) => {
  const rows = await ctx.db
    .query("dataUploads")
    .withIndex("by_sync_tf_index", (q) => q.eq("syncId", syncId).eq("tf", tf))
    .collect();
  for (const r of rows) await ctx.db.delete(r._id);
});
