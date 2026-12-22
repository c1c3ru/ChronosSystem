import crypto from 'crypto'
import { qrLogger } from '@/lib/logger'

// Chave secreta para HMAC - OBRIGATÓRIA
const getSecret = () => {
  const secret = process.env.QR_SECRET
  if (!secret) {
    throw new Error('QR_SECRET environment variable is required')
  }
  return secret
}

/**
 * Chave antiga do QR_SECRET, mantida depois de uma troca (rotação).
 * `retiredAt` é o momento a partir do qual a chave deixou de ser usada.
 */
export interface RetiredQRSecret {
  secret: string
  retiredAt: number // epoch em ms
}

/**
 * Por quanto tempo um QR code assinado com uma chave aposentada ainda é aceito.
 * Cobre o QR do admin (5 min) e o tempo que o quiosque leva para buscar a
 * semente nova (ver KIOSK_SEED_REFRESH_MS em app/kiosk/page.tsx).
 */
export const QR_PREVIOUS_GRACE_MS = 60 * 60 * 1000

/**
 * Lê QR_SECRET_PREVIOUS: lista JSON de chaves aposentadas, no formato
 * [{"secret": "...", "retiredAt": "2026-12-22T03:00:00Z"}].
 * Entradas inválidas são ignoradas para não derrubar a aplicação.
 */
