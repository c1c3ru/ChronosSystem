/**
 * @jest-environment node
 */
import { prisma } from '@/lib/prisma'

jest.mock('@/lib/prisma', () => ({
  prisma: { attendanceError: { findFirst: jest.fn(), create: jest.fn() } },
}))
jest.mock('@/lib/logger', () => ({ apiLogger: { error: jest.fn() } }))

import { logAttendanceError } from '@/lib/attendance-error-log'

const findFirst = prisma.attendanceError.findFirst as jest.Mock
const create = prisma.attendanceError.create as jest.Mock

describe('logAttendanceError', () => {
  beforeEach(() => jest.clearAllMocks())

  it('grava com categoria e origem do catálogo e corta textos longos', async () => {
    findFirst.mockResolvedValue(null)
    create.mockResolvedValue({})
    const ok = await logAttendanceError({
      code: 'QR_REPLAY_DETECTED',
      message: 'x'.repeat(900),
      userId: 'u1',
      httpStatus: 400,
      machineId: 'm1',
      userAgent: 'UA',
    })
    expect(ok).toBe(true)
    const data = create.mock.calls[0][0].data
    expect(data).toMatchObject({
      code: 'QR_REPLAY_DETECTED',
      category: 'QR_CODE',
      source: 'SERVER',
      userId: 'u1',
      httpStatus: 400,
      machineId: 'm1',
      userAgent: 'UA',
    })
    expect(data.message).toHaveLength(500)
  })

  it('ignora a mesma falha do mesmo aluno repetida em 30 s', async () => {
    findFirst.mockResolvedValue({ id: 'old' })
    expect(await logAttendanceError({ code: 'DUPLICATE_RECORD', message: 'm', userId: 'u1' })).toBe(
      false
    )
    expect(create).not.toHaveBeenCalled()
  })

  it('não quebra a resposta ao aluno se o banco falhar', async () => {
    findFirst.mockRejectedValue(new Error('db fora'))
    await expect(
      logAttendanceError({ code: 'INTERNAL_ERROR', message: 'm', userId: 'u1' })
    ).resolves.toBe(false)
  })

  it('sem aluno (sessão expirada) grava sem checar repetição', async () => {
    create.mockResolvedValue({})
    await logAttendanceError({ code: 'UNAUTHORIZED', message: 'Não autenticado' })
    expect(findFirst).not.toHaveBeenCalled()
    expect(create.mock.calls[0][0].data).toMatchObject({ userId: null, category: 'SESSION' })
  })
})
