# Push notifications — setup and status

## What exists (code, tested against fake services)
- Device registration for web (Push API), Android and iOS (FCM token), renew/remove, 10 devices per person, removal on sign-out and account deletion.
- Fan-out for direct messages, group messages and incoming calls; one delivery row per (event, device) → never duplicated.
- Retries with back-off (messages 4 tries, calls 2), dead devices switched off (404/410, UNREGISTERED), privacy option (hide text), blocked/suspended/deleted users skipped, calls ring for 45 s; their push payload TTL is 60 s, and delivery rechecks that the call is still ringing.
- Web Push: RFC 8291 encryption + RFC 8292 VAPID, only real push-service hosts are contacted.
- FCM HTTP v1 for Android and iOS (iOS = APNs key uploaded to Firebase).
- Admin tab "الإشعارات": configuration yes/no, device counts, 24 h success rate, top error codes.

## What you must provide (never commit these)
1. **Important distinction:** the Android `google-services.json` file is a client configuration file. It is not the server credential. Keep it in the Android build only; never paste it into Convex or the web app. The server needs the separate Firebase **service-account JSON** as `FCM_SERVICE_ACCOUNT_JSON`.
2. **Web:** run `node scripts/generate-vapid-keys.mjs` on your machine; set in the Convex dashboard
   `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (mailto: or https URL).
2. **Android + iOS:** create a Firebase project; add the Android app (package id) and the iOS app (bundle id);
   upload the **APNs auth key (.p8)** in Firebase → Project settings → Cloud Messaging;
   download a **service-account JSON** (Project settings → Service accounts) and set it as `FCM_SERVICE_ACCOUNT_JSON`.
3. Turn on the flag `push_notifications` in the admin panel (Features tab) only after testing.

## Native-app status
The current shipped client is a web/PWA/TWA codebase. The Convex FCM HTTP v1 sender and `registerNative` endpoint exist, but a native Android/iOS client that obtains and registers an FCM token is **not integrated in this project yet**. Do not mark Android/iOS FCM as working until a native build is installed and tested with real devices.

## What the native apps must do (not built yet)
- Request notification permission, obtain the FCM token and call `push.registerNative({platform, token})` after sign-in; call `push.unregister` on sign-out.
- Android: create channels `messages` and `calls`; handle the `data` payload (`kind`, `conversationId`, `callId`) and open the chat/call screen.
- iOS: calls arriving by FCM are ordinary alerts. A real ringing call screen on a locked iPhone needs PushKit + CallKit (a VoIP certificate) — separate work.

## Tested vs. not tested
- Tested (automated, fake services): encryption round-trip with an independent HKDF/decrypt, VAPID JWT signature, FCM OAuth JWT (RS256) signature, headers/TTL/urgency, dedupe, retries, dead-device handling, privacy, SSRF protection, device management, admin health.
- NOT tested (needs real keys/devices): delivery through Google/Mozilla/Apple push services, browser display, Android/iOS apps, background delivery on locked phones, iOS Home-Screen web push (iOS ≥ 16.4), battery/delivery-rate behaviour.
