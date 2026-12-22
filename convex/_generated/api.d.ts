/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ResendOTP from "../ResendOTP.js";
import type * as accountDeletion from "../accountDeletion.js";
import type * as accounts from "../accounts.js";
import type * as admin from "../admin.js";
import type * as adminAuth from "../adminAuth.js";
import type * as adminSession from "../adminSession.js";
import type * as appControl from "../appControl.js";
import type * as appFiles from "../appFiles.js";
import type * as audit from "../audit.js";
import type * as auth from "../auth.js";
import type * as callTranslation from "../callTranslation.js";
import type * as calls from "../calls.js";
import type * as chatThemes from "../chatThemes.js";
import type * as contacts from "../contacts.js";
import type * as conversations from "../conversations.js";
import type * as crons from "../crons.js";
import type * as cryptoUtil from "../cryptoUtil.js";
import type * as enforce from "../enforce.js";
import type * as flags from "../flags.js";
import type * as guard from "../guard.js";
import type * as http from "../http.js";
import type * as languages from "../languages.js";
import type * as livekit from "../livekit.js";
import type * as macaly from "../macaly.js";
import type * as messages from "../messages.js";
import type * as otp from "../otp.js";
import type * as otpAdmin from "../otpAdmin.js";
import type * as owners from "../owners.js";
import type * as phone from "../phone.js";
import type * as polls from "../polls.js";
import type * as profile from "../profile.js";
import type * as push from "../push.js";
import type * as pushAdmin from "../pushAdmin.js";
import type * as pushFcm from "../pushFcm.js";
import type * as pushWeb from "../pushWeb.js";
import type * as rbac from "../rbac.js";
import type * as safety from "../safety.js";
import type * as smsProviders from "../smsProviders.js";
import type * as staff from "../staff.js";
import type * as stories from "../stories.js";
import type * as totp from "../totp.js";
import type * as translation from "../translation.js";
import type * as translationAdmin from "../translationAdmin.js";
import type * as translationDiag from "../translationDiag.js";
import type * as translationEngine from "../translationEngine.js";
import type * as users from "../users.js";
import type * as voiceTranslation from "../voiceTranslation.js";
import type * as wateelTranslate from "../wateelTranslate.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  ResendOTP: typeof ResendOTP;
  accountDeletion: typeof accountDeletion;
  accounts: typeof accounts;
  admin: typeof admin;
  adminAuth: typeof adminAuth;
  adminSession: typeof adminSession;
  appControl: typeof appControl;
  appFiles: typeof appFiles;
  audit: typeof audit;
  auth: typeof auth;
  callTranslation: typeof callTranslation;
  calls: typeof calls;
  chatThemes: typeof chatThemes;
  contacts: typeof contacts;
  conversations: typeof conversations;
  crons: typeof crons;
  cryptoUtil: typeof cryptoUtil;
  enforce: typeof enforce;
  flags: typeof flags;
  guard: typeof guard;
  http: typeof http;
  languages: typeof languages;
  livekit: typeof livekit;
  macaly: typeof macaly;
  messages: typeof messages;
  otp: typeof otp;
  otpAdmin: typeof otpAdmin;
  owners: typeof owners;
  phone: typeof phone;
  polls: typeof polls;
  profile: typeof profile;
  push: typeof push;
  pushAdmin: typeof pushAdmin;
  pushFcm: typeof pushFcm;
  pushWeb: typeof pushWeb;
  rbac: typeof rbac;
  safety: typeof safety;
  smsProviders: typeof smsProviders;
  staff: typeof staff;
  stories: typeof stories;
  totp: typeof totp;
  translation: typeof translation;
  translationAdmin: typeof translationAdmin;
  translationDiag: typeof translationDiag;
  translationEngine: typeof translationEngine;
  users: typeof users;
  voiceTranslation: typeof voiceTranslation;
  wateelTranslate: typeof wateelTranslate;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
