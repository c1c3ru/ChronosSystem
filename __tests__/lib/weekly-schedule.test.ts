import {
  describeDays,
  describeSchedule,
  isUniformSchedule,
  parseWeeklySchedule,
  intervalsForDay,
  resolveWeeklySchedule,
  scheduleForDay,
  scheduleFromIntervals,
  summarizeSchedule,
  uniformSchedule,
  validateWeeklySchedule,
} from '@/lib/weekly-schedule'
import {
  computeTodaySummary,
  plannedIntervalsMinutes,
  plannedShiftMinutes,
} from '@/lib/schedule-status'
import { pickAttendanceAlert } from '@/lib/notifications'

const legacy = { shiftStartTime: '13:00', shiftEndTime: '17:00', workingDaysPerWeek: 3 }
const variado = [
  { day: 4, start: '13:00', end: '17:00' },
  { day: 0, start: '08:00', end: '12:00' },
  { day: 2, start: '14:00', end: '18:00' },
]
const at = (iso: string) => new Date(`${iso}Z`) // fake-UTC (relógio de Fortaleza)
/** `sentAt` de um aviso enviado às hh:mm de Fortaleza (gravado em UTC real). */
const sent = (type: string, hhmm: string) => ({
  type,
  sentAt: new Date(`2026-11-18T${hhmm}:00-03:00`),
})

