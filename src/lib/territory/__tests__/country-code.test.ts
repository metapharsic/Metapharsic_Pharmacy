import { countryCodeFromName, organizationCountryCode } from '../country-code'
import { TERRITORIES } from '../territory-config'

describe('country code lookup', () => {
  it('resolves the formal name of every territory', () => {
    for (const [code, t] of Object.entries(TERRITORIES)) expect(countryCodeFromName(t.nameEn)).toBe(code)
  })

  it.each([
    ['Oman', 'OM'], ['Saudi Arabia', 'SA'], ['KSA', 'SA'], ['Bahrain', 'BH'], ['Qatar', 'QA'],
    ['Maldives', 'MV'], ['India', 'IN'], ['  sultanate  of oman ', 'OM'], ['bh', 'BH'],
  ])('resolves %s', (name, code) => expect(countryCodeFromName(name)).toBe(code))

  it('never guesses a country', () => {
    expect(countryCodeFromName('Atlantis')).toBeNull()
    expect(countryCodeFromName(null)).toBeNull()
    expect(organizationCountryCode({ country: null, currency: null })).toBeNull()
  })

  it('uses the currency when the name is unknown', () => {
    expect(organizationCountryCode({ country: 'Atlantis', currency: 'OMR' })).toBe('OM')
    expect(organizationCountryCode({ country: 'Sultanate of Oman', currency: 'INR' })).toBe('OM')
  })
})
