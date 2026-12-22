// Run on YOUR machine:  node scripts/generate-vapid-keys.mjs
// Prints a VAPID key pair for Web Push. Put the three values into the Convex
// dashboard (Settings → Environment Variables). NEVER commit them to Git.
import { generateKeyPairSync } from 'node:crypto'

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const priv = privateKey.export({ format: 'jwk' })
const pub = publicKey.export({ format: 'jwk' })
const b64u = (s) => s // JWK values are already base64url
const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')])

console.log('VAPID_PUBLIC_KEY=' + raw.toString('base64url'))
console.log('VAPID_PRIVATE_KEY=' + b64u(priv.d))
console.log('VAPID_SUBJECT=mailto:support@your-domain.com   # change to your real contact')
