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

/**
 * Prepara a conexão para o pg_dump/psql. Tolera o que costuma acontecer ao colar
 * a conexão à mão: espaços, aspas, colchetes do modelo do Supabase em volta da
 * senha e senha com caractere especial sem codificar (#, /, ?, @).
 * As mensagens de erro nunca incluem o valor: os logs são públicos.
 */
export function toLibpqUrl(raw) {
  const value = raw.replace(/\s+/g, '').replace(/^["'`]+|["'`]+$/g, '')
  const parts = value.match(/^(postgres(?:ql)?):\/\/([^:@/]+):(.*)@([^@]+)$/)
  if (!parts) {
    throw new Error(
      'Conexão do banco fora do formato postgresql://usuario:senha@servidor:porta/banco'
    )
  }
  const [, scheme, user, rawPassword, rest] = parts
  const password = rawPassword.replace(/^\[(.*)\]$/, '$1')
  if (/^YOUR-PASSWORD$/i.test(password)) {
    throw new Error('A conexão ainda tem o texto YOUR-PASSWORD no lugar da senha do banco.')
  }
  const alreadyEncoded = /^(?:[A-Za-z0-9\-._~!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$/.test(password)
  const encoded = alreadyEncoded ? password : encodeURIComponent(password)

  let url
  try {
    url = new URL(`${scheme}://${user}:${encoded}@${rest}`)
  } catch {
    throw new Error('O servidor ou a porta da conexão do banco é inválido.')
  }
  if (/^db\.[^.]+\.supabase\.co$/.test(url.hostname)) {
    throw new Error(
      'Esta é a "Direct connection" do Supabase, que só funciona por IPv6. Use a "Session pooler".'
    )
  }
  // Mesmo servidor, outra porta: 6543 é o modo "transaction", que o pg_dump não suporta.
  if (url.hostname.endsWith('.pooler.supabase.com') && url.port === '6543') url.port = '5432'
  // No Prisma Postgres, "pooled." é o mesmo banco atrás de um pooler.
  if (url.hostname === 'pooled.db.prisma.io') url.hostname = 'db.prisma.io'
  for (const name of [...url.searchParams.keys()]) {
    if (!LIBPQ_PARAMS.has(name)) url.searchParams.delete(name)
  }
  return url.toString()
}

/** Provedor do banco (ex.: "supabase.com"), sem expor o endereço completo. */
export function databaseProvider(raw) {
  return new URL(toLibpqUrl(raw)).hostname.split('.').slice(-2).join('.')
}

/**
 * Diz se duas conexões levam ao mesmo banco: mesmo provedor e, no Supabase, mesmo
 * projeto (o pooler o identifica no usuário, "postgres.<projeto>"). Dois bancos do
 * Prisma não são distinguidos, porque lá o usuário muda a cada credencial.
 */
export function isSameDatabase(a, b) {
  const identity = (raw) => {
    const provider = databaseProvider(raw)
    if (provider !== 'supabase.com') return provider
    return `${provider}/${new URL(toLibpqUrl(raw)).username.split('.')[1]}`
  }
  return identity(a) === identity(b)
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
