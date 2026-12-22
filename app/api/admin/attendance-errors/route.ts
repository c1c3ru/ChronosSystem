import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildErrorDashboard, parseDashboardParams } from '@/lib/attendance-error-summary'

export const dynamic = 'force-dynamic'

/** Teto de ocorrências lidas por consulta. */
const MAX_ROWS = 10_000

/**
 * GET /api/admin/attendance-errors — painel de falhas ao registrar ponto.
 * Query: days (1 | 7 | 30 | 90, padrão 7), category, code.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session || !['ADMIN', 'SUPERVISOR'].includes(session.user?.role)) {
      return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
    }

    const params = parseDashboardParams(request.nextUrl.searchParams)
    const to = new Date()
    const from = new Date(to.getTime() - params.days * 24 * 60 * 60 * 1000)

    const rows = await prisma.attendanceError.findMany({
      where: { createdAt: { gte: from, lte: to } },
      select: {
        id: true,
        createdAt: true,
        code: true,
        category: true,
        source: true,
        message: true,
        httpStatus: true,
        machineId: true,
        userAgent: true,
        details: true,
        user: { select: { id: true, name: true, email: true, registrationNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_ROWS,
    })

    const machineIds = [...new Set(rows.map((r) => r.machineId).filter(Boolean))] as string[]
    const machines = machineIds.length
      ? await prisma.machine.findMany({
          where: { id: { in: machineIds } },
          select: { id: true, name: true },
        })
      : []
    const machineNames = new Map(machines.map((m) => [m.id, m.name]))

    const dashboard = buildErrorDashboard(rows, params, { from, to }, machineNames)
    return NextResponse.json({ ...dashboard, truncated: rows.length >= MAX_ROWS })
  } catch (error) {
    console.error('Erro ao montar painel de erros de ponto:', error)
    return NextResponse.json({ error: 'Não foi possível carregar os erros.' }, { status: 500 })
  }
}
