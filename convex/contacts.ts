// Saved contacts. Private to the owner; only registered, active users can be
// saved, and they are always shown by NAME (the number is secondary).
import { v } from "convex/values"
import type { Id } from "./_generated/dataModel"
import { mutation, query } from "./_generated/server"
import { getActiveUserId } from "./enforce"
import { normalizePhone } from "./phone"
import { isAccountActive } from "./rbac"

const MAX_CONTACTS = 1000
const MAX_ALIAS = 60

export type ContactItem = {
  userId: Id<"users">
  name: string
  phone: string
  avatarUrl: string
  alias: string
  saved: boolean
  conversationId?: Id<"conversations">
}

/** Private phone-only entries for people who have not joined yet. */
export const listUnregistered = query({
  args: {},
  handler: async (ctx) => {
    const me = await getActiveUserId(ctx)
    if (!me) return []
    return await ctx.db.query("savedPhoneContacts")
      .withIndex("by_owner", (q) => q.eq("ownerId", me))
      .take(MAX_CONTACTS)
  },
})

export const removeUnregistered = mutation({
  args: { contactId: v.id("savedPhoneContacts") },
  handler: async (ctx, args) => {
    const me = await getActiveUserId(ctx)
    if (!me) return { status: "unauthenticated" as const }
    const row = await ctx.db.get(args.contactId)
    if (row?.ownerId === me) await ctx.db.delete(row._id)
    return { status: "ok" as const }
  },
})

/** Saved contacts plus people you already chat with one-to-one (saved=false). */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const me = await getActiveUserId(ctx)
    if (!me) return null
    const out = new Map<Id<"users">, ContactItem>()

    const saved = await ctx.db
      .query("contacts")
      .withIndex("by_owner", (q) => q.eq("ownerId", me))
      .take(MAX_CONTACTS)
    for (const c of saved) {
      const u = await ctx.db.get(c.contactUserId)
      if (!u || !isAccountActive(u)) continue
      out.set(u._id, {
        userId: u._id, name: u.name ?? "", phone: u.phone ?? "",
        avatarUrl: u.avatarUrl ?? "", alias: c.alias ?? "", saved: true,
      })
    }

    const memberships = await ctx.db
      .query("members")
      .withIndex("by_user_and_lastMessageAt", (q) => q.eq("userId", me))
      .order("desc")
      .take(100)
    for (const m of memberships) {
      const convo = await ctx.db.get(m.conversationId)
      if (!convo || convo.type !== "direct") continue
      const others = await ctx.db
        .query("members")
        .withIndex("by_conversation", (q) => q.eq("conversationId", convo._id))
        .take(2)
      const other = others.find((o) => o.userId !== me)
      if (!other) continue
      const existing = out.get(other.userId)
      if (existing) {
        existing.conversationId = convo._id
        continue
      }
      const u = await ctx.db.get(other.userId)
      if (!u || !isAccountActive(u)) continue
      out.set(u._id, {
        userId: u._id, name: u.name ?? "", phone: u.phone ?? "",
        avatarUrl: u.avatarUrl ?? "", alias: "", saved: false,
        conversationId: convo._id,
      })
    }

    const label = (c: ContactItem) => c.alias || c.name || c.phone
    return Array.from(out.values()).sort((a, b) => label(a).localeCompare(label(b), "ar"))
  },
})

export const add = mutation({
  args: { phone: v.string(), alias: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const me = await getActiveUserId(ctx)
    if (!me) return { status: "unauthenticated" as const }
    const phone = normalizePhone(args.phone)
    if (!phone) return { status: "invalid" as const }
    const u = await ctx.db
      .query("users")
      .withIndex("phone", (q) => q.eq("phone", phone))
      .unique()
    const alias = args.alias?.trim().slice(0, MAX_ALIAS) || undefined
    if (!u) {
      const existingPhone = await ctx.db.query("savedPhoneContacts")
        .withIndex("by_owner_and_phone", (q) => q.eq("ownerId", me).eq("phone", phone))
        .unique()
      if (existingPhone) {
        await ctx.db.patch(existingPhone._id, { alias })
        return { status: "pending" as const, phone }
      }
      const count = (await ctx.db.query("savedPhoneContacts")
        .withIndex("by_owner", (q) => q.eq("ownerId", me)).take(MAX_CONTACTS + 1)).length
      if (count >= MAX_CONTACTS) return { status: "too_many" as const }
      await ctx.db.insert("savedPhoneContacts", { ownerId: me, phone, alias, createdAt: Date.now() })
      return { status: "pending" as const, phone }
    }
    if (!isAccountActive(u)) return { status: "not_found" as const }
    if (u._id === me) return { status: "self" as const }
    const existing = await ctx.db
      .query("contacts")
      .withIndex("by_owner_and_contact", (q) => q.eq("ownerId", me).eq("contactUserId", u._id))
      .unique()
    if (existing) {
      await ctx.db.patch(existing._id, { alias })
      return { status: "ok" as const, userId: u._id, name: u.name ?? "" }
    }
    const count = (
      await ctx.db.query("contacts").withIndex("by_owner", (q) => q.eq("ownerId", me)).take(MAX_CONTACTS + 1)
    ).length
    if (count >= MAX_CONTACTS) return { status: "too_many" as const }
    await ctx.db.insert("contacts", { ownerId: me, contactUserId: u._id, alias, createdAt: Date.now() })
    return { status: "ok" as const, userId: u._id, name: u.name ?? "" }
  },
})

export const setAlias = mutation({
  args: { contactUserId: v.id("users"), alias: v.string() },
  handler: async (ctx, args) => {
    const me = await getActiveUserId(ctx)
    if (!me) return { status: "unauthenticated" as const }
    const c = await ctx.db
      .query("contacts")
      .withIndex("by_owner_and_contact", (q) => q.eq("ownerId", me).eq("contactUserId", args.contactUserId))
      .unique()
    if (!c) return { status: "not_found" as const }
    await ctx.db.patch(c._id, { alias: args.alias.trim().slice(0, MAX_ALIAS) || undefined })
    return { status: "ok" as const }
  },
})

/** Removes the saved contact only; chats and messages are untouched. */
export const remove = mutation({
  args: { contactUserId: v.id("users") },
  handler: async (ctx, args) => {
    const me = await getActiveUserId(ctx)
    if (!me) return { status: "unauthenticated" as const }
    const c = await ctx.db
      .query("contacts")
      .withIndex("by_owner_and_contact", (q) => q.eq("ownerId", me).eq("contactUserId", args.contactUserId))
      .unique()
    if (c) await ctx.db.delete(c._id)
    return { status: "ok" as const }
  },
})
