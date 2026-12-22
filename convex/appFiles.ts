import { getActiveUserId as getAuthUserId } from "./enforce"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { action, internalAction, internalQuery, type ActionCtx } from "./_generated/server"
import { callMacalyJson } from "./macaly"

const APP_FILES_PROTOCOL = "bindings_v1" as const

function databaseEnvironment() {
  return process.env.MACALY_DATABASE_ENVIRONMENT === "development"
    ? ("development" as const)
    : ("production" as const)
}

export const getCurrentAppUserId = internalQuery({
  args: {},
  handler: async (ctx): Promise<Id<"users">> => {
    const userId = await getAuthUserId(ctx)
    if (!userId) throw new Error("Authentication required")
    return userId
  },
})

async function requireAppUserId(
  ctx: Pick<ActionCtx, "runQuery">,
): Promise<Id<"users">> {
  return ctx.runQuery(internal.appFiles.getCurrentAppUserId, {})
}

/** Step 1 of an upload: the browser then PUTs the bytes straight to storage. */
export const createUpload = action({
  args: {
    filename: v.string(),
    contentType: v.string(),
    fileSize: v.number(),
  },
  handler: async (ctx, args) => {
    const appUserId = await requireAppUserId(ctx)
    const response = await callMacalyJson(
      "/api/client-app/app-files/create-upload",
      {
        ...args,
        // Chat attachments are always private: only members can read them.
        visibility: "private",
        protocolVersion: APP_FILES_PROTOCOL,
        databaseEnvironment: databaseEnvironment(),
        appSubjectId: appUserId,
      },
    )
    return response.upload as {
      fileId: string
      uploadUrl: string
      method: "PUT"
      headers: Record<string, string>
      expiresAt: string
      maxBytes: number
    }
  },
})

/** Profile photos are public (shown to other users), small JPEGs only. */
export const createAvatarUpload = action({
  args: { fileSize: v.number() },
  handler: async (ctx, args) => {
    if (!(args.fileSize > 0 && args.fileSize <= 1_500_000)) {
      throw new Error("Invalid avatar size")
    }
    const appUserId = await requireAppUserId(ctx)
    const response = await callMacalyJson(
      "/api/client-app/app-files/create-upload",
      {
        filename: "avatar.jpg",
        contentType: "image/jpeg",
        // Real size of the cropped JPEG, validated above (max 1.5 MB).
        fileSize: args.fileSize,
        visibility: "public",
        protocolVersion: APP_FILES_PROTOCOL,
        databaseEnvironment: databaseEnvironment(),
        appSubjectId: appUserId,
      },
    )
    return response.upload as {
      fileId: string
      uploadUrl: string
      method: "PUT"
      headers: Record<string, string>
      expiresAt: string
      maxBytes: number
    }
  },
})

export async function completeAppFile(
  ctx: Pick<ActionCtx, "runQuery">,
  fileId: string,
) {
  const appUserId = await requireAppUserId(ctx)
  const response = await callMacalyJson(
    "/api/client-app/app-files/complete-upload",
    {
      fileId,
      protocolVersion: APP_FILES_PROTOCOL,
      databaseEnvironment: databaseEnvironment(),
      appSubjectId: appUserId,
    },
  )
  return response.file as {
    fileId: string
    status: "ready"
    contentType: string
    fileSize: number
    visibility: "public" | "private"
    url: string | null
  }
}

export async function createAppFileDownloadUrl(
  ctx: Pick<ActionCtx, "runQuery">,
  fileId: string,
) {
  await requireAppUserId(ctx)
  const response = await callMacalyJson(
    "/api/client-app/app-files/create-download-url",
    {
      fileId,
      protocolVersion: APP_FILES_PROTOCOL,
      databaseEnvironment: databaseEnvironment(),
    },
  )
  return response.download as {
    fileId: string
    visibility: "public" | "private"
    url: string
    expiresAt: string | null
  }
}

export async function deleteAppFile(
  ctx: Pick<ActionCtx, "runQuery">,
  fileId: string,
) {
  const appUserId = await requireAppUserId(ctx)
  const response = await callMacalyJson("/api/client-app/app-files/delete", {
    fileId,
    protocolVersion: APP_FILES_PROTOCOL,
    databaseEnvironment: databaseEnvironment(),
    appSubjectId: appUserId,
  })
  return {
    success: response.success === true,
    cleanupPending: response.cleanupPending === true,
  }
}

/**
 * Trusted account-deletion cleanup. The regular login sessions have already
 * been revoked by this point, so this internal action uses the recorded owner
 * id rather than requiring an interactive session.
 */
export const purgeOwnedFile = internalAction({
  args: { fileId: v.string(), userId: v.id("users") },
  returns: v.object({ success: v.boolean(), cleanupPending: v.boolean() }),
  handler: async (_ctx, args) => {
    try {
      const response = await callMacalyJson("/api/client-app/app-files/delete", {
        fileId: args.fileId,
        protocolVersion: APP_FILES_PROTOCOL,
        databaseEnvironment: databaseEnvironment(),
        appSubjectId: args.userId,
      })
      return {
        success: response.success === true,
        cleanupPending: response.cleanupPending === true,
      }
    } catch {
      // Do not block anonymisation if the external storage service is
      // temporarily unavailable. The failed cleanup is surfaced in the result.
      return { success: false, cleanupPending: true }
    }
  },
})
