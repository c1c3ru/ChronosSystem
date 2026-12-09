import {
  buildErrorDashboard,
  fortalezaDateKey,
  parseDashboardParams,
  type ErrorRow,
} from '@/lib/attendance-error-summary'

const ana = { id: 'u1', name: 'Ana', email: 'ana@x.com', registrationNumber: '1' }
const bia = { id: 'u2', name: 'Bia', email: 'bia@x.com', registrationNumber: null }
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'

function row(partial: Partial<ErrorRow> & { code: string; createdAt: Date }): ErrorRow {
  return {
    id: Math.random().toString(36).slice(2),
    category: '',
    source: 'SERVER',
    message: 'msg',
    httpStatus: null,
    machineId: null,
    userAgent: null,
    details: null,
    user: ana,
    ...partial,
  }
}

const to = new Date('2026-12-09T15:00:00Z')
const from = new Date('2026-12-02T15:00:00Z')

const rows: ErrorRow[] = [
  row({
    code: 'CAMERA_PERMISSION_DENIED',
    createdAt: new Date('2026-12-09T12:00:00Z'),
    userAgent: IPHONE,
  }),
  row({
    code: 'CAMERA_PERMISSION_DENIED',
    createdAt: new Date('2026-12-08T12:00:00Z'),
    user: bia,
    userAgent: IPHONE,
  }),
  row({ code: 'QR_REPLAY_DETECTED', createdAt: new Date('2026-12-09T14:00:00Z'), machineId: 'm1' }),
  row({ code: 'INTERNAL_ERROR', createdAt: new Date('2026-12-09T02:00:00Z'), user: null }),
]

describe('parseDashboardParams', () => {
  it('aceita só períodos conhecidos e categorias válidas', () => {
    expect(parseDashboardParams(new URLSearchParams('days=30&category=CAMERA'))).toEqual({
      days: 30,
      category: 'CAMERA',
      code: null,
    })
    expect(parseDashboardParams(new URLSearchParams('days=999&category=XYZ&code=a;b'))).toEqual({
      days: 7,
      category: null,
      code: null,
    })
  })
})

describe('fortalezaDateKey', () => {
  it('usa o dia de Fortaleza (02:00 UTC ainda é o dia anterior)', () => {
    expect(fortalezaDateKey(new Date('2026-12-09T02:00:00Z'))).toBe('2026-12-08')
    expect(fortalezaDateKey(new Date('2026-12-09T03:00:00Z'))).toBe('2026-12-09')
  })
})

describe('buildErrorDashboard', () => {
  const machines = new Map([['m1', 'Quiosque CTI']])

  it('soma por categoria, tipo, aluno e dia', () => {
    const d = buildErrorDashboard(
      rows,
      { days: 7, category: null, code: null },
      { from, to },
      machines
    )
    expect(d.total).toBe(4)
    expect(d.students).toBe(2)
    expect(d.byCategory.find((c) => c.category === 'CAMERA')).toMatchObject({
      count: 2,
      students: 2,
    })
    expect(d.byCategory.find((c) => c.category === 'SERVER')).toMatchObject({
      count: 1,
      students: 0,
    })
    expect(d.byCategory.find((c) => c.category === 'CONNECTION')?.count).toBe(0)
    expect(d.byType[0]).toMatchObject({
      code: 'CAMERA_PERMISSION_DENIED',
      count: 2,
      students: 2,
      label: 'Câmera bloqueada',
      topDevice: 'iPhone · Safari',
      lastAt: '2026-12-09T12:00:00.000Z',
    })
    expect(d.byDay).toHaveLength(7)
    expect(d.byDay[d.byDay.length - 1]).toEqual({ date: '2026-12-09', count: 2 })
    expect(d.byDay.find((x) => x.date === '2026-12-08')?.count).toBe(2)
    expect(d.topStudents[0]).toMatchObject({ userId: 'u1', count: 2 })
    expect(d.recent[0]).toMatchObject({
      code: 'QR_REPLAY_DETECTED',
      machineName: 'Quiosque CTI',
      student: { name: 'Ana' },
    })
    expect(d.recent.find((r) => r.code === 'INTERNAL_ERROR')?.student).toBeNull()
  })

  it('o filtro de categoria vale para a lista, mas os cartões mostram o total', () => {
    const d = buildErrorDashboard(
      rows,
      { days: 7, category: 'CAMERA', code: null },
      { from, to },
      machines
    )
    expect(d.total).toBe(2)
    expect(d.byType.map((t) => t.code)).toEqual(['CAMERA_PERMISSION_DENIED'])
    expect(d.recent.every((r) => r.category === 'CAMERA')).toBe(true)
    expect(d.byCategory.find((c) => c.category === 'QR_CODE')?.count).toBe(1)
  })

  it('filtra por tipo', () => {
    const d = buildErrorDashboard(
      rows,
      { days: 7, category: null, code: 'QR_REPLAY_DETECTED' },
      { from, to },
      machines
    )
    expect(d.total).toBe(1)
    expect(d.students).toBe(1)
  })
})
