/**
 * Grava falhas de registro de ponto em `AttendanceError` (painel "Erros de
 * Ponto" do admin). Nunca lança: se a gravação falhar, o aluno continua
 * recebendo a resposta original e o erro vai só para o log.
 */

import { prisma } from '@/lib/prisma'
import { apiLogger } from '@/lib/logger'
import { categoryOf, errorTypeInfo, type AttendanceErrorCode } from '@/lib/attendance-errors'

/** Ocorrências iguais (mesmo aluno e código) dentro desta janela contam uma vez só. */
export const DEDUPE_WINDOW_MS = 30 * 1000

const MAX_MESSAGE = 500
const MAX_DETAILS = 1000
const MAX_USER_AGENT = 300

export interface AttendanceErrorInput {
  code: AttendanceErrorCode
  message: string
  userId?: string | null
  httpStatus?: number | null
  machineId?: string | null
  userAgent?: string | null
  details?: string | null
}

function clip(value: string | null | undefined, max: number): string | null {
  if (!value) return null
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

export async function logAttendanceError(input: AttendanceErrorInput): Promise<boolean> {
  try {
    if (input.userId) {
      const recent = await prisma.attendanceError.findFirst({
        where: {
          userId: input.userId,
          code: input.code,
          createdAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) },
        },
        select: { id: true },
      })
      if (recent) return false
    }

    await prisma.attendanceError.create({
      data: {
        code: input.code,
        category: categoryOf(input.code),
        source: errorTypeInfo(input.code).source,
        message: clip(input.message, MAX_MESSAGE) ?? input.code,
        userId: input.userId ?? null,
        httpStatus: input.httpStatus ?? null,
        machineId: input.machineId ?? null,
        userAgent: clip(input.userAgent, MAX_USER_AGENT),
        details: clip(input.details, MAX_DETAILS),
      },
    })
    return true
  } catch (error) {
    apiLogger.error('Falha ao gravar erro de registro de ponto', {
      code: input.code,
      error: error instanceof Error ? error.message : String(error),
    })
    return false
  }
}
