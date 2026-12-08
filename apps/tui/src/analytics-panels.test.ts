import { test, expect } from 'bun:test'
import { propertiesBody } from './analytics-panels.ts'
import type { AnalyticsSnapshot, GaPropertySummary } from './analytics.ts'
import { stripAnsi } from './ui.ts'

function summary(overrides: Partial<GaPropertySummary> & Pick<GaPropertySummary, 'propertyId' | 'label'>): GaPropertySummary {
  return {
    range: '28d',
    startDate: '2026-10-27',
    endDate: '2026-11-23',
    totals: { activeUsers: 0, sessions: 0, pageViews: 0 },
    previousTotals: { activeUsers: 0, sessions: 0, pageViews: 0 },
    realtimeUsers: null,
    realtimePages: [],
    realtimeLocations: [],
    ...overrides,
  }
}

function snapshot(overview: GaPropertySummary[]): AnalyticsSnapshot {
  return {
    configured: true,
    properties: overview.map((item) => ({ label: item.label, propertyId: item.propertyId })),
    overview,
    report: null,
    selectedPropertyId: null,
    range: '28d',
    liveUsers: null,
    livePages: [],
    liveLocations: [],
    fetchedAt: 0,
    discoveryError: null,
  }
}

test('properties table ends with summed totals', () => {
  const lines = propertiesBody(
    snapshot([
      summary({
        propertyId: '1',
        label: 'Alpha',
        realtimeUsers: 4,
        totals: { activeUsers: 100, sessions: 140, pageViews: 300 },
        previousTotals: { activeUsers: 80, sessions: 100, pageViews: 200 },
      }),
      summary({
        propertyId: '2',
        label: 'Beta',
        realtimeUsers: 1,
        totals: { activeUsers: 50, sessions: 60, pageViews: 90 },
        previousTotals: { activeUsers: 40, sessions: 50, pageViews: 70 },
      }),
      summary({
        propertyId: '3',
        label: 'Broken',
        error: 'permission denied',
        totals: { activeUsers: 999, sessions: 999, pageViews: 999 },
        previousTotals: { activeUsers: 999, sessions: 999, pageViews: 999 },
        realtimeUsers: 99,
      }),
    ]),
    100,
  ).map(stripAnsi)

  const total = lines.find((line) => line.includes('TOTAL'))
  expect(total).toBeDefined()
  expect(total).toContain('5')
  expect(total).toContain('150')
  expect(total).toContain('200')
  expect(total).toContain('390')
  // 150 vs 120 previous users is +25.0%. Failed properties stay out of the sum.
  expect(total).toContain('+25.0%')
  expect(total).not.toContain('999')
})
