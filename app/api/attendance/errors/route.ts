import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { logAttendanceError } from '@/lib/attendance-error-log'
import { isClientErrorCode } from '@/lib/attendance-errors'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  code: z.string().refine(isClientErrorCode, 'Código de erro desconhecido'),
  message: z.string().min(1).max(500),
  details: z.string().max(1000).optional(),
})

/**
 * POST /api/attendance/errors — o celular do aluno informa uma falha que o
 * servidor não vê (câmera bloqueada, QR não lido, sem internet). Aceita só
 * códigos de origem CLIENT do catálogo; repetições em 30 s são ignoradas.
 */
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Dados inválidos' }, { status: 400 })
  }

  const { code, message, details } = parsed.data
  if (!isClientErrorCode(code)) {
    return NextResponse.json({ error: 'Código de erro desconhecido' }, { status: 400 })
  }

  const saved = await logAttendanceError({
    code,
    message,
    details,
    userId: session.user.id,
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ saved })
}
