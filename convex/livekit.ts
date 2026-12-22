"use node"

import { AccessToken } from "livekit-server-sdk"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { action } from "./_generated/server"

export const getToken = action({
  args: { callId: v.id("calls") },
  returns: v.object({ url: v.string(), token: v.string(), roomName: v.string() }),
  handler: async (ctx, args) => {
    const access = await ctx.runQuery(internal.calls.liveKitAccess, {
      callId: args.callId,
    })
    if (!access) throw new Error("You are not a participant in this active call")

    const url = process.env.LIVEKIT_URL
    const apiKey = process.env.LIVEKIT_API_KEY
    const apiSecret = process.env.LIVEKIT_API_SECRET
    if (!url || !apiKey || !apiSecret) {
      throw new Error("LiveKit is not configured on the server")
    }

    const token = new AccessToken(apiKey, apiSecret, {
      identity: access.participantIdentity,
      ttl: "10m",
    })
    token.addGrant({
      roomJoin: true,
      room: access.roomName,
      canPublish: true,
      canSubscribe: true,
    })

    return {
      url,
      token: await token.toJwt(),
      roomName: access.roomName,
    }
  },
})
