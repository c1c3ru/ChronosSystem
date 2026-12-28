/**
 * Junta no Supabase (destino) o que foi gravado no Prisma (origem) desde
 * 22/12/2026. Sem --apply, só simula. A origem nunca é alterada.
 *
 *   SOURCE_DATABASE_URL=... TARGET_DATABASE_URL=... \
 *     npx tsx scripts/merge/run.ts relatorio.md [--apply]
 *
 * O relatório tem nomes de alunos: não o publique nem o imprima no Actions.
 */
import { writeFileSync } from 'node:fs'
import { Prisma, PrismaClient } from '@prisma/client'
import { toLibpqUrl } from '../backup/lib.mjs'
import { type MergePlan, planMerge, type Snapshot } from './plan'

const [reportPath, ...flags] = process.argv.slice(2)
const apply = flags.includes('--apply')

type Reader = Prisma.TransactionClient

async function load(db: Reader): Promise<Snapshot> {
  return {
    users: await db.user.findMany(),
    accounts: await db.account.findMany(),
    machines: await db.machine.findMany(),
    attendanceRecords: await db.attendanceRecord.findMany({ orderBy: { timestamp: 'asc' } }),
    attendanceErrors: await db.attendanceError.findMany(),
    auditLogs: await db.auditLog.findMany(),
    justifications: await db.justification.findMany(),
    formDrafts: await db.formDraft.findMany(),
    pushSubscriptions: await db.pushSubscription.findMany(),
    holidays: await db.holiday.findMany(),
  }
}

async function write(db: Reader, { insert, balances, remapped }: MergePlan) {
  await db.user.createMany({
    data: insert.users.map((user) => ({
      ...user,
      weeklySchedule: user.weeklySchedule ?? Prisma.DbNull,
    })),
  })
  await db.account.createMany({ data: insert.accounts })
  await db.machine.createMany({ data: insert.machines })
  await db.attendanceRecord.createMany({ data: insert.attendanceRecords })
  await db.attendanceError.createMany({ data: insert.attendanceErrors })
  await db.auditLog.createMany({ data: insert.auditLogs })
  await db.justification.createMany({ data: insert.justifications })
  await db.formDraft.createMany({ data: insert.formDrafts })
  await db.pushSubscription.createMany({ data: insert.pushSubscriptions })
  await db.holiday.createMany({ data: insert.holidays })
  // O hash de cada ponto foi assinado com os ids do Prisma. Guardá-los permite
  // conferir a assinatura original depois que o ponto passou para o id antigo.
  await db.auditLog.createMany({
    data: remapped.map(({ userId, ...ids }) => ({
      userId,
      action: 'ATTENDANCE_MERGED',
      resource: `AttendanceRecord:${ids.recordId}`,
      details: JSON.stringify(ids),
    })),
  })
  // O saldo da semana soma os dias já gravados: apagar antes evita contar dobrado.
  for (const { userId, day } of balances) {
    await db.hourBalance.deleteMany({
      where: {
        userId,
        date: { gte: new Date(`${day}T00:00:00.000Z`), lte: new Date(`${day}T23:59:59.999Z`) },
      },
    })
  }
}

function report(plan: MergePlan, target: Snapshot, done: boolean) {
  const rows = (Object.keys(plan.insert) as (keyof Snapshot)[]).map(
    (table) =>
      `| ${table} | ${target[table].length} | ${plan.insert[table].length} | ${target[table].length + plan.insert[table].length} |`
  )
  return [
    done ? '# Junção gravada no Supabase' : '# Simulação da junção (nada foi gravado)',
    '',
    '| Tabela | Antes | Entram | Depois |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    `Dias com saldo de horas a recalcular: ${plan.balances.length}`,
    '',
    '## Para conferir',
    '',
    ...(plan.review.length > 0 ? plan.review.map((line) => `- ${line}`) : ['Nada a conferir.']),
    '',
  ].join('\n')
}

async function main() {
  const { SOURCE_DATABASE_URL, TARGET_DATABASE_URL } = process.env
  if (!reportPath || !SOURCE_DATABASE_URL || !TARGET_DATABASE_URL) {
    throw new Error('Informe o relatório, SOURCE_DATABASE_URL e TARGET_DATABASE_URL.')
  }
  // Os mesmos segredos do backup, colados à mão: mesma limpeza.
  const sourceUrl = toLibpqUrl(SOURCE_DATABASE_URL)
  const targetUrl = toLibpqUrl(TARGET_DATABASE_URL)
  const place = (url: string) => new URL(url).host + new URL(url).pathname
  if (place(sourceUrl) === place(targetUrl)) throw new Error('Origem e destino são o mesmo banco.')

  const sourceDb = new PrismaClient({ datasources: { db: { url: sourceUrl } } })
  const targetDb = new PrismaClient({ datasources: { db: { url: targetUrl } } })
  const options = {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    maxWait: 30_000,
    timeout: 300_000,
  }
  try {
    const source = await sourceDb.$transaction(load, options)
    const { plan, target } = await targetDb.$transaction(async (db) => {
      const target = await load(db)
      const plan = planMerge(source, target)
      if (apply) await write(db, plan)
      return { plan, target }
    }, options)

    if (apply) {
      // A calculadora de saldo do app usa o cliente global, ligado a DATABASE_URL.
      process.env.DATABASE_URL = targetUrl
      const { updateHourBalance } = await import('../../lib/hour-calculator')
      const { prisma } = await import('../../lib/prisma')
      for (const { userId, day } of plan.balances) {
        await updateHourBalance(userId, new Date(`${day}T12:00:00.000Z`))
      }
      await prisma.$disconnect()
    }
    writeFileSync(reportPath, report(plan, target, apply), { mode: 0o600 })
  } finally {
    await Promise.all([sourceDb.$disconnect(), targetDb.$disconnect()])
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
