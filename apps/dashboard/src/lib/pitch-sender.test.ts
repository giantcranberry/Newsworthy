import { describe, expect, test } from 'bun:test'
import { buildPitchEmail, unsubscribeToken, verifyUnsubscribeToken, type ReleasePitchContext } from './pitch-sender'

const SECRET = 'test-secret-0123456789'

describe('unsubscribe tokens', () => {
  test('round-trip', () => {
    expect(verifyUnsubscribeToken(unsubscribeToken(42, SECRET), SECRET)).toBe(42)
  })
  test('reject tampering, other secrets and junk', () => {
    const token = unsubscribeToken(42, SECRET)
    expect(verifyUnsubscribeToken(token.replace(/^42/, '43'), SECRET)).toBeNull()
    expect(verifyUnsubscribeToken(token, 'another-secret-0123456789')).toBeNull()
    expect(verifyUnsubscribeToken('42', SECRET)).toBeNull()
    expect(verifyUnsubscribeToken('', SECRET)).toBeNull()
    expect(verifyUnsubscribeToken(token, 'short')).toBeNull()
  })
})

const ctx: ReleasePitchContext = {
  prId: 7,
  companyName: 'Acme <Foods>',
  title: 'Acme launches a plant protein',
  url: 'https://www.newsworthy.ai/news/202611187/acme',
  subject: 'Acme launches a plant protein',
  paragraphs: ['First paragraph & more.', 'Second.'],
  customPitch: false,
  contact: { name: 'Pat Lee', title: 'PR Director', email: 'pat@acme.com', phone: null },
}

describe('buildPitchEmail', () => {
  const email = buildPitchEmail(ctx, { firstName: 'Jane' }, { unsubscribe: 'https://app/u/1.x' }, '1 Main St, Austin TX')

  test('greets, links, escapes and carries the compliance footer', () => {
    expect(email.html).toContain('Hi Jane,')
    expect(email.html).toContain('Acme &lt;Foods&gt;')
    expect(email.html).toContain('First paragraph &amp; more.')
    expect(email.html).toContain('href="https://www.newsworthy.ai/news/202611187/acme"')
    expect(email.html).toContain('href="https://app/u/1.x"')
    expect(email.html).toContain('1 Main St, Austin TX')
    expect(email.text).toContain('Unsubscribe: https://app/u/1.x')
    expect(email.replyTo).toBe('pat@acme.com')
  })

  test('a custom pitch keeps its own greeting', () => {
    const custom = buildPitchEmail({ ...ctx, customPitch: true, paragraphs: ['Hello,', 'Pitch.'] },
      { firstName: 'Jane' }, { unsubscribe: 'u' }, 'addr')
    expect(custom.html).not.toContain('Hi Jane,')
    expect(custom.text).toStartWith('Hello,')
  })

  test('falls back to a neutral greeting', () => {
    expect(buildPitchEmail(ctx, { firstName: null }, { unsubscribe: 'u' }, 'a').text).toStartWith('Hi there,')
  })
})
