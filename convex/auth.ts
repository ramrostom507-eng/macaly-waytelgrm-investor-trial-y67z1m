import { convexAuth } from "@convex-dev/auth/server"
import { Password } from "@convex-dev/auth/providers/Password"
import { ConvexError } from "convex/values"
import { normalizePhone } from "./phone"

/**
 * Phone + name + password sign-in.
 *
 * The phone number is the account identifier. Convex Auth's Password provider
 * keys accounts by an "email"-shaped id, so we derive a stable internal
 * identifier from the normalized phone number. It is never shown or emailed.
 *
 * NOTE: the phone number is NOT verified by SMS yet (SMS needs a paid
 * provider). Ownership is protected by the password only.
 */
export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password({
      profile(params) {
        const phone = normalizePhone(String(params.phone ?? ""))
        if (!phone) throw new ConvexError("INVALID_PHONE")
        const name = String(params.name ?? "").trim().slice(0, 60)
        const base = {
          email: `${phone.replace("+", "")}@phone.telekhatboot.invalid`,
          phone,
        }
        return name ? { ...base, name } : base
      },
      validatePasswordRequirements(password: string) {
        if (!password || password.length < 8) {
          throw new ConvexError("WEAK_PASSWORD")
        }
      },
    }),
  ],
})
