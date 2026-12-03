/**
 * Horário semanal do estagiário: quais dias da semana ele trabalha e o
 * horário de cada dia (as aulas mudam e nem todo dia é igual).
 *
 * Gravado em `User.weeklySchedule` (JSON) como uma lista de dias trabalhados.
 * Cadastros antigos não têm essa lista (null): para eles vale o modelo
 * anterior, mesmo horário (`shiftStartTime`–`shiftEndTime`) nos primeiros
 * `workingDaysPerWeek` dias a partir de segunda.
 *
 * `shiftStartTime`, `shiftEndTime` e `workingDaysPerWeek` continuam gravados
 * (derivados por `summarizeSchedule`) para telas e relatórios que ainda leem
 * só esses campos.
 *
 * Um dia pode ter mais de um horário (ex.: 08:00–10:00 e 14:00–17:00): cada
 * horário é um item da lista com o mesmo `day`. A soma dos horários de um dia
 * não passa de 6h (`MAX_DAILY_MINUTES`, limite da Lei do Estágio 11.788/2008).
 *
 * Dias: segunda = 0 … domingo = 6 (mesma convenção de `weekdayIndex` em
 * `lib/schedule-status.ts`).
 */

import { PROFILE_MESSAGES, TIME_PATTERN } from '@/lib/profile-validation'

export interface DaySchedule {
  day: number
  start: string
  end: string
}

export type WeeklySchedule = DaySchedule[]

export interface ScheduleSource {
  shiftStartTime: string
  shiftEndTime: string
  workingDaysPerWeek: number
  weeklySchedule?: unknown
}

export const WEEKDAY_SHORT = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'] as const
export const WEEKDAY_NAMES = [
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado',
  'Domingo',
] as const

/** Soma máxima dos horários de um dia: 6h. */
export const MAX_DAILY_MINUTES = 6 * 60

/** Quantos horários separados cabem num dia. */
export const MAX_INTERVALS_PER_DAY = 4

export const SCHEDULE_MESSAGES = {
  noDays: 'Marque pelo menos um dia da semana em que você faz o estágio.',
  invalid: 'Horário semanal inválido. Recarregue a página e tente de novo.',
  overlap: 'os horários do dia se sobrepõem. Ajuste para que um termine antes do outro começar.',
  tooManyIntervals: `no máximo ${MAX_INTERVALS_PER_DAY} horários por dia.`,
  dailyLimit: (total: string) =>
    `os horários do dia somam ${total}, acima do limite de 6h por dia.`,
} as const

/** Chave de erro de um dia, usada no formulário e na API. */
export const dayErrorKey = (day: number) => `weeklySchedule.${day}`

/** Lê o JSON gravado; devolve null se não houver lista válida (cadastro antigo). */
export function parseWeeklySchedule(raw: unknown): WeeklySchedule | null {
  if (!Array.isArray(raw)) return null
  const days: WeeklySchedule = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null
    const { day, start, end } = item as Record<string, unknown>
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) return null
    if (typeof start !== 'string' || typeof end !== 'string') return null
    days.push({ day, start, end })
  }
  return sortSchedule(days)
}

/** Ordena por dia e, dentro do dia, por horário de início. */
export function sortSchedule(schedule: WeeklySchedule): WeeklySchedule {
  return [...schedule].sort((a, b) => a.day - b.day || a.start.localeCompare(b.start))
}

const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/** Minutos entre início e fim (0 se o horário for inválido ou invertido). */
export function intervalMinutes(interval: { start: string; end: string }): number {
  if (!TIME_PATTERN.test(interval.start) || !TIME_PATTERN.test(interval.end)) return 0
  return Math.max(0, toMinutes(interval.end) - toMinutes(interval.start))
}

