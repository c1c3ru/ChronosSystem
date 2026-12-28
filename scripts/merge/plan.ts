/**
 * Regras para juntar no Supabase o que foi gravado no Prisma entre a troca
 * acidental de banco (22/12/2026) e a volta. Função pura: recebe o conteúdo dos
 * dois bancos e devolve o que inserir no destino. Nada do destino é alterado ou
 * apagado, e rodar de novo sobre o resultado não insere nada.
 */
import type {
  Account,
  AttendanceError,
  AttendanceRecord,
  AuditLog,
  FormDraft,
  Holiday,
  Justification,
  Machine,
  PushSubscription,
  User,
} from '@prisma/client'

/** O Prisma entrou no ar às 17:49 UTC; antes disso nada nele é da produção. */
export const CUTOFF_UTC = new Date('2026-12-22T17:45:00Z')
/** AttendanceRecord.timestamp guarda o relógio de Fortaleza como se fosse UTC. */
export const CUTOFF_ATTENDANCE = new Date('2026-12-22T14:45:00Z')

export interface Snapshot {
  users: User[]
  accounts: Account[]
  machines: Machine[]
  attendanceRecords: AttendanceRecord[]
  attendanceErrors: AttendanceError[]
  auditLogs: AuditLog[]
  justifications: Justification[]
  formDrafts: FormDraft[]
  pushSubscriptions: PushSubscription[]
  holidays: Holiday[]
}

export interface MergePlan {
  insert: Snapshot
  /** Dias (de quem) cujo saldo precisa ser recalculado no destino. */
  balances: { userId: string; day: string }[]
  /** Pontos que mudaram de aluno/máquina: o hash original só confere com os ids antigos. */
  remapped: {
    recordId: string
    userId: string
    originalUserId: string
    originalMachineId: string
  }[]
  review: string[]
}

const PROFILE_FIELDS = [
  'role',
  'isActive',
  'department',
  'phone',
  'registrationNumber',
  'contractType',
  'weeklyHours',
  'dailyHours',
  'contractStartDate',
  'contractEndDate',
  'shift',
  'shiftStartTime',
  'shiftEndTime',
  'workingDaysPerWeek',
  'weeklySchedule',
] as const satisfies readonly (keyof User)[]

const normalize = (value: string | null) => (value ?? '').trim().toLowerCase()
const dayOf = (date: Date) => date.toISOString().slice(0, 10)
const missingById = <T extends { id: string }>(source: T[], target: T[]) => {
  const ids = new Set(target.map((row) => row.id))
  return source.filter((row) => !ids.has(row.id))
}

