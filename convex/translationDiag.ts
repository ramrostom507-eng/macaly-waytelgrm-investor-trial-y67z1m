// Translation self-test. Internal only (no client can call these); it is
// started from the admin panel through translationAdmin.requestTest, which
// checks the admin session, re-verification and rate limit first.
// It uses the SAME engine as real messages and records only a safe summary.
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalAction, internalMutation, internalQuery } from "./_generated/server"
import { runTranslation } from "./translationEngine"

export const getPref = internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query("translationSettings").first())?.provider ?? "auto",
})

export const saveTest = internalMutation({
  args: {
    ok: v.boolean(),
    provider: v.string(),
    ms: v.number(),
    errorCode: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("translationSettings").first()
    const lastTest = { at: Date.now(), ok: args.ok, provider: args.provider, ms: args.ms, errorCode: args.errorCode }
    if (row) await ctx.db.patch(row._id, { lastTest })
    else await ctx.db.insert("translationSettings", { provider: "auto", updatedAt: Date.now(), lastTest })
  },
})

export const runTest = internalAction({
  args: {},
  handler: async (ctx) => {
    const pref = await ctx.runQuery(internal.translationDiag.getPref, {})
    const started = Date.now()
    const r = await runTranslation({
      pref,
      text: "Hello, how are you today?",
      context: [],
      langs: ["ar"],
      requestId: `selftest-${started}`,
    })
    const first = r.results[0]
    await ctx.runMutation(internal.translationDiag.saveTest, {
      ok: !!first?.text,
      provider: r.provider,
      ms: Date.now() - started,
      errorCode: first?.text ? undefined : (first?.errorCode ?? "UNKNOWN"),
    })
  },
})
