/**
 * Envia ao servidor uma falha de registro de ponto que só o navegador vê
 * (câmera, leitura do QR, rede). Nunca lança e não bloqueia a tela.
 *
 * - O mesmo código é enviado no máximo uma vez a cada 30 s por aba.
 * - Se o envio falhar (ex.: sem internet), a ocorrência fica guardada no
 *   aparelho e é enviada por `flushPendingAttendanceErrors` na próxima vez
 *   que a tela do aluno abrir com conexão.
 */

import type { AttendanceErrorCode } from '@/lib/attendance-errors'

const THROTTLE_MS = 30 * 1000
const PENDING_KEY = 'chronos:pending-attendance-errors'
const MAX_PENDING = 10
const lastSent = new Map<string, number>()

interface PendingError {
  code: AttendanceErrorCode
  message: string
  details?: string
  occurredAt: string
}

function readPending(): PendingError[] {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function writePending(list: PendingError[]): void {
  try {
    if (list.length === 0) window.localStorage.removeItem(PENDING_KEY)
    else window.localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-MAX_PENDING)))
  } catch {
    // Armazenamento bloqueado (aba anônima): a ocorrência se perde.
  }
}

async function send(code: AttendanceErrorCode, message: string, details?: string) {
  const res = await fetch('/api/attendance/errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      message: message.slice(0, 500),
      details: details?.slice(0, 1000),
    }),
    keepalive: true,
  })
  // 4xx não adianta repetir; só falha de servidor vale nova tentativa.
  return res.status < 500
}

export function reportAttendanceError(
  code: AttendanceErrorCode,
  message: string,
  details?: string
): void {
  if (typeof window === 'undefined') return
  const now = Date.now()
  const last = lastSent.get(code)
  if (last && now - last < THROTTLE_MS) return
  lastSent.set(code, now)

  const occurredAt = new Date(now).toISOString()
  const keepForLater = () =>
    writePending([...readPending(), { code, message, details, occurredAt }])

  try {
    send(code, message, details)
      .then((ok) => {
        if (!ok) keepForLater()
      })
      .catch(keepForLater)
  } catch {
    keepForLater()
  }
}

/** Envia as ocorrências que ficaram guardadas por falta de conexão. */
export async function flushPendingAttendanceErrors(): Promise<void> {
  if (typeof window === 'undefined') return
  const pending = readPending()
  if (pending.length === 0) return
  writePending([])
  const failed: PendingError[] = []
  for (const item of pending) {
    const note = `Ocorreu em ${item.occurredAt} e foi enviado depois, quando a conexão voltou.`
    try {
      const ok = await send(item.code, item.message, [item.details, note].filter(Boolean).join(' '))
      if (!ok) failed.push(item)
    } catch {
      failed.push(item)
    }
  }
  if (failed.length > 0) writePending([...failed, ...readPending()])
}

/** Só para testes. */
export function resetAttendanceErrorThrottle(): void {
  lastSent.clear()
}
