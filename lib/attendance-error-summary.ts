/**
 * Agrupa as ocorrências de `AttendanceError` para o painel "Erros de Ponto".
 * Funções puras: a rota busca as linhas e este módulo resume.
 */

import {
  ATTENDANCE_ERROR_CATEGORIES,
  CATEGORY_INFO,
  categoryOf,
  describeDevice,
  errorTypeInfo,
  isAttendanceErrorCategory,
  type AttendanceErrorCategory,
} from '@/lib/attendance-errors'

export const PERIOD_OPTIONS = [1, 7, 30, 90] as const
export const DEFAULT_PERIOD_DAYS = 7
export const RECENT_LIMIT = 100

export interface ErrorRow {
  id: string
  createdAt: Date
  code: string
  category: string
  source: string
  message: string
  httpStatus: number | null
  machineId: string | null
  userAgent: string | null
  details: string | null
  user: { id: string; name: string | null; email: string; registrationNumber: string | null } | null
}

export interface CategorySummary {
  category: AttendanceErrorCategory
  label: string
  description: string
  color: string
  count: number
  students: number
}

export interface TypeSummary {
  code: string
  category: AttendanceErrorCategory
  label: string
  hint: string
  source: string
  count: number
  students: number
  lastAt: string
  topDevice: string | null
}

export interface StudentSummary {
  userId: string
  name: string
  email: string
  count: number
  topCode: string
  topLabel: string
}

export interface RecentError {
  id: string
  createdAt: string
  code: string
  category: AttendanceErrorCategory
  label: string
  message: string
  details: string | null
  httpStatus: number | null
  source: string
  device: string
  machineName: string | null
  student: { id: string; name: string; email: string; registrationNumber: string | null } | null
}

export interface ErrorDashboard {
  range: { from: string; to: string; days: number }
  total: number
  students: number
  byCategory: CategorySummary[]
  byType: TypeSummary[]
  byDay: Array<{ date: string; count: number }>
  topStudents: StudentSummary[]
  recent: RecentError[]
}

export interface DashboardParams {
  days: number
  category: AttendanceErrorCategory | null
  code: string | null
}

export function parseDashboardParams(search: URLSearchParams): DashboardParams {
  const rawDays = Number(search.get('days'))
  const days = (PERIOD_OPTIONS as readonly number[]).includes(rawDays)
    ? rawDays
    : DEFAULT_PERIOD_DAYS
  const rawCategory = search.get('category')
  const code = search.get('code')
  return {
    days,
    category: isAttendanceErrorCategory(rawCategory) ? rawCategory : null,
    code: code && /^[A-Z_]{1,64}$/.test(code) ? code : null,
  }
}

/** Data AAAA-MM-DD no relógio de Fortaleza (UTC-3, sem horário de verão). */
export function fortalezaDateKey(date: Date): string {
  return new Date(date.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function mostCommon(values: Iterable<string>): string | null {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best: string | null = null
  let bestCount = 0
  for (const [v, c] of counts) {
    if (c > bestCount) {
      best = v
      bestCount = c
    }
  }
  return best
}

/**
 * Monta o painel. `rows` vem do período inteiro (sem filtro de categoria/tipo)
 * para que os cartões de categoria mostrem sempre o total; os filtros valem
 * para a tabela de tipos, os alunos, o gráfico por dia e a lista recente.
 */
export function buildErrorDashboard(
  rows: ErrorRow[],
  params: DashboardParams,
  range: { from: Date; to: Date },
  machineNames: Map<string, string>
): ErrorDashboard {
  const categoryCounts = new Map<AttendanceErrorCategory, { count: number; users: Set<string> }>()
  for (const row of rows) {
    const category = categoryOf(row.code)
    const entry = categoryCounts.get(category) ?? { count: 0, users: new Set<string>() }
    entry.count++
    if (row.user) entry.users.add(row.user.id)
    categoryCounts.set(category, entry)
  }

  const byCategory: CategorySummary[] = ATTENDANCE_ERROR_CATEGORIES.map((category) => ({
    category,
    ...CATEGORY_INFO[category],
    count: categoryCounts.get(category)?.count ?? 0,
    students: categoryCounts.get(category)?.users.size ?? 0,
  }))

  const filtered = rows.filter(
    (row) =>
      (!params.category || categoryOf(row.code) === params.category) &&
      (!params.code || row.code === params.code)
  )

  const types = new Map<
    string,
    { count: number; users: Set<string>; lastAt: Date; devices: string[] }
  >()
  const students = new Map<
    string,
    { name: string; email: string; count: number; codes: string[] }
  >()
  const days = new Map<string, number>()
  const allUsers = new Set<string>()

  for (const row of filtered) {
    const t = types.get(row.code) ?? {
      count: 0,
      users: new Set<string>(),
      lastAt: row.createdAt,
      devices: [],
    }
    t.count++
    if (row.createdAt > t.lastAt) t.lastAt = row.createdAt
    if (row.userAgent) t.devices.push(describeDevice(row.userAgent))
    if (row.user) {
      t.users.add(row.user.id)
      allUsers.add(row.user.id)
      const s = students.get(row.user.id) ?? {
        name: row.user.name || row.user.email,
        email: row.user.email,
        count: 0,
        codes: [],
      }
      s.count++
      s.codes.push(row.code)
      students.set(row.user.id, s)
    }
    types.set(row.code, t)
    const day = fortalezaDateKey(row.createdAt)
    days.set(day, (days.get(day) ?? 0) + 1)
  }

  const byType: TypeSummary[] = [...types.entries()]
    .map(([code, t]) => {
      const info = errorTypeInfo(code)
      return {
        code,
        category: info.category,
        label: info.label,
        hint: info.hint,
        source: info.source,
        count: t.count,
        students: t.users.size,
        lastAt: t.lastAt.toISOString(),
        topDevice: mostCommon(t.devices),
      }
    })
    .sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt))

  const byDay: Array<{ date: string; count: number }> = []
  for (let i = params.days - 1; i >= 0; i--) {
    const key = fortalezaDateKey(new Date(range.to.getTime() - i * 24 * 60 * 60 * 1000))
    byDay.push({ date: key, count: days.get(key) ?? 0 })
  }

  const topStudents: StudentSummary[] = [...students.entries()]
    .map(([userId, s]) => {
      const topCode = mostCommon(s.codes) ?? ''
      return {
        userId,
        name: s.name,
        email: s.email,
        count: s.count,
        topCode,
        topLabel: errorTypeInfo(topCode).label,
      }
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 10)

  const recent: RecentError[] = filtered
    .slice()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, RECENT_LIMIT)
    .map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      code: row.code,
      category: categoryOf(row.code),
      label: errorTypeInfo(row.code).label,
      message: row.message,
      details: row.details,
      httpStatus: row.httpStatus,
      source: row.source,
      device: describeDevice(row.userAgent),
      machineName: row.machineId ? (machineNames.get(row.machineId) ?? null) : null,
      student: row.user
        ? {
            id: row.user.id,
            name: row.user.name || row.user.email,
            email: row.user.email,
            registrationNumber: row.user.registrationNumber,
          }
        : null,
    }))

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString(), days: params.days },
    total: filtered.length,
    students: allUsers.size,
    byCategory,
    byType,
    byDay,
    topStudents,
    recent,
  }
}
