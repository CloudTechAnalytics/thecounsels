/**
 * Lead import: spreadsheet → mapped, cleaned rows for growth.import_leads.
 * The database re-checks everything; this layer gives the user a preview
 * with clear per-row problems before anything is written.
 */
import { ALL_STAGES, COUNTRY_CODES, SIZE_BANDS, SOURCES, STAGE_META, SOURCE_LABEL, countryName } from './constants'
import type { GrowthFirmType, GrowthInterest, GrowthSizeBand, GrowthSource, GrowthStage } from '@/shared/types/growth.types'

export type ImportFieldKey =
  | 'firm_name'
  | 'firm_type'
  | 'website'
  | 'firm_email'
  | 'country'
  | 'city'
  | 'size_band'
  | 'lawyer_count'
  | 'practice_areas'
  | 'contact_name'
  | 'job_title'
  | 'email'
  | 'phone'
  | 'linkedin_url'
  | 'is_decision_maker'
  | 'source'
  | 'source_detail'
  | 'stage'
  | 'interest_level'
  | 'tags'
  | 'pain_points'
  | 'notes'

export const IMPORT_FIELDS: { key: ImportFieldKey; label: string; required?: boolean; aliases: string[] }[] = [
  { key: 'firm_name', label: 'Firm name', required: true, aliases: ['firm', 'company', 'law firm', 'organisation', 'organization', 'firm name', 'company name'] },
  { key: 'firm_type', label: 'Firm type', aliases: ['type', 'firm type'] },
  { key: 'website', label: 'Website', aliases: ['website', 'site', 'url', 'web', 'domain'] },
  { key: 'firm_email', label: 'Firm email (general inbox)', aliases: ['firm email', 'general email', 'office email', 'public email', 'info email', 'firm inbox'] },
  { key: 'country', label: 'Country', aliases: ['country', 'nation'] },
  { key: 'city', label: 'City', aliases: ['city', 'town', 'location', 'state'] },
  { key: 'size_band', label: 'Firm size', aliases: ['size', 'firm size', 'size band', 'team size'] },
  { key: 'lawyer_count', label: 'Number of lawyers', aliases: ['lawyers', 'number of lawyers', 'lawyer count', 'headcount', 'staff'] },
  { key: 'practice_areas', label: 'Practice areas', aliases: ['practice areas', 'practice area', 'specialisms', 'specialties', 'areas'] },
  { key: 'contact_name', label: 'Contact name', aliases: ['name', 'full name', 'contact', 'contact name', 'person'] },
  { key: 'job_title', label: 'Job title', aliases: ['title', 'job title', 'role', 'position', 'designation'] },
  { key: 'email', label: 'Email', aliases: ['email', 'e-mail', 'email address', 'address', 'mail'] },
  { key: 'phone', label: 'Phone', aliases: ['phone', 'telephone', 'mobile', 'phone number', 'whatsapp', 'tel'] },
  { key: 'linkedin_url', label: 'LinkedIn URL', aliases: ['linkedin', 'linkedin url', 'linkedin profile'] },
  { key: 'is_decision_maker', label: 'Decision-maker?', aliases: ['decision maker', 'decision-maker', 'dm'] },
  { key: 'source', label: 'Source', aliases: ['source', 'channel', 'lead source'] },
  { key: 'source_detail', label: 'Source detail', aliases: ['source detail', 'campaign', 'referred by'] },
  { key: 'stage', label: 'Stage', aliases: ['stage', 'status', 'pipeline stage'] },
  { key: 'interest_level', label: 'Interest', aliases: ['interest', 'interest level'] },
  { key: 'tags', label: 'Tags', aliases: ['tags', 'labels'] },
  { key: 'pain_points', label: 'Pain points', aliases: ['pain', 'pain points', 'problems', 'needs'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comments', 'remarks', 'research notes'] },
]

export type ImportMapping = Partial<Record<ImportFieldKey, string>>

export type ImportRow = {
  firm_name: string
  firm_type?: GrowthFirmType
  website?: string
  firm_email?: string
  country?: string
  city?: string
  size_band?: GrowthSizeBand
  lawyer_count?: number
  practice_areas?: string[]
  contact_name?: string
  job_title?: string
  email?: string
  phone?: string
  linkedin_url?: string
  is_decision_maker?: boolean
  source?: GrowthSource
  source_detail?: string
  stage?: GrowthStage
  interest_level?: GrowthInterest
  tags?: string[]
  pain_points?: string[]
  notes?: string
}

export type PreparedRow = {
  index: number
  row: ImportRow
  errors: string[]
  warnings: string[]
  duplicateOf?: number
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Guess which spreadsheet column feeds each field. Exact alias matches win. */
export function autoMapHeaders(headers: string[]): ImportMapping {
  const mapping: ImportMapping = {}
  const used = new Set<string>()
  const norm = headers.map((h) => [h, squash(h)] as const)
  for (const field of IMPORT_FIELDS) {
    const hit =
      norm.find(([h, n]) => !used.has(h) && (n === squash(field.label) || field.aliases.some((a) => squash(a) === n))) ??
      norm.find(([h, n]) => !used.has(h) && field.aliases.some((a) => a.length > 3 && n.includes(squash(a))))
    if (hit) {
      mapping[field.key] = hit[0]
      used.add(hit[0])
    }
  }
  return mapping
}

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function splitList(value: string): string[] {
  return value
    .split(/[;|\n]|,(?![^(]*\))/)
    .map((v) => v.trim())
    .filter(Boolean)
}

export function domainOf(value: string | null | undefined): string | null {
  if (!value) return null
  const d = value
    .trim()
    .toLowerCase()
    .replace(/^.*@/, '')
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#:].*$/, '')
  return d || null
}

const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com', 'outlook.com', 'hotmail.com',
  'hotmail.co.uk', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'zoho.com',
  'gmx.com', 'mail.com', 'yandex.com',
])
export const isFreeMailDomain = (d: string | null) => Boolean(d && FREE_MAIL.has(d))

/** Mirrors growth.normalize_firm_name in SQL (for in-file duplicate hints). */
export function normalizeFirmName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(
      /\b(and co|and company|co|llp|ltd|limited|plc|law firm|law office|law offices|legal practitioners|solicitors|attorneys|barristers|chambers|partners|associates|advocates|legal|law|the|and)\b/g,
      ' ',
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

let countryLookup: Map<string, string> | null = null
export function toCountryCode(value: string): string | null {
  const v = value.trim()
  if (!v) return null
  if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase()
  if (!countryLookup) {
    countryLookup = new Map(COUNTRY_CODES.map((c) => [squash(countryName(c)), c]))
    countryLookup.set('uk', 'GB')
    countryLookup.set('usa', 'US')
    countryLookup.set('ivory coast', 'CI')
    countryLookup.set('cote d ivoire', 'CI')
    countryLookup.set('drc', 'CD')
    countryLookup.set('south africa', 'ZA')
    countryLookup.set('naija', 'NG')
  }
  return countryLookup.get(squash(v)) ?? null
}

function toSizeBand(value: string): GrowthSizeBand | undefined {
  const v = value.trim().toLowerCase().replace(/\s|lawyers?/g, '').replace('–', '-')
  if ((SIZE_BANDS as string[]).includes(v)) return v as GrowthSizeBand
  if (v === 'solo' || v === '1' || v === 'sole' || v === 'solepractitioner') return 'solo'
  const n = Number(v)
  if (Number.isFinite(n) && n > 0) return bandFor(n)
  return undefined
}

export function bandFor(lawyers: number): GrowthSizeBand {
  if (lawyers <= 1) return 'solo'
  if (lawyers <= 5) return '2-5'
  if (lawyers <= 15) return '6-15'
  if (lawyers <= 50) return '16-50'
  if (lawyers <= 200) return '51-200'
  return '200+'
}

function matchKey<T extends string>(value: string, keys: readonly T[], labels: Record<T, string>): T | undefined {
  const v = squash(value)
  if (!v) return undefined
  return keys.find((k) => squash(k) === v || squash(labels[k]) === v)
}

const STAGE_LABELS = Object.fromEntries(ALL_STAGES.map((s) => [s, STAGE_META[s].label])) as Record<GrowthStage, string>
const INTERESTS: GrowthInterest[] = ['none', 'aware', 'replied', 'meeting_requested', 'demo_or_trial']
const INTEREST_SHORT: Record<GrowthInterest, string> = {
  none: 'none',
  aware: 'aware',
  replied: 'replied',
  meeting_requested: 'meeting',
  demo_or_trial: 'demo',
}
const FIRM_TYPES: GrowthFirmType[] = ['law_firm', 'chambers', 'legal_department', 'other']
const FIRM_TYPE_SHORT: Record<GrowthFirmType, string> = {
  law_firm: 'law firm',
  chambers: 'chambers',
  legal_department: 'legal department',
  other: 'other',
}

function parseBool(value: string): boolean | undefined {
  const v = value.trim().toLowerCase()
  if (['y', 'yes', 'true', '1', 'x'].includes(v)) return true
  if (['n', 'no', 'false', '0'].includes(v)) return false
  return undefined
}

/** Clean one spreadsheet row into an ImportRow, collecting problems. */
export function prepareRow(raw: Record<string, unknown>, mapping: ImportMapping, index: number): PreparedRow {
  const get = (k: ImportFieldKey) => {
    const col = mapping[k]
    return col ? String(raw[col] ?? '').trim() : ''
  }
  const errors: string[] = []
  const warnings: string[] = []
  const row: ImportRow = { firm_name: get('firm_name') }

  if (!row.firm_name) errors.push('Firm name is missing')

  const email = get('email').toLowerCase()
  if (email) {
    if (EMAIL_RE.test(email)) row.email = email
    else warnings.push(`"${email}" is not a valid email — it will be left out`)
  }
  const firmEmail = get('firm_email').toLowerCase()
  if (firmEmail) {
    if (EMAIL_RE.test(firmEmail)) row.firm_email = firmEmail
    else warnings.push(`"${firmEmail}" is not a valid firm email — it will be left out`)
  }
  const website = get('website')
  if (website) row.website = website
  const countryRaw = get('country')
  if (countryRaw) {
    const code = toCountryCode(countryRaw)
    if (code) row.country = code
    else warnings.push(`Unknown country "${countryRaw}" — left blank`)
  }
  const city = get('city')
  if (city) row.city = city

  const lawyers = get('lawyer_count')
  if (lawyers) {
    const n = Number(lawyers.replace(/[^0-9]/g, ''))
    if (Number.isFinite(n) && n > 0) row.lawyer_count = n
  }
  const size = get('size_band')
  if (size) {
    const band = toSizeBand(size)
    if (band) row.size_band = band
    else warnings.push(`Unrecognised firm size "${size}"`)
  } else if (row.lawyer_count) {
    row.size_band = bandFor(row.lawyer_count)
  }

  const firmType = get('firm_type')
  if (firmType) row.firm_type = matchKey(firmType, FIRM_TYPES, FIRM_TYPE_SHORT) ?? 'law_firm'

  for (const k of ['practice_areas', 'tags', 'pain_points'] as const) {
    const v = get(k)
    if (v) row[k] = splitList(v)
  }
  for (const k of ['contact_name', 'job_title', 'linkedin_url', 'source_detail', 'notes'] as const) {
    const v = get(k)
    if (v) row[k] = v
  }
  const phone = get('phone')
  if (phone) {
    const cleaned = phone.replace(/[^0-9+]/g, '')
    if (cleaned.replace(/\D/g, '').length >= 7) row.phone = cleaned
    else warnings.push(`Phone "${phone}" looks too short — left out`)
  }
  const dm = get('is_decision_maker')
  if (dm) row.is_decision_maker = parseBool(dm)

  const source = get('source')
  if (source) {
    const s = matchKey(source, SOURCES, SOURCE_LABEL)
    if (s) row.source = s
    else {
      row.source = 'other'
      row.source_detail = row.source_detail ?? source
    }
  }
  const stage = get('stage')
  if (stage) {
    const s = matchKey(stage, ALL_STAGES, STAGE_LABELS)
    if (s) row.stage = s
    else warnings.push(`Unknown stage "${stage}" — will start as New`)
    if (s === 'lost') warnings.push('Imported as Lost with reason "Other"')
  }
  const interest = get('interest_level')
  if (interest) row.interest_level = matchKey(interest, INTERESTS, INTEREST_SHORT)

  if (!row.contact_name && !row.email && !row.firm_email && row.firm_name) warnings.push('No contact person or firm email — only the firm name will be recorded')
  if (row.email && row.firm_email === row.email) delete row.firm_email

  return { index, row, errors, warnings }
}

/** Prepare every row and flag rows that duplicate an earlier row in the same file. */
export function prepareRows(rawRows: Record<string, unknown>[], mapping: ImportMapping): PreparedRow[] {
  const byEmail = new Map<string, number>()
  const byDomain = new Map<string, number>()
  const byName = new Map<string, number>()
  return rawRows.map((raw, i) => {
    const p = prepareRow(raw, mapping, i + 1)
    if (p.errors.length) return p
    const email = p.row.email
    const emailDomain = domainOf(email)
    const firmEmailDomain = domainOf(p.row.firm_email)
    const domain =
      domainOf(p.row.website) ??
      (firmEmailDomain && !isFreeMailDomain(firmEmailDomain) ? firmEmailDomain : null) ??
      (emailDomain && !isFreeMailDomain(emailDomain) ? emailDomain : null)
    const name = normalizeFirmName(p.row.firm_name)
    const dup =
      (email ? byEmail.get(email) : undefined) ?? (domain ? byDomain.get(domain) : undefined) ?? (name ? byName.get(name) : undefined)
    if (dup) {
      p.duplicateOf = dup
      p.warnings.push(`Same firm as row ${dup} — it will be merged into that lead`)
    }
    if (email && !byEmail.has(email)) byEmail.set(email, p.index)
    if (domain && !byDomain.has(domain)) byDomain.set(domain, p.index)
    if (name && !byName.has(name)) byName.set(name, p.index)
    return p
  })
}

/** Read the first sheet of a CSV / Excel file into header + row objects. */
export async function readSpreadsheet(file: File): Promise<{ headers: string[]; rows: Record<string, unknown>[] }> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  const sheet = wb.Sheets[wb.SheetNames[0]]
  if (!sheet) return { headers: [], rows: [] }
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false })
  const headers = (XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false })[0] ?? []).map((h) => String(h ?? '').trim()).filter(Boolean)
  return { headers, rows }
}

/** A blank template users can download and fill in. */
export const IMPORT_TEMPLATE_ROWS: Record<string, string>[] = [
  {
    'Firm name': 'Example Chambers',
    Website: 'examplechambers.com',
    'Firm email (general inbox)': 'info@examplechambers.com',
    Country: 'Nigeria',
    City: 'Lagos',
    'Number of lawyers': '8',
    'Practice areas': 'Litigation; Corporate & Commercial',
    'Contact name': 'Ada Obi',
    'Job title': 'Managing Partner',
    Email: 'ada@examplechambers.com',
    Phone: '+2348000000000',
    'LinkedIn URL': '',
    'Decision-maker?': 'yes',
    Source: 'Referral',
    Stage: 'New',
    Tags: 'lagos; q1',
    'Pain points': 'Missed or clashing hearing dates',
    Notes: 'Met at the NBA conference',
  },
]