describe('horário semanal', () => {
  it('cadastro antigo: mesmo horário nos primeiros N dias a partir de segunda', () => {
    expect(resolveWeeklySchedule(legacy)).toEqual(uniformSchedule('13:00', '17:00', [0, 1, 2]))
    expect(scheduleForDay(legacy, 2)).toEqual({ start: '13:00', end: '17:00' })
    expect(scheduleForDay(legacy, 3)).toBeNull()
  })

  it('horário por dia prevalece e fica ordenado de segunda a domingo', () => {
    const src = { ...legacy, weeklySchedule: variado }
    expect(resolveWeeklySchedule(src).map((d) => d.day)).toEqual([0, 2, 4])
    expect(scheduleForDay(src, 2)).toEqual({ start: '14:00', end: '18:00' })
    expect(scheduleForDay(src, 1)).toBeNull()
  })

  it('JSON inválido no banco cai no horário antigo', () => {
    expect(parseWeeklySchedule({ foo: 1 })).toBeNull()
    expect(parseWeeklySchedule([{ day: 9, start: '08:00', end: '12:00' }])).toBeNull()
    expect(resolveWeeklySchedule({ ...legacy, weeklySchedule: 'x' })).toHaveLength(3)
  })

  it('valida dias, formato e fim depois do início', () => {
    expect(validateWeeklySchedule(variado)).toEqual({})
    expect(validateWeeklySchedule([])).toEqual({ weeklySchedule: expect.any(String) })
    const errors = validateWeeklySchedule([
      { day: 0, start: '08:00', end: '07:00' },
      { day: 1, start: '8h', end: '12:00' },
    ])
    expect(errors['weeklySchedule.0']).toMatch(/^Segunda: .*depois do horário de início/)
    expect(errors['weeklySchedule.1']).toMatch(/^Terça: /)
  })

  it('aceita mais de um horário no mesmo dia, sem sobreposição e somando até 6h', () => {
    expect(
      validateWeeklySchedule([
        { day: 0, start: '08:00', end: '10:00' },
        { day: 0, start: '14:00', end: '18:00' },
      ])
    ).toEqual({})
    // 4h + 4h = 8h: acima do limite
    expect(
      validateWeeklySchedule([
        { day: 0, start: '08:00', end: '12:00' },
        { day: 0, start: '13:00', end: '17:00' },
      ])['weeklySchedule.0']
    ).toMatch(/^Segunda: .*somam 8h, acima do limite de 6h/)
    // 08–11 e 10:30–12 se sobrepõem
    expect(
      validateWeeklySchedule([
        { day: 1, start: '10:30', end: '12:00' },
        { day: 1, start: '08:00', end: '11:00' },
      ])['weeklySchedule.1']
    ).toMatch(/^Terça: .*sobrepõem/)
    // Encostados (um termina quando o outro começa) não é sobreposição
    expect(
      validateWeeklySchedule([
        { day: 2, start: '08:00', end: '10:00' },
        { day: 2, start: '10:00', end: '12:00' },
      ])
    ).toEqual({})
    // Um único horário também respeita as 6h
    expect(validateWeeklySchedule([{ day: 3, start: '08:00', end: '14:30' }])).toEqual({
      'weeklySchedule.3': expect.stringMatching(/somam 6h30/),
    })
  })

  it('lê horários do dia em ordem e resume o período', () => {
    const src = {
      ...legacy,
      weeklySchedule: [
        { day: 0, start: '14:00', end: '17:00' },
        { day: 0, start: '08:00', end: '10:00' },
        { day: 2, start: '13:00', end: '17:00' },
      ],
    }
    expect(intervalsForDay(src, 0)).toEqual([
      { start: '08:00', end: '10:00' },
      { start: '14:00', end: '17:00' },
    ])
    expect(scheduleForDay(src, 0)).toEqual({ start: '08:00', end: '17:00' })
    expect(summarizeSchedule(resolveWeeklySchedule(src))).toEqual({
      shiftStartTime: '08:00',
      shiftEndTime: '17:00',
      workingDaysPerWeek: 2,
    })
    expect(describeSchedule(resolveWeeklySchedule(src))).toBe(
      'Seg 08:00–10:00 e 14:00–17:00 · Qua 13:00–17:00'
    )
    const igual = scheduleFromIntervals(
      [0, 1, 2],
      [
        { start: '08:00', end: '10:00' },
        { start: '14:00', end: '17:00' },
      ]
    )
    expect(isUniformSchedule(igual)).toBe(true)
    expect(describeSchedule(igual)).toBe('Seg a Qua, 08:00–10:00 e 14:00–17:00')
  })

  it('deriva os campos antigos do primeiro dia', () => {
    expect(summarizeSchedule(variado)).toEqual({
      shiftStartTime: '08:00',
      shiftEndTime: '12:00',
      workingDaysPerWeek: 3,
    })
  })

  it('descreve dias e horários em português', () => {
    expect(describeDays([0, 1, 2, 3, 4])).toBe('Seg a Sex')
    expect(describeDays([0, 2, 4])).toBe('Seg, Qua e Sex')
    expect(describeDays([5])).toBe('Sáb')
    expect(describeSchedule(uniformSchedule('13:00', '17:00', [0, 1, 2, 3, 4]))).toBe(
      'Seg a Sex, 13:00–17:00'
    )
    expect(isUniformSchedule(parseWeeklySchedule(variado)!)).toBe(false)
    expect(describeSchedule(parseWeeklySchedule(variado)!)).toBe(
      'Seg 08:00–12:00 · Qua 14:00–18:00 · Sex 13:00–17:00'
    )
  })
})

describe('quadro de horários com horário por dia', () => {
  const src = { ...legacy, weeklySchedule: variado }

  it('quarta usa o horário de quarta para atraso e falta', () => {
    // Quarta 18/11/2026: turno 14:00–18:00
    const s = computeTodaySummary(src, [], at('2026-11-18T14:30:00'))
    expect(s.isWorkday).toBe(true)
    expect(s.status).toBe('MISSING')
    const cedo = computeTodaySummary(src, [], at('2026-11-18T13:00:00'))
    expect(cedo.status).toBe('UPCOMING')
  })

  it('terça não é dia de estágio', () => {
    const s = computeTodaySummary(src, [], at('2026-11-17T10:00:00'))
    expect(s.isWorkday).toBe(false)
    expect(s.status).toBe('OFF')
  })

  it('linha do tempo usa o horário do dia', () => {
    expect(plannedShiftMinutes(src, 2)).toEqual({ startMin: 14 * 60, endMin: 18 * 60 })
    expect(plannedShiftMinutes(src, 1)).toBeNull()
  })
})