export function getPreviousSecrets(): RetiredQRSecret[] {
  const raw = process.env.QR_SECRET_PREVIOUS
  if (!raw || !raw.trim()) return []

  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('QR_SECRET_PREVIOUS deve ser uma lista JSON')

    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return []
      const { secret, retiredAt } = entry as { secret?: unknown; retiredAt?: unknown }
      const retiredAtMs = typeof retiredAt === 'string' ? Date.parse(retiredAt) : NaN
      if (typeof secret !== 'string' || secret.length < 32 || Number.isNaN(retiredAtMs)) {
        return []
      }
      return [{ secret, retiredAt: retiredAtMs }]
    })
  } catch (error) {
    qrLogger.error('QR_SECRET_PREVIOUS inválido; chaves antigas ignoradas', {
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

/** Chaves aceitas para validar um QR code agora: a atual e as aposentadas há pouco. */
function getQRValidationSecrets(now: number = Date.now()): string[] {
  const previous = getPreviousSecrets()
    .filter((p) => now <= p.retiredAt + QR_PREVIOUS_GRACE_MS)
    .map((p) => p.secret)
  return [getSecret(), ...previous]
}

/**
 * Chaves aceitas para conferir o hash de um registro: a atual e as que ainda
 * estavam em uso no momento do registro. Uma chave antiga não valida registros
 * criados depois que ela foi aposentada.
 */
function getRecordValidationSecrets(recordTimestamp: number): string[] {
  const previous = getPreviousSecrets()
    .filter((p) => recordTimestamp <= p.retiredAt)
    .map((p) => p.secret)
  return [getSecret(), ...previous]
}

function timingSafeEqualBase64url(expected: string, received: string): boolean {
  const expectedBuffer = Buffer.from(expected, 'base64url')
  const receivedBuffer = Buffer.from(received, 'base64url')
  return (
    expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
  )
}

export interface QRPayload {
  machineId: string
  timestamp: number
  nonce: string
  expiresIn: number // segundos
  version: string
}

export interface SecureQRData {
  payload: string // base64url encoded
  signature: string // HMAC-SHA256 signature
  fullQR: string // payload.signature
}

/**
 * Gera um QR code seguro com assinatura HMAC-SHA256
 * @param machineId - ID da máquina
 * @param expiresIn - Tempo de expiração em segundos (padrão: 60 segundos)
 */
export function generateSecureQR(machineId: string, expiresIn: number = 60): SecureQRData {
  // Validar QR_SECRET
  getSecret()

  // Gerar nonce único
  const nonce = crypto.randomBytes(16).toString('hex')

  // Criar payload
  const payload: QRPayload = {
    machineId,
    timestamp: Date.now(),
    nonce,
    expiresIn, // Usar expiresIn do parâmetro
    version: 'v1',
  }

  // Converter payload para base64url
  const payloadJson = JSON.stringify(payload)
  const payloadBase64 = Buffer.from(payloadJson).toString('base64url')

  // Gerar assinatura HMAC-SHA256
  const signature = crypto
    .createHmac('sha256', getSecret())
    .update(payloadBase64)
    .digest('base64url')

  // Combinar payload + signature
  const fullQR = `${payloadBase64}.${signature}`

  return {
    payload: payloadBase64,
    signature,
    fullQR,
  }
}

/**
 * Valida um QR code seguro
 */
export function validateSecureQR(qrData: string): {
  isValid: boolean
  payload?: QRPayload
  error?: string
} {
  try {
    // Validar QR_SECRET
    getSecret()

    // Separar payload e signature
    const parts = qrData.split('.')
    if (parts.length !== 2) {
      return { isValid: false, error: 'Formato de QR inválido. Esperado: payload.signature' }
    }

    const [payloadBase64, receivedSignature] = parts

    // Recalcular assinatura com a chave atual (e, logo após uma troca, com a anterior)
    const signatureMatches = getQRValidationSecrets().some((secret) => {
      const expectedSignature = crypto
        .createHmac('sha256', secret)
        .update(payloadBase64)
        .digest('base64url')
      // Verificação timing-safe
      return timingSafeEqualBase64url(expectedSignature, receivedSignature)
    })

    if (!signatureMatches) {
      return { isValid: false, error: 'Assinatura inválida' }
    }

    // Decodificar payload
    const payloadJson = Buffer.from(payloadBase64, 'base64url').toString('utf8')
    const payload: QRPayload = JSON.parse(payloadJson)

    // Validar timestamp (expiração)
    const now = Date.now()
    const expirationTime = payload.timestamp + payload.expiresIn * 1000

    if (now > expirationTime) {
      return { isValid: false, error: 'QR code expirado' }
    }

    // Validar campos obrigatórios
    if (!payload.machineId || !payload.nonce || !payload.timestamp) {
      return { isValid: false, error: 'Payload inválido' }
    }

    return { isValid: true, payload }
  } catch (error) {
    return { isValid: false, error: 'Erro ao validar QR code' }
  }
}

/**
 * Valida um QR code gerado no Client-Side via TOTP
 */
export function validateClientSecureQR(qrData: string): {
  isValid: boolean
  payload?: QRPayload & { window?: number }
  error?: string
} {
  try {
    const secrets = getQRValidationSecrets()

    const parts = qrData.split('.')
    if (parts.length !== 2) {
      return { isValid: false, error: 'Formato de QR inválido' }
    }

    const [payloadBase64, receivedSignature] = parts

    const payloadJson = Buffer.from(payloadBase64, 'base64url').toString('utf8')
    const payload = JSON.parse(payloadJson)

    if (!payload.machineId || !payload.window) {
      return { isValid: false, error: 'Payload incompleto' }
    }

    // Derivar o machineSecret igual fizemos no endpoint /api/kiosk/init, com a
    // chave atual e, logo após uma troca, com a anterior (quiosque ainda não
    // buscou a semente nova).
    const signatureMatches = secrets.some((secret) => {
      const machineSecretHex = crypto
        .createHmac('sha256', secret)
        .update(payload.machineId)
        .digest('hex')

      const machineSecretBuffer = Buffer.from(machineSecretHex, 'hex')

      // Recalcular assinatura com o machineSecret
      const expectedSignature = crypto
        .createHmac('sha256', machineSecretBuffer)
        .update(payloadBase64)
        .digest('base64url')

      return timingSafeEqualBase64url(expectedSignature, receivedSignature)
    })

    if (!signatureMatches) {
      return { isValid: false, error: 'Assinatura inválida' }
    }

    // Validar a janela de tempo (window)
    const now = Date.now()
    const expiresIn = payload.expiresIn || 60
    const currentWindow = Math.floor(now / (expiresIn * 1000))

    // Aceitamos a janela atual ou a janela imediatamente anterior (para tolerância de rede/delay)
    if (payload.window !== currentWindow && payload.window !== currentWindow - 1) {
      return { isValid: false, error: 'QR code expirado ou com relógio dessincronizado' }
    }

    return { isValid: true, payload }
  } catch (error) {
    return { isValid: false, error: 'Erro interno ao validar QR TOTP' }
  }
}

/**
 * Gera um nonce único para anti-replay
 */
export function generateNonce(): string {
  return crypto.randomBytes(16).toString('hex')
}

/**
 * Gera hash HMAC-SHA256 para integridade de registros (hash chain).
 * Usa QR_SECRET como chave para que a cadeia não possa ser recalculada
 * por quem tiver apenas acesso de escrita ao banco de dados.
 */
export function generateRecordHash(
  userId: string,
  machineId: string,
  type: string,
  timestamp: number,
  prevHash?: string
): string {
  return computeRecordHash(getSecret(), userId, machineId, type, timestamp, prevHash)
}

function computeRecordHash(
  secret: string,
  userId: string,
  machineId: string,
  type: string,
  timestamp: number,
  prevHash?: string
): string {
  const data = `${userId}:${machineId}:${type}:${timestamp}:${prevHash || ''}`
  return crypto.createHmac('sha256', secret).update(data).digest('hex')
}

/**
 * Verifica se o hash de um único registro é consistente com seus dados
 * e com o elo anterior da cadeia (prevHash), usando comparação timing-safe.
 */
export function verifyRecordHash(record: {
  userId: string
  machineId: string
  type: string
  timestamp: number
  prevHash?: string | null
  hash: string
}): boolean {
  const receivedBuffer = Buffer.from(record.hash, 'hex')

  // Registros antigos foram assinados com a chave que estava em uso na época:
  // depois de uma troca do QR_SECRET, eles continuam válidos pela chave antiga.
  return getRecordValidationSecrets(record.timestamp).some((secret) => {
    const expectedHash = computeRecordHash(
      secret,
      record.userId,
      record.machineId,
      record.type,
      record.timestamp,
      record.prevHash || undefined
    )
    const expectedBuffer = Buffer.from(expectedHash, 'hex')
    return (
      expectedBuffer.length === receivedBuffer.length &&
      crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
    )
  })
}

export interface HashChainRecord {
  id: string
  userId: string
  machineId: string
  type: string
  timestamp: Date
  prevHash?: string | null
  hash: string
}

export interface HashChainViolation {
  recordId: string
  reason: 'hash_mismatch' | 'broken_link'
}

/**
 * Verifica a integridade de uma cadeia de registros de um único usuário.
 * Os registros DEVEM estar ordenados por timestamp crescente (ordem de criação).
 * Retorna as violações encontradas (lista vazia = cadeia íntegra).
 */
export function verifyHashChain(records: HashChainRecord[]): HashChainViolation[] {
  const violations: HashChainViolation[] = []
  let previousHash: string | undefined

  for (const record of records) {
    const isValid = verifyRecordHash({
      userId: record.userId,
      machineId: record.machineId,
      type: record.type,
      timestamp: record.timestamp.getTime(),
      prevHash: record.prevHash,
      hash: record.hash,
    })

    if (!isValid) {
      violations.push({ recordId: record.id, reason: 'hash_mismatch' })
    } else if ((record.prevHash || undefined) !== previousHash) {
      violations.push({ recordId: record.id, reason: 'broken_link' })
    }

    previousHash = record.hash
  }

  return violations
}
