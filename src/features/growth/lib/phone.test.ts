import { describe, expect, it } from 'vitest'
import { toInternational } from './phone'

describe('toInternational', () => {
  it('turns a Nigerian local number into +234', () => {
    expect(toInternational('0803 123 4567')).toBe('+2348031234567')
    expect(toInternational('08031234567')).toBe('+2348031234567')
  })
  it('keeps international numbers', () => {
    expect(toInternational('+254 712 345 678')).toBe('+254712345678')
    expect(toInternational('234 803 123 4567')).toBe('+2348031234567')
  })
  it('rejects numbers it cannot place', () => {
    expect(toInternational('12345')).toBeNull()
    expect(toInternational('0803 123')).toBeNull()
  })
})
