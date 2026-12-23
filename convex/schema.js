import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  users: defineTable({
    username: v.string(),
    passwordSalt: v.string(),
    passwordHash: v.string(),
    iterations: v.number(),
    role: v.string(),
    active: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_username", ["username"]),
  sessions: defineTable({
    tokenHash: v.string(),
    userId: v.id("users"),
    expiresAt: v.number(),
    createdAt: v.number(),
  }).index("by_token", ["tokenHash"]),
  loginAttempts: defineTable({
    username: v.string(),
    failures: v.number(),
    lockedUntil: v.number(),
    updatedAt: v.number(),
  }).index("by_username", ["username"]),
  dataUploads: defineTable({
    syncId: v.string(),
    tf: v.string(),
    index: v.number(),
    storageId: v.id("_storage"),
    size: v.number(),
    createdAt: v.number(),
  }).index("by_sync_tf_index", ["syncId", "tf", "index"]),
  dataFiles: defineTable({
    key: v.string(),
    syncId: v.string(),
    storageIds: v.array(v.id("_storage")),
    totalSize: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),
});
