import { describe, expect, it } from 'vitest'
import { autoMapHeaders, bandFor, domainOf, normalizeFirmName, prepareRow, prepareRows, splitList, toCountryCode } from './csv'

describe('autoMapHeaders', () => {
  it('maps common header spellings to fields', () => {
    const m = autoMapHeaders(['Firm', 'Address', 'City', 'Source', 'Contact Name', 'Job Title', 'LinkedIn'])
    expect(m.firm_name).toBe('Firm')
    expect(m.email).toBe('Address')
    expect(m.city).toBe('City')
    expect(m.source).toBe('Source')
    expect(m.contact_name).toBe('Contact Name')
    expect(m.job_title).toBe('Job Title')
    expect(m.linkedin_url).toBe('LinkedIn')
  })

  it('never maps one column to two fields', () => {
    const m = autoMapHeaders(['Name'])
    const used = Object.values(m)
    expect(new Set(used).size).toBe(used.length)
  })
})

describe('helpers', () => {
  it('extracts domains from URLs and emails', () => {
    expect(domainOf('https://www.Babalakinandco.com/about?x=1')).toBe('babalakinandco.com')
    expect(domainOf('info@renattorneys.com')).toBe('renattorneys.com')
    expect(domainOf('')).toBeNull()
  })

  it('normalises firm names the same way as the database', () => {
    expect(normalizeFirmName('Babalakin & Co.')).toBe('babalakin')
    expect(normalizeFirmName('BABALAKIN AND CO')).toBe('babalakin')
    expect(normalizeFirmName('F. O. Akinrele & Co. Legal Practitioners')).toBe('f o akinrele')
  })

  it('reads country names and codes', () => {
    expect(toCountryCode('Nigeria')).toBe('NG')
    expect(toCountryCode('gh')).toBe('GH')
    expect(toCountryCode('Ivory Coast')).toBe('CI')
    expect(toCountryCode('Atlantis')).toBeNull()
  })

  it('splits lists on semicolons, pipes and commas', () => {
    expect(splitList('Litigation; Tax | IP, Energy')).toEqual(['Litigation', 'Tax', 'IP', 'Energy'])
  })

  it('buckets lawyer counts', () => {
    expect([1, 3, 10, 30, 100, 500].map(bandFor)).toEqual(['solo', '2-5', '6-15', '16-50', '51-200', '200+'])
  })
})

describe('prepareRow', () => {
  const mapping = autoMapHeaders(['Firm', 'Email', 'Country', 'Lawyers', 'Stage', 'Source', 'Phone', 'Decision maker'])

  it('cleans a good row', () => {
    const p = prepareRow(
      { Firm: ' Ren Attorneys ', Email: 'INFO@renattorneys.com', Country: 'Nigeria', Lawyers: '12', Stage: 'Demo booked', Source: 'Cold email', Phone: '+234 (0) 803-000-0000', 'Decision maker': 'Yes' },
      mapping,
      1,
    )
    expect(p.errors).toEqual([])
    expect(p.row).toMatchObject({
      firm_name: 'Ren Attorneys',
      email: 'info@renattorneys.com',
      country: 'NG',
      lawyer_count: 12,
      size_band: '6-15',
      stage: 'demo_booked',
      source: 'cold_email',
      phone: '+23408030000000',
      is_decision_maker: true,
    })
  })

  it('rejects a row with no firm and drops a bad email with a warning', () => {
    const p = prepareRow({ Firm: '', Email: 'not-an-email' }, mapping, 2)
    expect(p.errors).toContain('Firm name is missing')
    expect(p.row.email).toBeUndefined()
    expect(p.warnings.some((w) => w.includes('not a valid email'))).toBe(true)
  })

  it('keeps an unknown source as detail under Other', () => {
    const p = prepareRow({ Firm: 'X', Source: 'NBA conference' }, mapping, 3)
    expect(p.row.source).toBe('other')
    expect(p.row.source_detail).toBe('NBA conference')
  })
})

describe('firm email', () => {
  it('maps a general inbox to the firm, not a person', () => {
    const mapping = autoMapHeaders(['Firm', 'Firm email', 'City'])
    const p = prepareRow({ Firm: 'Ren Attorneys', 'Firm email': 'INFO@renattorneys.com', City: 'Abuja' }, mapping, 1)
    expect(p.row.firm_email).toBe('info@renattorneys.com')
    expect(p.row.email).toBeUndefined()
  })

  it('treats two rows with the same firm-inbox domain as one firm', () => {
    const mapping = autoMapHeaders(['Firm', 'Firm email'])
    const rows = prepareRows(
      [
        { Firm: 'Duale Ovia & Alex-Adedipe', 'Firm email': 'info@doa-law.com' },
        { Firm: 'DOA', 'Firm email': 'a.alex-adedipe@doa-law.com' },
      ],
      mapping,
    )
    expect(rows[1].duplicateOf).toBe(1)
  })
})

describe('prepareRows', () => {
  it('flags in-file duplicates by email, domain and name', () => {
    const mapping = autoMapHeaders(['Firm', 'Email', 'Website'])
    const rows = prepareRows(
      [
        { Firm: 'Babalakin & Co.', Email: 'info@babalakinandco.com', Website: '' },
        { Firm: 'Babalakin and Company', Email: '', Website: '' },
        { Firm: 'Other Firm', Email: 'x@babalakinandco.com', Website: '' },
        { Firm: 'Gmail Firm', Email: 'a@gmail.com', Website: '' },
        { Firm: 'Gmail Firm Two', Email: 'b@gmail.com', Website: '' },
      ],
      mapping,
    )
    expect(rows[1].duplicateOf).toBe(1)
    expect(rows[2].duplicateOf).toBe(1)
    // webmail domains never make two firms "the same"
    expect(rows[4].duplicateOf).toBeUndefined()
  })
})
