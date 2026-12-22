/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { prisma } from '@/lib/prisma'
import { logAttendanceError } from '@/lib/attendance-error-log'

jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/attendance-error-log', () => ({ logAttendanceError: jest.fn() }))
jest.mock('@/lib/prisma', () => ({
  prisma: {
    attendanceError: { findMany: jest.fn() },
    machine: { findMany: jest.fn() },
  },
}))

import { POST } from '@/app/api/attendance/errors/route'
import { GET } from '@/app/api/admin/attendance-errors/route'

const session = getServerSession as jest.Mock
const log = logAttendanceError as jest.Mock

function post(body: unknown) {
  return new NextRequest('http://localhost/api/attendance/errors', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'user-agent': 'TestUA' },
  })
}

describe('POST /api/attendance/errors', () => {
  beforeEach(() => jest.clearAllMocks())

  it('exige login', async () => {
    session.mockResolvedValue(null)
    expect((await POST(post({ code: 'NETWORK_ERROR', message: 'x' }))).status).toBe(401)
    expect(log).not.toHaveBeenCalled()
  })

  it('grava falhas do navegador com o aluno e o aparelho', async () => {
    session.mockResolvedValue({ user: { id: 'u1', role: 'EMPLOYEE' } })
    log.mockResolvedValue(true)
    const res = await POST(
      post({ code: 'CAMERA_PERMISSION_DENIED', message: 'negou', details: 'NotAllowedError' })
    )
    expect(res.status).toBe(200)
    expect(log).toHaveBeenCalledWith({
      code: 'CAMERA_PERMISSION_DENIED',
      message: 'negou',
      details: 'NotAllowedError',
      userId: 'u1',
      userAgent: 'TestUA',
    })
  })

  it('recusa códigos que só o servidor pode gravar', async () => {
    session.mockResolvedValue({ user: { id: 'u1', role: 'EMPLOYEE' } })
    expect((await POST(post({ code: 'INTERNAL_ERROR', message: 'x' }))).status).toBe(400)
    expect((await POST(post({ code: 'INVENTADO', message: 'x' }))).status).toBe(400)
    expect(log).not.toHaveBeenCalled()
  })
})

describe('GET /api/admin/attendance-errors', () => {
  beforeEach(() => jest.clearAllMocks())

  it('é restrito a admin e supervisor', async () => {
    session.mockResolvedValue({ user: { id: 'u1', role: 'EMPLOYEE' } })
    const res = await GET(new NextRequest('http://localhost/api/admin/attendance-errors'))
    expect(res.status).toBe(401)
    expect(prisma.attendanceError.findMany).not.toHaveBeenCalled()
  })

  it('monta o painel com o nome das máquinas', async () => {
    session.mockResolvedValue({ user: { id: 'a', role: 'ADMIN' } })
    ;(prisma.attendanceError.findMany as jest.Mock).mockResolvedValue([
      {
        id: 'e1',
        createdAt: new Date(),
        code: 'MACHINE_INACTIVE',
        category: 'QR_CODE',
        source: 'SERVER',
        message: 'Máquina inativa',
        httpStatus: 400,
        machineId: 'm1',
        userAgent: null,
        details: null,
        user: { id: 'u1', name: 'Ana', email: 'ana@x.com', registrationNumber: null },
      },
    ])
    ;(prisma.machine.findMany as jest.Mock).mockResolvedValue([{ id: 'm1', name: 'Quiosque' }])
    const res = await GET(new NextRequest('http://localhost/api/admin/attendance-errors?days=30'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.range.days).toBe(30)
    expect(body.total).toBe(1)
    expect(body.recent[0]).toMatchObject({ machineName: 'Quiosque', label: 'Máquina inativa' })
    expect(body.truncated).toBe(false)
  })
})
