// ISO 3166-1 alpha-2 code : international dialing code (no "+").
// Country names come from the browser (Intl.DisplayNames) so they are
// localized for free in Arabic, English and every other language.
const RAW =
  'AF:93 AL:355 DZ:213 AS:1684 AD:376 AO:244 AI:1264 AG:1268 AR:54 AM:374 AW:297 AU:61 AT:43 AZ:994 ' +
  'BS:1242 BH:973 BD:880 BB:1246 BY:375 BE:32 BZ:501 BJ:229 BM:1441 BT:975 BO:591 BA:387 BW:267 BR:55 ' +
  'IO:246 VG:1284 BN:673 BG:359 BF:226 BI:257 KH:855 CM:237 CA:1 CV:238 KY:1345 CF:236 TD:235 CL:56 ' +
  'CN:86 CO:57 KM:269 CG:242 CD:243 CK:682 CR:506 CI:225 HR:385 CU:53 CW:599 CY:357 CZ:420 DK:45 DJ:253 ' +
  'DM:1767 DO:1 EC:593 EG:20 SV:503 GQ:240 ER:291 EE:372 SZ:268 ET:251 FK:500 FO:298 FJ:679 FI:358 FR:33 ' +
  'GF:594 PF:689 GA:241 GM:220 GE:995 DE:49 GH:233 GI:350 GR:30 GL:299 GD:1473 GP:590 GU:1671 GT:502 ' +
  'GN:224 GW:245 GY:592 HT:509 HN:504 HK:852 HU:36 IS:354 IN:91 ID:62 IR:98 IQ:964 IE:353 IL:972 IT:39 ' +
  'JM:1876 JP:81 JO:962 KZ:7 KE:254 KI:686 XK:383 KW:965 KG:996 LA:856 LV:371 LB:961 LS:266 LR:231 ' +
  'LY:218 LI:423 LT:370 LU:352 MO:853 MG:261 MW:265 MY:60 MV:960 ML:223 MT:356 MH:692 MQ:596 MR:222 ' +
  'MU:230 YT:262 MX:52 FM:691 MD:373 MC:377 MN:976 ME:382 MS:1664 MA:212 MZ:258 MM:95 NA:264 NR:674 ' +
  'NP:977 NL:31 NC:687 NZ:64 NI:505 NE:227 NG:234 NU:683 KP:850 MK:389 MP:1670 NO:47 OM:968 PK:92 ' +
  'PW:680 PS:970 PA:507 PG:675 PY:595 PE:51 PH:63 PL:48 PT:351 PR:1 QA:974 RE:262 RO:40 RU:7 RW:250 ' +
  'WS:685 SM:378 ST:239 SA:966 SN:221 RS:381 SC:248 SL:232 SG:65 SX:1721 SK:421 SI:386 SB:677 SO:252 ' +
  'ZA:27 KR:82 SS:211 ES:34 LK:94 SD:249 SR:597 SE:46 CH:41 SY:963 TW:886 TJ:992 TZ:255 TH:66 TL:670 ' +
  'TG:228 TK:690 TO:676 TT:1868 TN:216 TR:90 TM:993 TC:1649 TV:688 UG:256 UA:380 AE:971 GB:44 US:1 ' +
  'UY:598 UZ:998 VU:678 VA:39 VE:58 VN:84 WF:681 YE:967 ZM:260 ZW:263 AX:358 GG:44 JE:44 IM:44'

export type Country = { iso: string; dial: string }

export const COUNTRIES: Country[] = RAW.split(' ').map((entry) => {
  const [iso, dial] = entry.split(':')
  return { iso, dial }
})

const BY_ISO = new Map(COUNTRIES.map((c) => [c.iso, c]))

export function getCountry(iso: string): Country | undefined {
  return BY_ISO.get(iso)
}

export function flagEmoji(iso: string): string {
  return Array.from(iso.toUpperCase())
    .map((ch) => String.fromCodePoint(0x1f1e6 + ch.charCodeAt(0) - 65))
    .join('')
}

export function countryName(iso: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(iso) ?? iso
  } catch {
    return iso
  }
}

/** Guess the person's country from the browser language (e.g. "ar-SA" → SA). */
export function detectCountryIso(): string | null {
  if (typeof navigator === 'undefined') return null
  const langs = [...(navigator.languages ?? []), navigator.language]
  for (const l of langs) {
    const region = l?.split('-')[1]?.toUpperCase()
    if (region && BY_ISO.has(region)) return region
  }
  return null
}

// Countries where the leading 0 is part of the national number.
const KEEP_LEADING_ZERO = new Set(['IT', 'VA', 'SM'])

/** Find the country whose dial code is the longest prefix of these digits. */
export function countryFromInternationalDigits(digits: string): Country | null {
  let best: Country | null = null
  for (const c of COUNTRIES) {
    if (digits.startsWith(c.dial) && (!best || c.dial.length > best.dial.length)) {
      best = c
    }
  }
  // "+1" and "+44"/"+7" are shared: prefer the main country of that code.
  if (best?.dial === '1') return BY_ISO.get('US') ?? best
  if (best?.dial === '44') return BY_ISO.get('GB') ?? best
  if (best?.dial === '7') return BY_ISO.get('RU') ?? best
  return best
}

/**
 * Combine the selected country with what the person typed.
 * - If they typed a full international number ("+33…" or "0033…") it is used
 *   as is, so the country code is never duplicated.
 * - Otherwise a single leading trunk "0" is dropped and the dial code added.
 * Returns the E.164-like "+<digits>" and, for international input, the
 * country it belongs to so the picker can follow.
 */
export function composePhone(
  iso: string | null,
  typed: string,
): { phone: string; detectedIso: string | null } | null {
  const raw = typed.trim()
  if (!raw) return null
  const digitsOnly = raw.replace(/\D/g, '')
  if (!digitsOnly) return null

  if (raw.startsWith('+') || raw.startsWith('00')) {
    const intl = raw.startsWith('+') ? digitsOnly : digitsOnly.slice(2)
    const country = countryFromInternationalDigits(intl)
    return { phone: '+' + intl, detectedIso: country?.iso ?? null }
  }

  const country = iso ? BY_ISO.get(iso) : undefined
  if (!country) return null
  let national = digitsOnly
  if (national.startsWith('0') && !KEEP_LEADING_ZERO.has(country.iso)) {
    national = national.replace(/^0+/, '')
  }
  if (!national) return null
  return { phone: '+' + country.dial + national, detectedIso: null }
}
