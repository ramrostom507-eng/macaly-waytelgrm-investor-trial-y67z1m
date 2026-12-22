# WAYTELGRM — store readiness

## Already in the app
- Installable web app: manifest, icons (192/512/maskable/180), theme colour, Arabic RTL, safe-area handling.
- Account deletion in Settings (7-day grace period, cancellable).
- Privacy Policy `/privacy` and Terms `/terms` (Arabic + English). **Fill the [BRACKETS] and have a lawyer review.**
- Report / block users; admin moderation; no private-chat browsing for staff.
- Phone verification by SMS engine (provider-agnostic; off until providers are configured).

## Android (Google Play) — path: Trusted Web Activity
1. Publish the web app on your production domain over HTTPS (it must serve `/manifest.json` and `/sw.js`).
2. Create a Google Play Console developer account (one-time fee) and an app with your package id.
3. Build the bundle (.aab) with **Bubblewrap** (`android/twa-manifest.template.json`) or **PWABuilder**; use Play App Signing.
4. Put `android/assetlinks.template.json` (with the real package + SHA-256 of the Play signing key) at
   `https://<domain>/.well-known/assetlinks.json` so the app opens without a browser bar.
5. Play listing: screenshots, short/long description, content rating questionnaire, **Data safety form**
   (collects: phone number, name, photos/files, messages; encrypted in transit; users can request deletion),
   privacy policy URL = `https://<domain>/privacy`, account-deletion URL/instructions (Settings → Delete account).
6. Closed testing track with ≥ 12 testers for 14 days is required for new personal developer accounts.
Needs from you: domain, package id, Play account, signing key custody. I cannot build/sign the AAB in this sandbox (no Android SDK / network).

## iOS (App Store)
- Requires an Apple Developer account and a Mac (or cloud CI such as Xcode Cloud) to build.
- Apple rejects thin website wrappers (guideline 4.2). Plan a native shell (Capacitor) with real native value:
  push notifications (APNs), share sheet, camera/photo picker, haptics. The web code is reused.
- Required: privacy nutrition labels, privacy-policy URL, in-app account deletion (done), sign-in demo account for review,
  App Store screenshots, age rating.
- Push on iOS needs APNs keys (yours) + a server sender.

## Push notifications (background)
- App open/in background tab: works now (Settings → enable notifications).
- App closed: needs Web Push (VAPID key pair + subscription storage + sender) and, on mobile stores, FCM/APNs. Not configured yet.

## Secrets / keys to set in the Convex dashboard (never in Git)
`TOTP_ENC_KEY`, `OTP_PEPPER`, `OWNER_PRIMARY_EMAIL`, `OWNER_BACKUP_EMAILS`,
`WATEEL_TRANSLATE_ENABLED`, `WATEEL_TRANSLATE_API_URL`, `WATEEL_TRANSLATE_API_KEY`,
`SMS_SENDER` + one provider: `SMS_INFOBIP_BASE_URL`/`SMS_INFOBIP_API_KEY`, or `SMS_VONAGE_API_KEY`/`SMS_VONAGE_API_SECRET`, or `SMS_HTTP_URL`/`SMS_HTTP_AUTH`.