/** 300 → "5h"; 330 → "5h30". */
export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60)
  const m = Math.round(total % 60)
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`
}

/** Dias trabalhados, sem repetição, de segunda a domingo. */
export function scheduleDays(schedule: WeeklySchedule): number[] {
  return Array.from(new Set(schedule.map((d) => d.day))).sort((a, b) => a - b)
}

/** Horários de um dia da lista, em ordem de início. */
export function dayIntervals(
  schedule: WeeklySchedule,
  day: number
): { start: string; end: string }[] {
  return sortSchedule(schedule.filter((d) => d.day === day)).map(({ start, end }) => ({
    start,
    end,
  }))
}

/** Mesmo horário nos primeiros N dias a partir de segunda (modelo antigo). */
export function uniformSchedule(start: string, end: string, days: number[]): WeeklySchedule {
  return sortSchedule(days.map((day) => ({ day, start, end })))
}

/** Horário semanal efetivo: o gravado ou, se não houver, o do modelo antigo. */
export function resolveWeeklySchedule(src: ScheduleSource): WeeklySchedule {
  const parsed = parseWeeklySchedule(src.weeklySchedule)
  if (parsed) return parsed
  const count = Math.min(Math.max(src.workingDaysPerWeek ?? 5, 0), 7)
  return uniformSchedule(
    src.shiftStartTime,
    src.shiftEndTime,
    Array.from({ length: count }, (_, i) => i)
  )
}

/** Horários de um dia da semana (0 = segunda); lista vazia se não trabalha nesse dia. */
export function intervalsForDay(
  src: ScheduleSource,
  day: number
): { start: string; end: string }[] {
  return dayIntervals(resolveWeeklySchedule(src), day)
}

/**
 * Período do dia (0 = segunda), do início do primeiro horário ao fim do
 * último, ou null se não trabalha nesse dia. Com um só horário, é ele mesmo.
 */
export function scheduleForDay(
  src: ScheduleSource,
  day: number
): { start: string; end: string } | null {
  const intervals = intervalsForDay(src, day)
  if (intervals.length === 0) return null
  return { start: intervals[0].start, end: intervals[intervals.length - 1].end }
}

const sameIntervals = (a: { start: string; end: string }[], b: { start: string; end: string }[]) =>
  a.length === b.length && a.every((iv, i) => iv.start === b[i].start && iv.end === b[i].end)

/** Todos os dias com os mesmos horários? */
export function isUniformSchedule(schedule: WeeklySchedule): boolean {
  const days = scheduleDays(schedule)
  if (days.length === 0) return true
  const first = dayIntervals(schedule, days[0])
  return days.every((day) => sameIntervals(dayIntervals(schedule, day), first))
}

/** Os mesmos horários em cada um dos dias informados. */
export function scheduleFromIntervals(
  days: number[],
  intervals: { start: string; end: string }[]
): WeeklySchedule {
  return sortSchedule(
    days.flatMap((day) => intervals.map(({ start, end }) => ({ day, start, end })))
  )
}

/** Primeiro problema dos horários de um dia, ou null. */
function dayIntervalsError(intervals: { start: string; end: string }[]): string | null {
  if (intervals.length > MAX_INTERVALS_PER_DAY) return SCHEDULE_MESSAGES.tooManyIntervals
  for (const iv of intervals) {
    if (!TIME_PATTERN.test(iv.start)) return PROFILE_MESSAGES.shiftStartRequired
    if (!TIME_PATTERN.test(iv.end)) return PROFILE_MESSAGES.shiftEndRequired
    if (iv.end <= iv.start) return PROFILE_MESSAGES.shiftEndBeforeStart
  }
  // Já ordenados por início: sobrepõe se um começa antes do anterior terminar.
  for (let i = 1; i < intervals.length; i++) {
    if (intervals[i].start < intervals[i - 1].end) return SCHEDULE_MESSAGES.overlap
  }
  const total = intervals.reduce((sum, iv) => sum + intervalMinutes(iv), 0)
  if (total > MAX_DAILY_MINUTES) return SCHEDULE_MESSAGES.dailyLimit(formatMinutes(total))
  return null
}

/**
 * Valida a lista: pelo menos um dia; em cada dia, HH:MM, fim depois do
 * início, horários sem sobreposição e soma de no máximo 6h. Erros por dia
 * usam `dayErrorKey(day)`.
 */
export function validateWeeklySchedule(schedule: unknown): Record<string, string> {
  const parsed = parseWeeklySchedule(schedule)
  if (!parsed) return { weeklySchedule: SCHEDULE_MESSAGES.invalid }
  if (parsed.length === 0) return { weeklySchedule: SCHEDULE_MESSAGES.noDays }
  const errors: Record<string, string> = {}
  for (const day of scheduleDays(parsed)) {
    const error = dayIntervalsError(dayIntervals(parsed, day))
    if (error) errors[dayErrorKey(day)] = `${WEEKDAY_NAMES[day]}: ${error}`
  }
  return errors
}

/**
 * Campos legados derivados do horário semanal: início do primeiro horário e
 * fim do último horário do primeiro dia trabalhado, e a quantidade de dias.
 */
export function summarizeSchedule(schedule: WeeklySchedule): {
  shiftStartTime: string
  shiftEndTime: string
  workingDaysPerWeek: number
} {
  const days = scheduleDays(schedule)
  const first = days.length > 0 ? dayIntervals(schedule, days[0]) : []
  return {
    shiftStartTime: first[0]?.start ?? '08:00',
    shiftEndTime: first[first.length - 1]?.end ?? '12:00',
    workingDaysPerWeek: days.length,
  }
}

/** "Seg a Sex", "Seg, Qua e Sex". */
export function describeDays(days: number[]): string {
  const sorted = [...days].sort((a, b) => a - b)
  if (sorted.length === 0) return 'nenhum dia'
  const contiguous = sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1)
  if (contiguous && sorted.length >= 3) {
    return `${WEEKDAY_SHORT[sorted[0]]} a ${WEEKDAY_SHORT[sorted[sorted.length - 1]]}`
  }
  const names = sorted.map((d) => WEEKDAY_SHORT[d])
  return names.length === 1
    ? names[0]
    : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`
}

/** "08:00–10:00 e 14:00–17:00". */
export function describeIntervals(intervals: { start: string; end: string }[]): string {
  const parts = intervals.map((iv) => `${iv.start}–${iv.end}`)
  return parts.length <= 1
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`
}

/**
 * "Seg a Sex, 13:00–17:00", "Seg a Sex, 08:00–10:00 e 14:00–17:00" ou
 * "Seg 08:00–12:00 · Qua 14:00–18:00".
 */
export function describeSchedule(schedule: WeeklySchedule): string {
  const days = scheduleDays(schedule)
  if (days.length === 0) return 'Sem dias definidos'
  if (isUniformSchedule(schedule)) {
    return `${describeDays(days)}, ${describeIntervals(dayIntervals(schedule, days[0]))}`
  }
  return days
    .map((day) => `${WEEKDAY_SHORT[day]} ${describeIntervals(dayIntervals(schedule, day))}`)
    .join(' · ')
}
