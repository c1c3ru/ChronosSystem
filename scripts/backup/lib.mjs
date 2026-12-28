// Regras do backup que não dependem de rede nem de banco (testadas em
// __tests__/scripts/backup-lib.test.ts). Sem dependências de propósito: o
// workflow roda com segredos de produção e não precisa de `npm ci`.

// Parâmetros de URL que a libpq (pg_dump/psql) entende. Os demais (pgbouncer,
// connection_limit, schema, pool...) são do Prisma, e a libpq recusa a conexão
// quando os encontra.
const LIBPQ_PARAMS = new Set([
  'sslmode',
  'sslrootcert',
  'options',
  'application_name',
  'connect_timeout',
])

/** Tabelas em que sumir linha significa perda de dado, não limpeza de rotina. */
export const PROTECTED_TABLES = [
  'User',
  'Machine',
  'AttendanceRecord',
  'Justification',
  'HourBalance',
  'MonthlyBalance',
  'FormDraft',
  'AuditLog',
]

const MAX_DROP_RATIO = 0.1

export function toLibpqUrl(raw) {
  const value = raw.trim()
  if (!/^postgres(ql)?:\/\//.test(value)) {
    throw new Error('A conexão do banco precisa começar com postgres:// ou postgresql://')
  }
  const url = new URL(value)
  for (const name of [...url.searchParams.keys()]) {
    if (!LIBPQ_PARAMS.has(name)) url.searchParams.delete(name)
  }
  return url.toString()
}

/** Provedor do banco (ex.: "supabase.com"), sem expor o endereço completo. */
export function databaseProvider(raw) {
  return new URL(raw.trim()).hostname.split('.').slice(-2).join('.')
}

/**
 * Compara as contagens com as do backup anterior. Devolve a lista de alertas
 * (vazia = tudo certo): banco trocado, tabela que sumiu ou queda acima de 10%.
 */
export function findDataLoss(previous, current) {
  if (!previous) return []
  const alerts = []
  if (previous.provider !== current.provider) {
    alerts.push(
      `O banco de produção mudou de provedor: ${previous.provider} -> ${current.provider}.`
    )
  }
  for (const table of PROTECTED_TABLES) {
    const before = previous.counts[table]
    const now = current.counts[table]
    if (before === undefined || before === 0) continue
    if (now === undefined) {
      alerts.push(`A tabela ${table} (${before} linhas) não existe mais.`)
    } else if ((before - now) / before > MAX_DROP_RATIO) {
      alerts.push(`${table} caiu de ${before} para ${now} linhas.`)
    }
  }
  return alerts
}

/**
 * Confere a restauração: cada tabela restaurada precisa ficar entre a contagem
 * de antes e a de depois do dump (o sistema continua gravando enquanto roda).
 */
export function findRestoreMismatch(before, after, restored) {
  const problems = []
  for (const table of Object.keys(before)) {
    const low = Math.min(before[table], after[table] ?? 0)
    const high = Math.max(before[table], after[table] ?? 0)
    const got = restored[table]
    if (got === undefined) problems.push(`${table}: não foi restaurada`)
    else if (got < low || got > high) {
      problems.push(`${table}: ${got} linhas restauradas, esperado de ${low} a ${high}`)
    }
  }
  return problems
}

/**
 * Tags (backup-AAAAMMDD-HHMMSS) que já podem ser apagadas: mantém as `daily`
 * mais recentes e a primeira de cada um dos `monthly` meses mais recentes.
 * Tags fora do padrão nunca são apagadas.
 */
export function selectExpired(tags, { daily = 30, monthly = 12 } = {}) {
  const backups = tags.filter((tag) => /^backup-\d{8}-\d{6}$/.test(tag)).sort()
  const keep = new Set(backups.slice(-daily))
  const firstOfMonth = new Map()
  for (const tag of backups) {
    const month = tag.slice(7, 13)
    if (!firstOfMonth.has(month)) firstOfMonth.set(month, tag)
  }
  for (const tag of [...firstOfMonth.values()].slice(-monthly)) keep.add(tag)
  return backups.filter((tag) => !keep.has(tag))
}
