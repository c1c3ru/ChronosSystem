import {
  ATTENDANCE_ERROR_CATEGORIES,
  CATEGORY_INFO,
  CLIENT_ERROR_CODES,
  ERROR_TYPES,
  cameraErrorCode,
  categoryOf,
  describeDevice,
  errorTypeInfo,
  isClientErrorCode,
} from '@/lib/attendance-errors'

describe('catálogo de erros de ponto', () => {
  it('toda categoria tem nome e cor, e todo tipo aponta para uma categoria existente', () => {
    for (const c of ATTENDANCE_ERROR_CATEGORIES) {
      expect(CATEGORY_INFO[c].label).toBeTruthy()
      expect(CATEGORY_INFO[c].color).toMatch(/^#[0-9a-f]{6}$/)
    }
    for (const info of Object.values(ERROR_TYPES)) {
      expect(ATTENDANCE_ERROR_CATEGORIES).toContain(info.category)
      expect(info.label).toBeTruthy()
      expect(info.hint).toBeTruthy()
    }
  })

  it('o navegador só pode enviar códigos de origem CLIENT', () => {
    expect(CLIENT_ERROR_CODES).toEqual(
      expect.arrayContaining(['CAMERA_PERMISSION_DENIED', 'QR_NOT_READ', 'NETWORK_ERROR'])
    )
    expect(isClientErrorCode('CAMERA_IN_USE')).toBe(true)
    expect(isClientErrorCode('INTERNAL_ERROR')).toBe(false)
    expect(isClientErrorCode('QR_REPLAY_DETECTED')).toBe(false)
    expect(isClientErrorCode('QUALQUER')).toBe(false)
  })

  it('código desconhecido cai em erro do sistema, mantendo o código como nome', () => {
    expect(categoryOf('ALGO_NOVO')).toBe('SERVER')
    expect(errorTypeInfo('ALGO_NOVO').label).toBe('ALGO_NOVO')
    expect(categoryOf('DUPLICATE_RECORD')).toBe('RULES')
  })

  it.each([
    ['NotAllowedError', null, 'CAMERA_PERMISSION_DENIED'],
    ['NotAllowedError', 'WhatsApp', 'CAMERA_IN_APP_BROWSER'],
    ['NotReadableError', null, 'CAMERA_IN_USE'],
    ['OverconstrainedError', null, 'CAMERA_NOT_FOUND'],
    ['NotSupportedError', null, 'CAMERA_NOT_SUPPORTED'],
    ['Estranho', null, 'CAMERA_OTHER'],
  ])('classifica %s (app: %s) como %s', (name, inApp, expected) => {
    expect(cameraErrorCode({ name }, inApp)).toBe(expected)
  })

  it.each([
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
      'iPhone · Safari',
    ],
    [
      'Mozilla/5.0 (Linux; Android 14; SM-A146M) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      'Android · Chrome',
    ],
    [
      'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36',
      'Android · Samsung Internet',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 300.0',
      'iPhone · Instagram',
    ],
    [null, 'Desconhecido'],
  ])('descreve o aparelho %s', (ua, expected) => {
    expect(describeDevice(ua)).toBe(expected)
  })
})