export function planMerge(source: Snapshot, target: Snapshot): MergePlan {
  const review: string[] = []
  const isNew = (date: Date) => date >= CUTOFF_UTC

  const records = missingById(source.attendanceRecords, target.attendanceRecords)
  const newRecords = records.filter((r) => r.timestamp >= CUTOFF_ATTENDANCE)
  const missingJustifications = missingById(source.justifications, target.justifications)
  const justifications = missingJustifications.filter((j) => isNew(j.createdAt))
  const oldJustifications = missingJustifications.length - justifications.length
  if (oldJustifications > 0) {
    review.push(
      `${oldJustifications} justificativa(s) do Prisma anteriores à troca, fora do Supabase, não trazidas`
    )
  }
  const auditLogs = missingById(source.auditLogs, target.auditLogs).filter((a) =>
    isNew(a.timestamp)
  )
  const attendanceErrors = missingById(source.attendanceErrors, target.attendanceErrors).filter(
    (e) => isNew(e.createdAt)
  )
  const drafts = source.formDrafts.filter((d) => isNew(d.updatedAt))
  const subscriptions = source.pushSubscriptions.filter((p) => isNew(p.createdAt))

  // --- Pessoas: pelo e-mail; pelo id só se o e-mail foi trocado depois.
  const targetByEmail = new Map<string, User>()
  for (const user of target.users) {
    const email = normalize(user.email)
    if (targetByEmail.has(email)) {
      throw new Error('O destino tem dois usuários com o mesmo e-mail; resolva antes de juntar.')
    }
    targetByEmail.set(email, user)
  }
  const targetById = new Map(target.users.map((u) => [u.id, u]))
  const referenced = new Set<string | null>([
    ...[
      ...newRecords,
      ...justifications,
      ...auditLogs,
      ...attendanceErrors,
      ...drafts,
      ...subscriptions,
    ].map((row) => row.userId),
    ...justifications.map((j) => j.reviewedBy),
  ])
  const userIds = new Map<string, string>()
  const users: User[] = []
  for (const user of source.users) {
    const match = targetByEmail.get(normalize(user.email)) ?? targetById.get(user.id)
    if (match) {
      userIds.set(user.id, match.id)
      const changed = PROFILE_FIELDS.filter(
        (field) => JSON.stringify(user[field]) !== JSON.stringify(match[field])
      )
      if (changed.length > 0) {
        review.push(
          `Perfil diferente (mantido o do Supabase): ${match.name}: ${changed.join(', ')}`
        )
      }
      continue
    }
    if (!isNew(user.createdAt) && !referenced.has(user.id)) {
      review.push(`Usuário antigo que só existe no Prisma, não trazido: ${user.name}`)
      continue
    }
    const twin = target.users.find(
      (other) =>
        (normalize(user.name) && normalize(other.name) === normalize(user.name)) ||
        (normalize(user.registrationNumber) &&
          normalize(other.registrationNumber) === normalize(user.registrationNumber))
    )
    review.push(
      twin
        ? `Possível cadastro repetido com outro e-mail (entra como usuário novo): ${user.name}`
        : `Usuário novo: ${user.name}`
    )
    userIds.set(user.id, user.id)
    users.push(user)
  }
  const nameOf = new Map([...target.users, ...users].map((u) => [u.id, u.name ?? u.id]))
  const mapUser = (id: string) => {
    const mapped = userIds.get(id)
    if (!mapped) throw new Error(`Registro aponta para um usuário inexistente na origem: ${id}`)
    return mapped
  }

  // --- Máquinas: pelo id; senão por nome e local; senão entram como novas.
  const machines: Machine[] = []
  const machineIds = new Map<string, string>()
  for (const machine of source.machines) {
    const match =
      target.machines.find((m) => m.id === machine.id) ??
      target.machines.find(
        (m) =>
          normalize(m.name) === normalize(machine.name) &&
          normalize(m.location) === normalize(machine.location)
      )
    machineIds.set(machine.id, match?.id ?? machine.id)
    if (match && match.id !== machine.id) {
      review.push(`Máquina com outro código no Prisma, ligada pelo nome: ${machine.name}`)
    }
    if (!match && newRecords.some((r) => r.machineId === machine.id)) {
      review.push(`Máquina nova: ${machine.name}`)
      machines.push(machine)
    }
  }

  // --- Pontos
  const pointKey = (r: Pick<AttendanceRecord, 'userId' | 'type' | 'timestamp'>) =>
    `${r.userId}|${r.type}|${r.timestamp.getTime()}`
  const existingPoints = new Set(target.attendanceRecords.map(pointKey))
  const attendanceRecords: AttendanceRecord[] = []
  const remapped: MergePlan['remapped'] = []
  for (const record of newRecords) {
    const merged = {
      ...record,
      userId: mapUser(record.userId),
      machineId: machineIds.get(record.machineId) ?? record.machineId,
    }
    if (existingPoints.has(pointKey(merged))) continue
    attendanceRecords.push(merged)
    if (merged.userId !== record.userId || merged.machineId !== record.machineId) {
      remapped.push({
        recordId: record.id,
        userId: merged.userId,
        originalUserId: record.userId,
        originalMachineId: record.machineId,
      })
    }
  }
  const oldRecords = records.length - newRecords.length
  if (oldRecords > 0) {
    review.push(
      `${oldRecords} ponto(s) do Prisma anteriores à troca, fora do Supabase, não trazidos`
    )
  }
  for (const id of new Set(attendanceRecords.map((r) => r.userId))) {
    if (targetById.get(id)?.isActive === false) {
      review.push(`Aluno inativo no Supabase com pontos novos: ${nameOf.get(id)}`)
    }
  }

  // Saldo: todo dia com ponto depois da troca, mesmo os já trazidos, para que
  // uma execução interrompida entre os pontos e os saldos se corrija na próxima.
  const mergedRecords = [...target.attendanceRecords, ...attendanceRecords]
  const balances = [
    ...new Set(
      source.attendanceRecords
        .filter((r) => r.timestamp >= CUTOFF_ATTENDANCE)
        .map((r) => `${mapUser(r.userId)}|${dayOf(r.timestamp)}`)
    ),
  ]
    .sort()
    .map((key) => ({ userId: key.split('|')[0], day: key.split('|')[1] }))

  // Quem entrou antes da troca e saiu depois ficou com duas entradas seguidas:
  // o Prisma não conhecia a primeira.
  for (const { userId, day } of balances) {
    const types = mergedRecords
      .filter((r) => r.userId === userId && dayOf(r.timestamp) === day)
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())
      .map((r) => r.type)
    if (types.some((type, i) => type !== (i % 2 === 0 ? 'ENTRY' : 'EXIT'))) {
      review.push(`Entradas e saídas fora de ordem em ${day}: ${nameOf.get(userId)}`)
    }
  }

  // --- Demais dados
  const targetJustifications = new Map(target.justifications.map((j) => [j.id, j]))
  const reviewed = source.justifications.filter((j) => {
    const match = targetJustifications.get(j.id)
    return match && isNew(j.updatedAt) && match.status !== j.status
  })
  if (reviewed.length > 0) {
    review.push(
      `${reviewed.length} justificativa(s) antiga(s) avaliada(s) no Prisma, não alteradas`
    )
  }

  const draftKey = (d: { userId: string; formType: string }) => `${d.userId}|${d.formType}`
  const targetDrafts = new Map(target.formDrafts.map((d) => [draftKey(d), d]))
  const formDrafts: FormDraft[] = []
  for (const draft of drafts) {
    const merged = { ...draft, userId: mapUser(draft.userId) }
    const match = targetDrafts.get(draftKey(merged))
    if (!match) formDrafts.push(merged)
    else if (match.formData !== merged.formData) {
      review.push(
        `Formulário ${draft.formType} diferente (mantido o do Supabase): ${nameOf.get(merged.userId)}`
      )
    }
  }

  const accountKey = (a: Account) => `${a.provider}|${a.providerAccountId}`
  const targetAccounts = new Set(target.accounts.map(accountKey))
  const endpoints = new Set(target.pushSubscriptions.map((p) => p.endpoint))
  const holidays = new Set(target.holidays.map((h) => h.date.getTime()))

  return {
    insert: {
      users,
      machines,
      attendanceRecords,
      accounts: source.accounts
        .filter((a) => userIds.has(a.userId) && !targetAccounts.has(accountKey(a)))
        .map((a) => ({ ...a, userId: mapUser(a.userId) })),
      attendanceErrors: attendanceErrors.map((e) => ({
        ...e,
        userId: e.userId && mapUser(e.userId),
        machineId: e.machineId && (machineIds.get(e.machineId) ?? e.machineId),
      })),
      auditLogs: auditLogs.map((a) => ({ ...a, userId: a.userId && mapUser(a.userId) })),
      justifications: justifications.map((j) => ({
        ...j,
        userId: mapUser(j.userId),
        reviewedBy: j.reviewedBy && mapUser(j.reviewedBy),
      })),
      formDrafts,
      pushSubscriptions: subscriptions
        .filter((p) => !endpoints.has(p.endpoint))
        .map((p) => ({ ...p, userId: mapUser(p.userId) })),
      holidays: source.holidays.filter(
        (h) => isNew(h.createdAt) && !holidays.has(h.date.getTime())
      ),
    },
    balances,
    remapped,
    review,
  }
}
