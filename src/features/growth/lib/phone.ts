/** "08031234567" -> "+2348031234567"; anything already starting with + is kept. */
export function toInternational(raw: string): string | null {
  const v = raw.trim()
  const digits = v.replace(/\D/g, '')
  if (v.startsWith('+')) return digits.length >= 8 ? `+${digits}` : null
  if (digits.startsWith('0') && digits.length === 11) return `+234${digits.slice(1)}`
  if (digits.startsWith('234') && digits.length >= 12) return `+${digits}`
  return null
}
