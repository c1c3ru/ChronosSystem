/**
 * Mensagens de erro da câmera em português, com orientação específica
 * para iPhone/iPad (Safari e navegadores embutidos de outros apps).
 *
 * O Safari devolve mensagens em inglês e genéricas ("The request is not
 * allowed by the user agent..."), que não dizem ao aluno o que fazer.
 */

export function isIOSDevice(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPad|iPhone|iPod/i.test(userAgent)) return true
  // iPadOS 13+ se identifica como Mac; o toque denuncia que é um iPad
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1
}

/**
 * Navegadores embutidos (WhatsApp, Instagram, Facebook, etc.) costumam
 * bloquear a câmera ou pedir permissão de forma instável no iOS.
 */
export function detectInAppBrowser(userAgent: string): string | null {
  const apps: Array<[RegExp, string]> = [
    [/Instagram/i, 'Instagram'],
    [/FBAN|FBAV|FB_IAB/i, 'Facebook'],
    [/WhatsApp/i, 'WhatsApp'],
    [/Line\//i, 'LINE'],
    [/Telegram/i, 'Telegram'],
    [/MicroMessenger/i, 'WeChat'],
    [/LinkedInApp/i, 'LinkedIn'],
    [/GSA\//i, 'app do Google'],
  ]
  for (const [pattern, name] of apps) {
    if (pattern.test(userAgent)) return name
  }
  return null
}

interface CameraErrorContext {
  userAgent: string
  maxTouchPoints?: number
}

export function describeCameraError(err: unknown, ctx: CameraErrorContext): string {
  const name = (err as { name?: string } | null)?.name ?? ''
  const rawMessage = (err as { message?: string } | null)?.message ?? ''
  const ios = isIOSDevice(ctx.userAgent, ctx.maxTouchPoints)
  const inApp = detectInAppBrowser(ctx.userAgent)

  if (inApp && (name === 'NotAllowedError' || name === 'NotSupportedError' || !name)) {
    return `O navegador do ${inApp} não libera a câmera. Toque nos três pontinhos (ou no ícone de compartilhar) e escolha "Abrir no ${ios ? 'Safari' : 'navegador'}".`
  }

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return ios
        ? 'A câmera foi bloqueada. No iPhone, abra Ajustes > Safari > Câmera e escolha "Perguntar" ou "Permitir". Depois toque em "aA" na barra de endereço > Ajustes do Site > Câmera > Permitir e recarregue a página.'
        : 'A câmera foi bloqueada. Toque no cadeado ao lado do endereço do site, permita a câmera e recarregue a página.'
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'A câmera está sendo usada por outro app ou aba. Feche a câmera, chamadas de vídeo e outras abas que usam a câmera e tente de novo.'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'Nenhuma câmera compatível foi encontrada neste aparelho.'
    case 'NotSupportedError':
      return ios
        ? 'Este navegador não libera a câmera. Abra o site no Safari (iOS 14.3 ou mais recente).'
        : 'Este navegador não libera a câmera. Atualize o navegador ou use o Chrome.'
  }

  if (rawMessage) return rawMessage
  return 'Não foi possível acessar a câmera.'
}
