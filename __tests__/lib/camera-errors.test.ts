import { describeCameraError, detectInAppBrowser, isIOSDevice } from '@/lib/camera-errors'

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const IPHONE_INSTAGRAM =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0'
const IPAD_DESKTOP_MODE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36'

const named = (name: string, message = 'raw') => Object.assign(new Error(message), { name })

describe('camera-errors', () => {
  it('reconhece iPhone e iPad em modo desktop', () => {
    expect(isIOSDevice(IPHONE_SAFARI)).toBe(true)
    expect(isIOSDevice(IPAD_DESKTOP_MODE, 5)).toBe(true)
    expect(isIOSDevice(IPAD_DESKTOP_MODE, 0)).toBe(false)
    expect(isIOSDevice(ANDROID_CHROME)).toBe(false)
  })

  it('detecta navegador embutido de app', () => {
    expect(detectInAppBrowser(IPHONE_INSTAGRAM)).toBe('Instagram')
    expect(detectInAppBrowser(IPHONE_SAFARI)).toBeNull()
  })

  it('permissão negada no iPhone explica o caminho nos Ajustes', () => {
    const msg = describeCameraError(named('NotAllowedError'), { userAgent: IPHONE_SAFARI })
    expect(msg).toContain('Ajustes > Safari > Câmera')
  })

  it('permissão negada no Android não fala de Ajustes do Safari', () => {
    const msg = describeCameraError(named('NotAllowedError'), { userAgent: ANDROID_CHROME })
    expect(msg).not.toContain('Safari')
  })

  it('navegador do Instagram orienta abrir no Safari', () => {
    const msg = describeCameraError(named('NotAllowedError'), { userAgent: IPHONE_INSTAGRAM })
    expect(msg).toContain('Abrir no Safari')
  })

  it('câmera ocupada por outro app', () => {
    const msg = describeCameraError(named('NotReadableError'), { userAgent: IPHONE_SAFARI })
    expect(msg).toContain('outro app')
  })

  it('erro desconhecido mantém a mensagem original', () => {
    expect(
      describeCameraError(new Error('🔒 Acesso à câmera requer HTTPS'), {
        userAgent: IPHONE_SAFARI,
      })
    ).toBe('🔒 Acesso à câmera requer HTTPS')
  })
})