describe('dia com dois horários (08–10 e 14–17)', () => {
  const src = {
    ...legacy,
    weeklySchedule: [
      { day: 2, start: '08:00', end: '10:00' },
      { day: 2, start: '14:00', end: '17:00' },
    ],
  }
  // Quarta 18/11/2026
  const rec = (type: string, hhmm: string) => ({ type, timestamp: at(`2026-11-18T${hhmm}:00`) })

  it('linha do tempo desenha um trecho por horário', () => {
    expect(plannedIntervalsMinutes(src, 2).map((i) => [i.startMin, i.endMin])).toEqual([
      [8 * 60, 10 * 60],
      [14 * 60, 17 * 60],
    ])
    expect(plannedIntervalsMinutes(src, 1)).toEqual([])
  })

  it('entre os horários fica aguardando o próximo e, depois da tolerância, "não chegou"', () => {
    const manha = [rec('ENTRY', '08:00'), rec('EXIT', '10:00')]
    expect(computeTodaySummary(src, manha, at('2026-11-18T12:00:00')).status).toBe('UPCOMING')
    expect(computeTodaySummary(src, manha, at('2026-11-18T14:20:00')).status).toBe('MISSING')
    const voltou = [...manha, rec('ENTRY', '14:00'), rec('EXIT', '17:00')]
    expect(computeTodaySummary(src, voltou, at('2026-11-18T17:30:00')).status).toBe('LEFT')
  })

  it('avisos do cron seguem cada horário do dia', () => {
    const ivs = intervalsForDay(src, 2)
    const min = (h: number, m = 0) => h * 60 + m
    // Antes do 1º horário: lembrete de entrada das 08:00
    expect(pickAttendanceAlert(ivs, [], [], min(7, 50))).toEqual({
      type: 'ENTRY_REMINDER',
      interval: ivs[0],
    })
    // Saiu às 10:00; 13:50 → lembrete do 2º horário, mesmo já tendo recebido o do 1º
    const manha = [rec('ENTRY', '08:00'), rec('EXIT', '10:00')]
    expect(pickAttendanceAlert(ivs, manha, [sent('ENTRY_REMINDER', '07:50')], min(13, 50))).toEqual(
      {
        type: 'ENTRY_REMINDER',
        interval: ivs[1],
      }
    )
    // Não voltou: 14:05 → entrada esquecida do 2º horário (uma vez só)
    expect(pickAttendanceAlert(ivs, manha, [], min(14, 5))?.type).toBe('MISSED_ENTRY')
    expect(pickAttendanceAlert(ivs, manha, [sent('MISSED_ENTRY', '14:01')], min(14, 5))).toBeNull()
    // Entre os horários, sem nada a avisar
    expect(pickAttendanceAlert(ivs, manha, [], min(12))).toBeNull()
    // Dentro do 2º horário: lembrete de saída das 17:00
    const tarde = [...manha, rec('ENTRY', '14:00')]
    expect(pickAttendanceAlert(ivs, tarde, [sent('EXIT_REMINDER', '09:50')], min(16, 50))).toEqual({
      type: 'EXIT_REMINDER',
      interval: ivs[1],
    })
    // Dentro do 1º horário: o lembrete é das 10:00
    expect(pickAttendanceAlert(ivs, [rec('ENTRY', '08:00')], [], min(9, 50))).toEqual({
      type: 'EXIT_REMINDER',
      interval: ivs[0],
    })
    // Já fez os dois horários: nada
    const tudo = [...tarde, rec('EXIT', '17:00')]
    expect(pickAttendanceAlert(ivs, tudo, [], min(18))).toBeNull()
  })

  it('com um só horário, um aviso de cada tipo por dia (como antes)', () => {
    const ivs = [{ start: '08:00', end: '12:00' }]
    expect(pickAttendanceAlert(ivs, [], [], 8 * 60 + 5)?.type).toBe('MISSED_ENTRY')
    expect(pickAttendanceAlert(ivs, [], [sent('MISSED_ENTRY', '08:05')], 13 * 60)).toBeNull()
    const saiu = [rec('ENTRY', '08:00'), rec('EXIT', '12:00')]
    expect(pickAttendanceAlert(ivs, saiu, [], 13 * 60)).toBeNull()
  })
})
