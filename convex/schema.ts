import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"
import { authTables } from "@convex-dev/auth/server"

const roleValidator = v.union(
  v.literal("super_admin"),
  v.literal("admin"),
  v.literal("moderator"),
  v.literal("support"),
  v.literal("finance"),
  v.literal("analyst"),
)

export default defineSchema({
  ...authTables,

  // Extends the Convex Auth users table with a phone index.
  users: defineTable({
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    // Public profile (visible to people who share a chat with this user).
    bio: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    avatarFileId: v.optional(v.string()),
    // Translation settings (see convex/translation.ts).
    // `language` = the language this person reads and writes in.
    language: v.optional(v.string()),
    translationView: v.optional(
      v.union(v.literal("translated"), v.literal("both"), v.literal("original")),
    ),
    // ── Phase 1A (additive, optional → existing rows stay valid) ──
    // Absent means "active". The reason for a change lives only in auditLog.
    accountStatus: v.optional(
      v.union(v.literal("active"), v.literal("suspended"), v.literal("banned")),
    ),
    statusUntil: v.optional(v.number()),
    statusChangedAt: v.optional(v.number()),
    // Account deletion: scheduled (7-day grace period, cancellable) and, once
    // done, the row stays as an anonymous tombstone so other people's chats,
    // reports and audit entries never point at a missing user.
    deletionScheduledFor: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    // Push: show the message text in notifications (default yes; false = "New message" only).
    pushPreview: v.optional(v.boolean()),
    // Last authenticated heartbeat; considered online for 90 seconds.
    lastActiveAt: v.optional(v.number()),
  })
    .index("email", ["email"])
    .index("phone", ["phone"]),

  conversations: defineTable({
    type: v.union(v.literal("direct"), v.literal("group")),
    title: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    avatarFileId: v.optional(v.string()),
    createdBy: v.id("users"),
    // Sorted "<idA>_<idB>" for direct chats, to guarantee one chat per pair.
    directKey: v.optional(v.string()),
    lastMessageAt: v.number(),
    lastMessagePreview: v.optional(v.string()),
    lastMessageKind: v.optional(
      v.union(v.literal("text"), v.literal("image"), v.literal("file")),
    ),
    lastMessageSenderId: v.optional(v.id("users")),
    disappearingAfterMs: v.optional(v.number()),
  }).index("by_directKey", ["directKey"]),

  members: defineTable({
    conversationId: v.id("conversations"),
    userId: v.id("users"),
    role: v.union(v.literal("admin"), v.literal("member")),
    joinedAt: v.number(),
    // Denormalized so the chat list can be ordered per user by recency.
    lastMessageAt: v.number(),
    unreadCount: v.number(),
    // Updated when this member opens the conversation and reads its messages.
    lastReadAt: v.optional(v.number()),
    // "Delete chat" for this member only: hide the chat until a newer message
    // arrives, and never show messages older than `clearedBefore` again.
    hiddenAt: v.optional(v.number()),
    clearedBefore: v.optional(v.number()),
    mutedUntil: v.optional(v.number()),
    favorite: v.optional(v.boolean()),
    chatTheme: v.optional(v.string()),
  })
    .index("by_user_and_lastMessageAt", ["userId", "lastMessageAt"])
    .index("by_conversation", ["conversationId"])
    .index("by_conversation_and_user", ["conversationId", "userId"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    senderId: v.id("users"),
    kind: v.union(v.literal("text"), v.literal("image"), v.literal("file")),
    text: v.optional(v.string()),
    editedAt: v.optional(v.number()),
    replyToMessageId: v.optional(v.id("messages")),
    // Attachments live in App Files (R2). Only the durable id is stored.
    fileId: v.optional(v.string()),
    fileName: v.optional(v.string()),
    fileType: v.optional(v.string()),
    fileSize: v.optional(v.number()),
    // Voice messages keep their original audio; transcript is an additive text layer.
    voiceTranscript: v.optional(v.string()),
    voiceSourceLang: v.optional(v.string()),
    // Language the author wrote in, detected by the translator. The original
    // `text` is NEVER overwritten; translations live in `translations`.
    sourceLang: v.optional(v.string()),
    // Set when the sender deletes the message for everyone. The content
    // (text, file) is erased at the same time; only this marker remains.
    deletedAt: v.optional(v.number()),
    // Users who removed this message from their own view ("delete for me").
    hiddenFor: v.optional(v.array(v.id("users"))),
    expiresAt: v.optional(v.number()),
  }).index("by_conversation", ["conversationId"]).index("by_expiresAt", ["expiresAt"]),

  messageReactions: defineTable({
    messageId: v.id("messages"),
    conversationId: v.id("conversations"),
    userId: v.id("users"),
    emoji: v.union(v.literal("❤️"), v.literal("😍"), v.literal("😂"), v.literal("😮"), v.literal("👍"), v.literal("👏"), v.literal("🔥"), v.literal("🥰"), v.literal("😘"), v.literal("😊"), v.literal("😁"), v.literal("🤣"), v.literal("😭"), v.literal("😢"), v.literal("😡"), v.literal("🙏"), v.literal("💯"), v.literal("🎉"), v.literal("✨"), v.literal("💔"), v.literal("🤔"), v.literal("🙄"), v.literal("😴"), v.literal("🤗"), v.literal("😎"), v.literal("🥳"), v.literal("🤩"), v.literal("😇"), v.literal("😅"), v.literal("😋"), v.literal("😜"), v.literal("🤝"), v.literal("👀"), v.literal("💪"), v.literal("👌"), v.literal("✌️"), v.literal("🫶"), v.literal("❤️‍🔥"), v.literal("💖"), v.literal("🌹"), v.literal("☀️"), v.literal("🌙"), v.literal("⭐"), v.literal("☕"), v.literal("🍕"), v.literal("⚽"), v.literal("🏆"), v.literal("🎂"), v.literal("🚀"), v.literal("❤️‍🩹")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_message", ["messageId"]).index("by_message_and_user", ["messageId", "userId"]).index("by_conversation", ["conversationId"]),

  polls: defineTable({
    conversationId: v.id("conversations"),
    creatorId: v.id("users"),
    question: v.string(),
    options: v.array(v.string()),
    createdAt: v.number(),
    closedAt: v.optional(v.number()),
  }).index("by_conversation_and_createdAt", ["conversationId", "createdAt"]),

  pollVotes: defineTable({
    pollId: v.id("polls"),
    userId: v.id("users"),
    optionIndex: v.number(),
    createdAt: v.number(),
  }).index("by_poll_and_user", ["pollId", "userId"]).index("by_poll", ["pollId"]),

  stories: defineTable({
    userId: v.id("users"),
    text: v.optional(v.string()),
    mediaFileId: v.optional(v.string()),
    mediaType: v.optional(v.string()),
    mediaName: v.optional(v.string()),
    visibility: v.union(v.literal("all"), v.literal("contacts")),
    excludedUserIds: v.array(v.id("users")),
    createdAt: v.number(),
    expiresAt: v.number(),
  }).index("by_expiry", ["expiresAt"]).index("by_user_and_createdAt", ["userId", "createdAt"]),

  storyViews: defineTable({
    storyId: v.id("stories"),
    viewerId: v.id("users"),
    viewedAt: v.number(),
  }).index("by_story_and_viewer", ["storyId", "viewerId"]).index("by_story", ["storyId"]),

  // One current emoji reaction per viewer and story; viewers can change or remove it.
  storyReactions: defineTable({
    storyId: v.id("stories"),
    viewerId: v.id("users"),
    emoji: v.union(v.literal("❤️"), v.literal("😍"), v.literal("😂"), v.literal("😮"), v.literal("👍"), v.literal("👏"), v.literal("🔥"), v.literal("🥰"), v.literal("😘"), v.literal("😊"), v.literal("😁"), v.literal("🤣"), v.literal("😭"), v.literal("😢"), v.literal("😡"), v.literal("🙏"), v.literal("💯"), v.literal("🎉"), v.literal("✨"), v.literal("💔"), v.literal("🤔"), v.literal("🙄"), v.literal("😴"), v.literal("🤗"), v.literal("😎"), v.literal("🥳"), v.literal("🤩"), v.literal("😇"), v.literal("😅"), v.literal("😋"), v.literal("😜"), v.literal("🤝"), v.literal("👀"), v.literal("💪"), v.literal("👌"), v.literal("✌️"), v.literal("🫶"), v.literal("❤️‍🔥"), v.literal("💖"), v.literal("🌹"), v.literal("☀️"), v.literal("🌙"), v.literal("⭐"), v.literal("☕"), v.literal("🍕"), v.literal("⚽"), v.literal("🏆"), v.literal("🎂"), v.literal("🚀"), v.literal("❤️‍🩹")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_story_and_viewer", ["storyId", "viewerId"]).index("by_story", ["storyId"]),

  // One row per (message, field, target language). `field` is "text" today;
  // voice messages can later add field "transcript" without a schema change.
  translations: defineTable({
    messageId: v.id("messages"),
    field: v.string(),
    lang: v.string(),
    text: v.optional(v.string()),
    audioUrl: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("done"),
      v.literal("failed"),
    ),
    requestedAt: v.number(),
    // Why a translation failed (short safe code, never a secret).
    errorCode: v.optional(v.string()),
  })
    .index("by_message_and_lang", ["messageId", "field", "lang"])
    .index("by_message_and_field", ["messageId", "field"])
    .index("by_requestedAt", ["requestedAt"]),

  // Admin-managed translation settings (one row). Secrets stay in server env.
  translationSettings: defineTable({
    provider: v.union(v.literal("auto"), v.literal("wateel"), v.literal("llm")),
    updatedBy: v.optional(v.id("users")),
    updatedAt: v.number(),
    lastTest: v.optional(
      v.object({
        at: v.number(),
        ok: v.boolean(),
        provider: v.string(),
        ms: v.number(),
        errorCode: v.optional(v.string()),
      }),
    ),
  }),

  // ── 1:1 audio/video calls (Phase 3). WebRTC media goes peer-to-peer;
  // these tables only carry the ringing state and the signaling messages. ──
  calls: defineTable({
    // Absent for an ad-hoc conference call (invitees picked from contacts, no chat).
    conversationId: v.optional(v.id("conversations")),
    // Shared by every leg of an ad-hoc conference call; names the LiveKit room.
    conferenceId: v.optional(v.string()),
    callerId: v.id("users"),
    calleeId: v.id("users"),
    mode: v.union(v.literal("audio"), v.literal("video")),
    status: v.union(
      v.literal("ringing"),
      v.literal("active"),
      v.literal("ended"),
      v.literal("declined"),
      v.literal("missed"),
    ),
    startedAt: v.number(),
    answeredAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_conference", ["conferenceId"])
    .index("by_callee_and_status", ["calleeId", "status"])
    .index("by_caller_and_status", ["callerId", "status"]),

  callSignals: defineTable({
    callId: v.id("calls"),
    fromUserId: v.id("users"),
    toUserId: v.id("users"),
    type: v.union(
      v.literal("offer"),
      v.literal("answer"),
      v.literal("ice-candidate"),
    ),
    payload: v.string(),
  })
    .index("by_call_and_to", ["callId", "toUserId"])
    .index("by_call", ["callId"]),

  // Short-lived translated captions are delivered only to each call participant.
  callCaptions: defineTable({
    callId: v.id("calls"),
    speakerId: v.id("users"),
    recipientId: v.id("users"),
    speakerName: v.string(),
    originalText: v.string(),
    translatedText: v.string(),
    sourceLanguage: v.string(),
    targetLanguage: v.string(),
    createdAt: v.number(),
  }).index("by_call_and_recipient", ["callId", "recipientId"]),

  // ════════════════════════════════════════════════════════════════════
  // Phase 1A — security foundation. Everything below is NEW and additive.
  // ════════════════════════════════════════════════════════════════════

  // Feature flags. A missing row means DISABLED.
  featureFlags: defineTable({
    key: v.string(),
    enabled: v.boolean(),
    updatedBy: v.optional(v.id("users")),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // Staff roles. `ownerTier` is written ONLY by convex/owners.ts; no admin
  // endpoint can set, change or clear it.
  staffRoles: defineTable({
    userId: v.id("users"),
    role: roleValidator,
    ownerTier: v.optional(v.union(v.literal("primary"), v.literal("backup"))),
    active: v.boolean(),
    grantedBy: v.optional(v.id("users")),
    grantedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_ownerTier", ["ownerTier"]),

  // Emails whose mailbox ownership was proven by a one-time code.
  // Separate from the login system and from the internal fake emails.
  verifiedEmails: defineTable({
    userId: v.id("users"),
    email: v.string(),
    verifiedAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_user", ["userId"]),

  // One-time email codes (stored hashed, expire, limited attempts).
  emailVerifications: defineTable({
    userId: v.id("users"),
    email: v.string(),
    codeHash: v.string(),
    expiresAt: v.number(),
    attempts: v.number(),
    usedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_user_and_createdAt", ["userId", "createdAt"]),

  // Backup-owner requests; become active only after the primary owner approves.
  ownerClaims: defineTable({
    userId: v.id("users"),
    email: v.string(), // historical compatibility; new requests are phone-based
    phone: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected"),
    ),
    createdAt: v.number(),
    decidedBy: v.optional(v.id("users")),
    decidedAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_user", ["userId"]),

  // Append-only, hash-chained audit log. The application exposes NO update
  // or delete function for this table.
  auditLog: defineTable({
    actorId: v.optional(v.id("users")),
    action: v.string(),
    targetType: v.optional(v.string()),
    targetId: v.optional(v.string()),
    reason: v.optional(v.string()),
    result: v.union(
      v.literal("success"),
      v.literal("denied"),
      v.literal("error"),
    ),
    metadata: v.optional(v.string()),
    createdAt: v.number(),
    prevHash: v.string(),
    hash: v.string(),
  })
    .index("by_createdAt", ["createdAt"])
    .index("by_actor", ["actorId", "createdAt"])
    .index("by_action", ["action", "createdAt"]),

  // ── Phase 1B: admin authentication ──

  // TOTP credential per staff member. The secret is stored ENCRYPTED
  // (AES-GCM, key from server env); recovery codes are stored HASHED.
  adminCredentials: defineTable({
    userId: v.id("users"),
    secretEnc: v.string(),
    iv: v.string(),
    enabledAt: v.optional(v.number()),
    lastUsedStep: v.number(),
    failedAttempts: v.number(),
    lockCount: v.number(),
    lockedUntil: v.optional(v.number()),
    recovery: v.array(v.object({ hash: v.string(), usedAt: v.optional(v.number()) })),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  // Admin sessions: a random token (only its hash is stored), bound to the
  // underlying regular login session, with idle + absolute expiry.
  adminSessions: defineTable({
    userId: v.id("users"),
    authSessionId: v.string(),
    tokenHash: v.string(),
    createdAt: v.number(),
    lastActivityAt: v.number(),
    reauthAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_user", ["userId"]),

  // Owner 2FA recovery: delayed, cancellable by another owner.
  totpResetRequests: defineTable({
    userId: v.id("users"),
    status: v.union(
      v.literal("pending"),
      v.literal("done"),
      v.literal("cancelled"),
    ),
    createdAt: v.number(),
    notBefore: v.number(),
    decidedBy: v.optional(v.id("users")),
    decidedAt: v.optional(v.number()),
  })
    .index("by_user_and_status", ["userId", "status"])
    .index("by_status", ["status"]),

  // Saved contacts (private to the owner). Only registered users can be saved.
  contacts: defineTable({
    ownerId: v.id("users"),
    contactUserId: v.id("users"),
    alias: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_and_contact", ["ownerId", "contactUserId"])
    .index("by_contactUserId", ["contactUserId"]),

  // Phone-only contacts are private local address-book entries for people
  // who have not registered yet. They can be linked later by phone number.
  savedPhoneContacts: defineTable({
    ownerId: v.id("users"),
    phone: v.string(),
    alias: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_and_phone", ["ownerId", "phone"]),

  // Phone verification (SMS OTP). Codes are stored hashed and expire.
  otpRequests: defineTable({
    userId: v.id("users"),
    phone: v.string(),
    country: v.string(),
    codeHash: v.optional(v.string()),
    status: v.union(
      v.literal("queued"),
      v.literal("sent"),
      v.literal("failed"),
      v.literal("verified"),
    ),
    provider: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    attempts: v.number(),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_user_and_createdAt", ["userId", "createdAt"])
    .index("by_phone_and_createdAt", ["phone", "createdAt"])
    .index("by_country_and_createdAt", ["country", "createdAt"]),

  // Admin-managed SMS routing (one row). Provider secrets stay in server env.
  otpSettings: defineTable({
    providers: v.array(v.string()),
    dailyCapPerCountry: v.number(),
    blockedCountries: v.array(v.string()),
    updatedBy: v.optional(v.id("users")),
    updatedAt: v.number(),
  }),

  // Push notifications. One row per registered device/browser.
  pushDevices: defineTable({
    userId: v.id("users"),
    platform: v.union(v.literal("web"), v.literal("android"), v.literal("ios")),
    // Stable hash of the endpoint/token: lets one device re-register without duplicates.
    key: v.string(),
    // web: the Push API subscription. native: the FCM registration token (iOS goes through FCM too).
    endpoint: v.optional(v.string()),
    p256dh: v.optional(v.string()),
    auth: v.optional(v.string()),
    token: v.optional(v.string()),
    locale: v.optional(v.string()),
    active: v.boolean(),
    failures: v.number(),
    createdAt: v.number(),
    lastSeenAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_key", ["key"]),

  // One row per (event, device): the dedupe key and the retry state.
  pushDeliveries: defineTable({
    eventKey: v.string(),
    userId: v.id("users"),
    deviceId: v.id("pushDevices"),
    provider: v.union(v.literal("webpush"), v.literal("fcm")),
    kind: v.union(v.literal("message"), v.literal("call"), v.literal("test")),
    status: v.union(v.literal("queued"), v.literal("sent"), v.literal("failed"), v.literal("gone")),
    attempts: v.number(),
    errorCode: v.optional(v.string()),
    payload: v.string(),
    createdAt: v.number(),
    sentAt: v.optional(v.number()),
  })
    .index("by_eventKey_and_device", ["eventKey", "deviceId"])
    .index("by_createdAt", ["createdAt"])
    .index("by_user_and_createdAt", ["userId", "createdAt"]),

  // User blocks.
  blocks: defineTable({
    blockerId: v.id("users"),
    blockedId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_blocker_and_blocked", ["blockerId", "blockedId"])
    .index("by_blocked", ["blockedId"]),

  // User reports. `snapshot` is the ONLY message content a moderator sees.
  reports: defineTable({
    reporterId: v.id("users"),
    reportedId: v.id("users"),
    conversationId: v.optional(v.id("conversations")),
    messageId: v.optional(v.id("messages")),
    category: v.union(
      v.literal("spam"),
      v.literal("harassment"),
      v.literal("scam"),
      v.literal("inappropriate"),
      v.literal("impersonation"),
      v.literal("other"),
    ),
    details: v.optional(v.string()),
    snapshot: v.optional(
      v.object({
        kind: v.string(),
        text: v.optional(v.string()),
        senderId: v.id("users"),
        sentAt: v.number(),
      }),
    ),
    status: v.union(
      v.literal("open"),
      v.literal("reviewing"),
      v.literal("resolved"),
      v.literal("dismissed"),
    ),
    reviewedBy: v.optional(v.id("users")),
    resolvedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_reporter_and_createdAt", ["reporterId", "createdAt"])
    .index("by_reported", ["reportedId"]),

  // Global service availability. The primary owner controls this from the in-app admin panel.
  appControl: defineTable({
    key: v.string(),
    paused: v.boolean(),
    message: v.optional(v.string()),
    changedBy: v.optional(v.id("users")),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),
})
