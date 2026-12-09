/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { prisma } from '@/lib/prisma'
import { logAttendanceError } from '@/lib/attendance-error-log'
import { validateClientSecureQR } from '@/lib/qr-security'

jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/attendance-error-log', () => ({ logAttendanceError: jest.fn() }))
jest.mock('@/lib/qr-security', () => ({
  validateClientSecureQR: jest.fn(),
  generateRecordHash: jest.fn(() => 'hash'),
}))
jest.mock('@/lib/rate-limit', () => ({
  rateLimiters: { qrScanUser: jest.fn(async () => ({ success: true })) },
}))
jest.mock('@/lib/hour-calculator', () => ({ updateHourBalance: jest.fn() }))
jest.mock('@/lib/prisma', () => ({
  prisma: {
    machine: { findFirst: jest.fn() },
    qrEvent: { create: jest.fn() },
    attendanceRecord: { findFirst: jest.fn(), create: jest.fn() },
    justification: { findFirst: jest.fn() },
    auditLog: { create: jest.fn() },
  },
}))

import { POST } from '@/app/api/attendance/qr-unified/route'

const session = getServerSession as jest.Mock
const log = logAttendanceError as jest.Mock
const validate = validateClientSecureQR as jest.Mock

function scan(qrData = 'payload.nonce.sig') {
  return new NextRequest('http://localhost/api/attendance/qr-unified', {
    method: 'POST',
    body: JSON.stringify({ qrData }),
    headers: { 'user-agent': 'iPhone UA' },
  })
}

describe('POST /api/attendance/qr-unified grava as falhas no painel', () => {
  beforeEach(() => jest.clearAllMocks())

  it('sessão expirada', async () => {
    session.mockResolvedValue(null)
    const res = await POST(scan())
    expect(res.status).toBe(401)
    expect((await res.json()).code).toBe('UNAUTHORIZED')
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'UNAUTHORIZED', userId: null, httpStatus: 401 })
    )
  })

  it('QR inválido ou expirado, com o motivo técnico', async () => {
    session.mockResolvedValue({ user: { id: 'u1' } })
    validate.mockReturnValue({ isValid: false, error: 'QR code expirado' })
    const res = await POST(scan())
    expect(res.status).toBe(403)
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INSECURE_QR_FORMAT',
        userId: 'u1',
        details: 'QR code expirado',
        userAgent: 'iPhone UA',
      })
    )
  })

  it('QR já usado, com a máquina', async () => {
    session.mockResolvedValue({ user: { id: 'u1' } })
    validate.mockReturnValue({ isValid: true, payload: { machineId: 'm1', expiresIn: 30 } })
    ;(prisma.machine.findFirst as jest.Mock).mockResolvedValue({
      id: 'm1',
      name: 'Quiosque',
      isActive: true,
    })
    ;(prisma.qrEvent.create as jest.Mock).mockRejectedValue(new Error('P2002'))
    const res = await POST(scan())
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('QR_REPLAY_DETECTED')
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'QR_REPLAY_DETECTED', machineId: 'm1', httpStatus: 400 })
    )
  })

  it('erro inesperado vira INTERNAL_ERROR com a mensagem técnica', async () => {
    session.mockResolvedValue({ user: { id: 'u1' } })
    validate.mockImplementation(() => {
      throw new Error('boom')
    })
    const res = await POST(scan())
    expect(res.status).toBe(500)
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INTERNAL_ERROR', details: 'boom', userId: 'u1' })
    )
  })
})
