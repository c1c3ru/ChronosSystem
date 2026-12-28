/** @jest-environment node */
import { planMerge, type Snapshot } from '../../scripts/merge/plan'

const BEFORE = new Date('2026-03-01T12:00:00Z')
const AFTER = new Date('2026-12-22T20:00:00Z')

const user = (id: string, email: string, extra = {}) => ({
  id,
  email,
  name: `Aluno ${email}`,
  isActive: true,
  createdAt: BEFORE,
  ...extra,
})
const point = (id: string, userId: string, type: string, time: string, extra = {}) => ({
  id,
  userId,
  machineId: 'm1',
  type,
  timestamp: new Date(`${time}Z`),
  hash: `hash-${id}`,
  ...extra,
})
const machine = (id: string, name = 'Quiosque') => ({ id, name, location: 'CTI' })

const snapshot = (parts: Record<string, unknown[]>) =>
  ({
    users: [],
    accounts: [],
    machines: [machine('m1')],
    attendanceRecords: [],
    attendanceErrors: [],
    auditLogs: [],
    justifications: [],
    formDrafts: [],
    pushSubscriptions: [],
    holidays: [],
    ...parts,
  }) as unknown as Snapshot

// Um aluno do Supabase (id antigo) que foi recadastrado no Prisma (id novo).
const target = snapshot({
  users: [user('antigo', 'ana@ifce.edu.br')],
  attendanceRecords: [point('p1', 'antigo', 'ENTRY', '2026-12-21T08:00:00')],
})
const source = (parts: Record<string, unknown[]>) =>
  snapshot({ users: [user('novo', ' Ana@IFCE.edu.br')], ...parts })

describe('planMerge', () => {
  it('liga o ponto ao aluno antigo pelo e-mail e guarda os ids que assinaram o hash', () => {
    const plan = planMerge(
      source({ attendanceRecords: [point('p2', 'novo', 'ENTRY', '2026-12-23T08:00:00')] }),
      target
    )
    expect(plan.insert.users).toEqual([])
    expect(plan.insert.attendanceRecords).toEqual([
      point('p2', 'antigo', 'ENTRY', '2026-12-23T08:00:00'),
    ])
    expect(plan.remapped).toEqual([
      { recordId: 'p2', userId: 'antigo', originalUserId: 'novo', originalMachineId: 'm1' },
    ])
    expect(plan.balances).toEqual([{ userId: 'antigo', day: '2026-12-23' }])
  })

  it('compara a troca com o relógio de Fortaleza: 14:50 entra, 14:30 só é avisado', () => {
    const plan = planMerge(
      source({
        attendanceRecords: [
          point('cedo', 'novo', 'ENTRY', '2026-12-22T14:30:00'),
          point('depois', 'novo', 'ENTRY', '2026-12-22T14:50:00'),
        ],
        justifications: [{ id: 'j0', userId: 'novo', reviewedBy: null, createdAt: BEFORE }],
      }),
      target
    )
    expect(plan.insert.attendanceRecords.map((r) => r.id)).toEqual(['depois'])
    expect(plan.review.join()).toContain('1 ponto(s) do Prisma anteriores à troca')
    expect(plan.insert.justifications).toEqual([])
    expect(plan.review.join()).toContain('1 justificativa(s) do Prisma anteriores à troca')
  })

  it('não insere nada ao rodar de novo, mas volta a recalcular os saldos', () => {
    const origin = source({
      attendanceRecords: [point('p2', 'novo', 'ENTRY', '2026-12-23T08:00:00')],
      auditLogs: [{ id: 'a1', userId: 'novo', timestamp: AFTER }],
      justifications: [{ id: 'j1', userId: 'novo', reviewedBy: null, createdAt: AFTER }],
      formDrafts: [{ id: 'f1', userId: 'novo', formType: 'TCE', formData: '{}', updatedAt: AFTER }],
      accounts: [{ id: 'c1', userId: 'novo', provider: 'google', providerAccountId: '1' }],
      pushSubscriptions: [{ id: 's1', userId: 'novo', endpoint: 'e', createdAt: AFTER }],
      holidays: [{ id: 'h1', date: AFTER, createdAt: AFTER }],
    })
    const { insert } = planMerge(origin, target)
    const merged = Object.fromEntries(
      Object.entries(target).map(([table, rows]) => [
        table,
        [...rows, ...insert[table as keyof Snapshot]],
      ])
    ) as unknown as Snapshot

    const again = planMerge(origin, merged)
    expect(Object.values(again.insert).flat()).toEqual([])
    expect(again.remapped).toEqual([])
    expect(again.balances).toEqual([{ userId: 'antigo', day: '2026-12-23' }])
  })

  it('traz aluno que só existe no Prisma e avisa se parece cadastro repetido', () => {
    const plan = planMerge(
      snapshot({
        users: [
          user('u2', 'ana@gmail.com', { name: 'aluno ANA@ifce.edu.br', createdAt: AFTER }),
          user('u3', 'velho@ifce.edu.br'),
        ],
      }),
      target
    )
    expect(plan.insert.users.map((u) => u.id)).toEqual(['u2'])
    expect(plan.review.join('\n')).toMatch(/Possível cadastro repetido.*\n.*antigo.*velho/)
  })

  it('mantém o perfil e o formulário do Supabase e avisa o que está diferente', () => {
    const draft = { formType: 'TCE', updatedAt: AFTER }
    const plan = planMerge(
      source({
        users: [user('novo', 'ana@ifce.edu.br', { isActive: true })],
        attendanceRecords: [point('p2', 'novo', 'ENTRY', '2026-12-23T08:00:00')],
        formDrafts: [{ ...draft, id: 'f2', userId: 'novo', formData: 'b' }],
      }),
      snapshot({
        users: [user('antigo', 'ana@ifce.edu.br', { isActive: false })],
        formDrafts: [{ ...draft, id: 'f1', userId: 'antigo', formData: 'a' }],
      })
    )
    expect(plan.insert.formDrafts).toEqual([])
    const review = plan.review.join('\n')
    expect(review).toContain('ana@ifce.edu.br: isActive')
    expect(review).toContain('Aluno inativo no Supabase com pontos novos')
    expect(review).toContain('Formulário TCE diferente')
  })

  it('avisa a saída que virou entrada porque o Prisma não conhecia a entrada da manhã', () => {
    const plan = planMerge(
      source({ attendanceRecords: [point('p3', 'novo', 'ENTRY', '2026-12-22T17:00:00')] }),
      snapshot({
        users: [user('antigo', 'ana@ifce.edu.br')],
        attendanceRecords: [point('p2', 'antigo', 'ENTRY', '2026-12-22T13:00:00')],
      })
    )
    expect(plan.review.join()).toContain('fora de ordem em 2026-12-22')
  })

  it('liga a máquina recriada pelo nome e local', () => {
    const plan = planMerge(
      source({
        machines: [machine('m9')],
        attendanceRecords: [
          point('p2', 'novo', 'ENTRY', '2026-12-23T08:00:00', { machineId: 'm9' }),
        ],
      }),
      target
    )
    expect(plan.insert.machines).toEqual([])
    expect(plan.insert.attendanceRecords[0].machineId).toBe('m1')
  })

  it('recusa destino com e-mail repetido em vez de escolher um dos dois', () => {
    const ambiguous = snapshot({
      users: [user('a', 'ana@ifce.edu.br'), user('b', 'ANA@ifce.edu.br')],
    })
    expect(() => planMerge(source({}), ambiguous)).toThrow('mesmo e-mail')
  })
})
