// Signed one-click unsubscribe links (growth-send-due creates them,
// growth-unsubscribe checks them). The signature is an HMAC of the email
// address keyed with a server-only secret, so links cannot be forged or used
// to unsubscribe someone else.

const enc = new TextEncoder()

async function key(): Promise<CryptoKey> {
  const secret = Deno.env.get('UNSUBSCRIBE_SECRET') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  if (!secret) throw new Error('No signing secret')
  return crypto.subtle.importKey('raw', enc.encode(`growth-unsubscribe:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const encodeEmail = (email: string) => b64url(enc.encode(email.trim().toLowerCase()))
export function decodeEmail(e: string): string {
  const pad = e.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((e.length + 3) % 4)
  return new TextDecoder().decode(Uint8Array.from(atob(pad), (c) => c.charCodeAt(0)))
}

export async function signEmail(email: string): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', await key(), enc.encode(email.trim().toLowerCase()))
  return b64url(new Uint8Array(sig)).slice(0, 32)
}

export async function verifyEmail(email: string, token: string): Promise<boolean> {
  const expected = await signEmail(email)
  if (expected.length !== token.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ token.charCodeAt(i)
  return diff === 0
}

export async function unsubscribeLinks(email: string): Promise<{ page: string; oneClick: string }> {
  const e = encodeEmail(email)
  const t = await signEmail(email)
  const site = (Deno.env.get('SITE_URL') ?? 'https://thecounsels.org').replace(/\/$/, '')
  const fn = `${Deno.env.get('SUPABASE_URL')}/functions/v1/growth-unsubscribe`
  return { page: `${site}/unsubscribe?e=${e}&t=${t}`, oneClick: `${fn}?e=${e}&t=${t}` }
}
