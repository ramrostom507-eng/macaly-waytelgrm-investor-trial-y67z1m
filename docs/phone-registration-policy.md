# Phone registration and duplicate-number verification policy

Status: approved design; implementation is not yet enabled in production.

## Goal
Avoid recurring SMS costs while keeping one account per normalized phone number. Do not claim that a number is owned merely because it was entered.

## Registration rules
1. Normalize every phone number to E.164 before any lookup or write.
2. On first registration, create the account without sending SMS and mark the phone as **unverified**.
3. Enforce one account per normalized phone number in a server-side Convex mutation. The check and account/claim write must be in the same mutation so concurrent sign-ups cannot create duplicates.
4. Never expose a public phone-lookup endpoint that tells callers whether a number has an account.
5. If sign-up collides with an existing number, do not create a second account. Start a phone-ownership challenge to that number; SMS is sent only for this collision path.
6. A successful challenge proves current control of the number, not the identity of the person or ownership of the old account. It must not silently overwrite, delete, or transfer the existing account. Direct the person to the existing-account sign-in/recovery flow.
7. Keep existing accounts and their data intact. Do not mass-mark existing phone numbers as verified during migration.

## SMS challenge safeguards
- No SMS provider call on first registration.
- Send only after a duplicate-number collision has been established server-side.
- Store only a salted/hash-derived code, never plaintext.
- 6 digits, 10-minute expiry, maximum 5 attempts, 60-second resend cooldown.
- Rate-limit per phone and per account/device where available; apply a global and per-country daily cap.
- Return generic client responses to avoid account enumeration.
- If no provider is configured, fail closed: do not create a duplicate and do not pretend verification succeeded.
- Test mode must never send a real SMS and must never be enabled in production by default.
- Keep provider credentials in server-side environment secrets only.

## Rollout
1. Add normalized-phone indexing and duplicate-claim backend logic.
2. Test first registration (zero SMS), duplicate registration (one controlled SMS challenge), wrong/expired/replayed codes, simultaneous sign-ups, rate limits, and provider-unavailable behavior.
3. Migrate without changing the verification status of existing accounts.
4. Keep enforcement disabled until tests pass and the owner explicitly approves production activation.

## Cost promise
The target is zero SMS cost for first-time registrations. SMS costs can still occur on genuine duplicate-number challenges; this design does not promise zero cost in every edge case.
