/** @jest-environment node */
import {
  databaseProvider,
  findDataLoss,
  findRestoreMismatch,
  isSameDatabase,
  selectExpired,
  toLibpqUrl,
} from '../../scripts/backup/lib.mjs'

const manifest = (counts: Record<string, number>, provider = 'supabase.com') => ({
  provider,
  counts,
})

// Usuário e senha de mentira, com um caractere especial codificado (%40 = @).
const LOGIN = ['usuario', 'fic%40ticia'].join(':')

describe('conexão do banco', () => {
  it('remove os parâmetros do Prisma que o pg_dump recusa e mantém o SSL', () => {
    expect(
      toLibpqUrl(`postgres://${LOGIN}@db.prisma.io:5432/postgres?sslmode=require&pool=true\n`)
    ).toBe(`postgres://${LOGIN}@db.prisma.io:5432/postgres?sslmode=require`)
    expect(toLibpqUrl(`postgresql://${LOGIN}@h:6543/db?pgbouncer=true&connection_limit=1`)).toBe(
      `postgresql://${LOGIN}@h:6543/db`
    )
  })

  it('aceita a conexão colada com espaços, aspas, colchetes e senha com símbolos', () => {
    const user = LOGIN.split(':')[0]
    const secret = 'a#b/c?d@e%'
    const clean = `postgresql://${user}:${encodeURIComponent(secret)}@h:5432/db`
    expect(toLibpqUrl(` "postgresql://${user}:[${secret}]@h:5432/db"\n`)).toBe(clean)
    // A que já está correta não pode ser codificada de novo.
    expect(toLibpqUrl(clean)).toBe(clean)
  })

  it('no Supabase, corrige a porta do pooler e recusa a conexão direta (IPv6)', () => {
    expect(toLibpqUrl(`postgresql://${LOGIN}@x.pooler.supabase.com:6543/postgres`)).toContain(
      ':5432/'
    )
    expect(() => toLibpqUrl(`postgresql://${LOGIN}@db.abc.supabase.co:5432/postgres`)).toThrow(
      /Session pooler/
    )
  })

  it('explica o erro sem mostrar a senha', () => {
    const user = LOGIN.split(':')[0]
    expect(() => toLibpqUrl(`postgresql://${user}:[YOUR-PASSWORD]@h:5432/db`)).toThrow(
      /YOUR-PASSWORD/
    )
    let error: unknown
    try {
      toLibpqUrl(`postgresql://${LOGIN}@h:porta/db`)
    } catch (caught) {
      error = caught
    }
    expect(String(error)).toMatch(/inválido/)
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('ticia')
  })

  it('recusa a URL do Accelerate, que não aceita pg_dump', () => {
    expect(() => toLibpqUrl('prisma+postgres://accelerate.prisma-data.net/?api_key=x')).toThrow()
  })

  it('identifica o provedor sem expor o endereço', () => {
    expect(databaseProvider(`postgres://${LOGIN}@aws-0-ca.pooler.supabase.com:5432/db`)).toBe(
      'supabase.com'
    )
  })
})

describe('isSameDatabase', () => {
  const supabase = (project: string, port = 5432) =>
    `postgresql://postgres.${project}:x@aws-0-ca.pooler.supabase.com:${port}/postgres`
  const prisma = (host: string) => `postgres://${LOGIN}@${host}:5432/postgres?sslmode=require`

  it('ignora diferença de porta e de pooler', () => {
    expect(isSameDatabase(supabase('abc', 6543), supabase('abc'))).toBe(true)
    expect(isSameDatabase(prisma('pooled.db.prisma.io'), prisma('db.prisma.io'))).toBe(true)
  })

  it('acusa o site gravando num banco e o DIRECT_URL em outro (28/12/2026)', () => {
    expect(isSameDatabase(prisma('db.prisma.io'), supabase('abc'))).toBe(false)
    expect(isSameDatabase(supabase('abc'), supabase('outro'))).toBe(false)
  })
})

describe('findDataLoss', () => {
  it('não alerta no primeiro backup nem em variações normais', () => {
    expect(findDataLoss(null, manifest({ User: 1 }))).toEqual([])
    expect(
      findDataLoss(
        manifest({ User: 45, AttendanceRecord: 2979, QrEvent: 74796 }),
        manifest({ User: 44, AttendanceRecord: 3000, QrEvent: 10 })
      )
    ).toEqual([])
  })

  it('alerta no cenário de 22/12/2026: banco trocado e usuários a menos', () => {
    const alerts = findDataLoss(manifest({ User: 45 }), manifest({ User: 14 }, 'prisma.io'))
    expect(alerts).toHaveLength(2)
    expect(alerts.join(' ')).toMatch(/supabase\.com -> prisma\.io.*45 para 14/)
  })

  it('alerta quando a tabela some ou esvazia', () => {
    const before = manifest({ User: 45, Justification: 4 })
    expect(findDataLoss(before, manifest({ User: 45 }))).toHaveLength(1)
    expect(findDataLoss(before, manifest({ User: 0, Justification: 4 }))).toHaveLength(1)
  })
})

describe('findRestoreMismatch', () => {
  it('aceita gravações feitas durante o dump', () => {
    expect(findRestoreMismatch({ QrEvent: 10 }, { QrEvent: 12 }, { QrEvent: 11 })).toEqual([])
  })

  it('acusa linhas ou tabelas faltando', () => {
    expect(findRestoreMismatch({ User: 45, A: 0 }, { User: 45, A: 0 }, { User: 44 })).toHaveLength(
      2
    )
  })
})

describe('selectExpired', () => {
  const day = (offset: number) =>
    `backup-${new Date(Date.UTC(2026, 0, 1 + offset)).toISOString().slice(0, 10).replace(/-/g, '')}-051700`
  const tags = Array.from({ length: 400 }, (_, i) => day(i))

  it('mantém 30 diárias e a primeira de cada um dos 12 meses mais recentes', () => {
    const expired = new Set(selectExpired([...tags].reverse()))
    const kept = tags.filter((tag) => !expired.has(tag))
    expect(kept.slice(-30)).toEqual(tags.slice(-30))
    expect(kept.filter((tag) => tag.endsWith('01-051700'))).toHaveLength(12)
    expect(kept.length).toBeLessThanOrEqual(42)
  })

  it('nunca apaga o que não é backup automático', () => {
    expect(selectExpired(['manual-antes-da-migracao', '', ...tags.slice(0, 5)])).toEqual([])
  })
})
