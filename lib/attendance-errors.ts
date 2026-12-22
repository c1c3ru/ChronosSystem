/**
 * Catálogo dos erros que um aluno pode encontrar ao registrar o ponto.
 *
 * Cada falha vira uma linha em `AttendanceError` com um `code` daqui. O
 * código define a categoria, o nome mostrado ao administrador e a dica do que
 * fazer. Usado pela API de registro (erros do servidor), pela tela do aluno
 * (erros que só o navegador vê, como câmera e rede) e pelo painel do admin.
 *
 * Sem dependências de servidor: pode ser importado no navegador.
 */

export const ATTENDANCE_ERROR_CATEGORIES = [
  'CAMERA',
  'QR_READ',
  'QR_CODE',
  'RULES',
  'SESSION',
  'CONNECTION',
  'SERVER',
] as const

export type AttendanceErrorCategory = (typeof ATTENDANCE_ERROR_CATEGORIES)[number]

export const CATEGORY_INFO: Record<
  AttendanceErrorCategory,
  { label: string; description: string; color: string }
> = {
  CAMERA: {
    label: 'Câmera',
    description: 'O celular não liberou a câmera para ler o QR code.',
    color: '#f97316',
  },
  QR_READ: {
    label: 'Leitura do QR',
    description: 'A câmera abriu, mas não conseguiu ler o QR code do quiosque.',
    color: '#eab308',
  },
  QR_CODE: {
    label: 'QR code recusado',
    description: 'O QR foi lido, mas o servidor recusou (repetido, expirado, máquina inativa).',
    color: '#a855f7',
  },
  RULES: {
    label: 'Regras do ponto',
    description: 'O registro foi bloqueado por regra (horário, registro repetido, limite).',
    color: '#3b82f6',
  },
  SESSION: {
    label: 'Login',
    description: 'O aluno não estava logado ou a sessão expirou.',
    color: '#64748b',
  },
  CONNECTION: {
    label: 'Internet',
    description: 'O celular não conseguiu falar com o servidor.',
    color: '#14b8a6',
  },
  SERVER: {
    label: 'Erro do sistema',
    description: 'Falha interna do servidor. Precisa de correção no sistema.',
    color: '#ef4444',
  },
}

export type AttendanceErrorSource = 'SERVER' | 'CLIENT'

interface ErrorTypeInfo {
  category: AttendanceErrorCategory
  label: string
  /** O que o administrador pode fazer a respeito. */
  hint: string
  source: AttendanceErrorSource
}

export const ERROR_TYPES = {
  // Câmera (navegador)
  CAMERA_PERMISSION_DENIED: {
    category: 'CAMERA',
    label: 'Câmera bloqueada',
    hint: 'O aluno negou a câmera. Oriente a liberar nas configurações do navegador e recarregar a página.',
    source: 'CLIENT',
  },
  CAMERA_IN_APP_BROWSER: {
    label: 'Aberto dentro de outro app',
    category: 'CAMERA',
    hint: 'O link foi aberto pelo WhatsApp/Instagram. Peça para abrir no Safari ou Chrome.',
    source: 'CLIENT',
  },
  CAMERA_IN_USE: {
    category: 'CAMERA',
    label: 'Câmera ocupada',
    hint: 'Outro app ou aba está usando a câmera. Fechar os outros apps costuma resolver.',
    source: 'CLIENT',
  },
  CAMERA_NOT_FOUND: {
    category: 'CAMERA',
    label: 'Sem câmera compatível',
    hint: 'O aparelho não tem câmera utilizável pelo navegador.',
    source: 'CLIENT',
  },
  CAMERA_NOT_SUPPORTED: {
    category: 'CAMERA',
    label: 'Navegador sem suporte à câmera',
    hint: 'Navegador antigo ou sem HTTPS. Peça para atualizar ou usar Chrome/Safari.',
    source: 'CLIENT',
  },
  CAMERA_OTHER: {
    category: 'CAMERA',
    label: 'Outro erro de câmera',
    hint: 'Veja o detalhe técnico da ocorrência.',
    source: 'CLIENT',
  },

  // Leitura do QR (navegador)
  QR_NOT_READ: {
    category: 'QR_READ',
    label: 'Câmera não leu o QR',
    hint: 'A câmera ficou aberta sem ler o código. Verifique brilho/limpeza da tela do quiosque e o aparelho do aluno.',
    source: 'CLIENT',
  },
  QR_WRONG_CODE: {
    category: 'QR_READ',
    label: 'QR que não é do Chronos',
    hint: 'O aluno apontou para outro QR code (cartaz, outro site).',
    source: 'CLIENT',
  },

  // QR recusado (servidor)
  INSECURE_QR_FORMAT: {
    category: 'QR_CODE',
    label: 'QR inválido ou expirado',
    hint: 'Assinatura inválida ou QR velho (foto/print). Se for frequente, confira o relógio e o segredo do quiosque.',
    source: 'SERVER',
  },
  QR_REPLAY_DETECTED: {
    category: 'QR_CODE',
    label: 'QR já utilizado',
    hint: 'Outro aluno já usou o mesmo código. Basta esperar o quiosque gerar um novo.',
    source: 'SERVER',
  },
  MACHINE_NOT_FOUND: {
    category: 'QR_CODE',
    label: 'Máquina não cadastrada',
    hint: 'O quiosque usa uma máquina que não existe mais. Reconfigure o quiosque.',
    source: 'SERVER',
  },
  MACHINE_INACTIVE: {
    category: 'QR_CODE',
    label: 'Máquina inativa',
    hint: 'Reative a máquina em Gerenciar Máquinas ou troque a do quiosque.',
    source: 'SERVER',
  },
  MISSING_QR_DATA: {
    category: 'QR_CODE',
    label: 'Pedido sem QR code',
    hint: 'O aplicativo enviou um pedido vazio. Se repetir, é erro do sistema.',
    source: 'SERVER',
  },

  // Regras (servidor)
  VALIDATION_FAILED: {
    category: 'RULES',
    label: 'Bloqueado pelas regras de horário',
    hint: 'Veja o motivo da ocorrência (fim de semana, fora do horário, sequência inválida).',
    source: 'SERVER',
  },
  DUPLICATE_RECORD: {
    category: 'RULES',
    label: 'Registro repetido em menos de 1 minuto',
    hint: 'Normal quando o aluno lê o QR duas vezes. Não precisa de ação.',
    source: 'SERVER',
  },
  RATE_LIMIT_EXCEEDED: {
    category: 'RULES',
    label: 'Muitas tentativas seguidas',
    hint: 'O aluno tentou mais de 20 vezes em 1 minuto. Investigue se repetir.',
    source: 'SERVER',
  },

  // Sessão (servidor)
  UNAUTHORIZED: {
    category: 'SESSION',
    label: 'Sessão expirada',
    hint: 'O aluno precisa entrar de novo no sistema.',
    source: 'SERVER',
  },

  // Conexão (navegador)
  NETWORK_ERROR: {
    category: 'CONNECTION',
    label: 'Sem conexão com o servidor',
    hint: 'Internet do celular ou Wi-Fi instável no momento da leitura.',
    source: 'CLIENT',
  },
  SERVER_UNAVAILABLE: {
    category: 'CONNECTION',
    label: 'Servidor não respondeu',
    hint: 'O servidor demorou ou respondeu fora do padrão (instabilidade da hospedagem).',
    source: 'CLIENT',
  },

  // Sistema (servidor)
  SERVER_CONFIG_ERROR: {
    category: 'SERVER',
    label: 'Configuração do servidor',
    hint: 'Falta configuração (ex.: QR_SECRET) na hospedagem. Corrigir com urgência.',
    source: 'SERVER',
  },
  INTERNAL_ERROR: {
    category: 'SERVER',
    label: 'Erro interno',
    hint: 'Falha inesperada no servidor. Veja o detalhe técnico e reporte.',
    source: 'SERVER',
  },
} as const satisfies Record<string, ErrorTypeInfo>

export type AttendanceErrorCode = keyof typeof ERROR_TYPES

/** Códigos que só o navegador consegue observar e pode enviar. */
export const CLIENT_ERROR_CODES = (Object.keys(ERROR_TYPES) as AttendanceErrorCode[]).filter(
  (code) => ERROR_TYPES[code].source === 'CLIENT'
)

export function isAttendanceErrorCode(code: unknown): code is AttendanceErrorCode {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_TYPES, code)
}

export function isClientErrorCode(code: unknown): code is AttendanceErrorCode {
  return isAttendanceErrorCode(code) && ERROR_TYPES[code].source === 'CLIENT'
}

export function isAttendanceErrorCategory(value: unknown): value is AttendanceErrorCategory {
  return (
    typeof value === 'string' && (ATTENDANCE_ERROR_CATEGORIES as readonly string[]).includes(value)
  )
}

/** Informações de um código; códigos desconhecidos (antigos) caem em "Erro interno". */
export function errorTypeInfo(code: string): ErrorTypeInfo {
  return isAttendanceErrorCode(code)
    ? ERROR_TYPES[code]
    : { ...ERROR_TYPES.INTERNAL_ERROR, label: code }
}

export function categoryOf(code: string): AttendanceErrorCategory {
  return errorTypeInfo(code).category
}

/** Classifica um erro de getUserMedia num código do catálogo. */
export function cameraErrorCode(
  err: unknown,
  inAppBrowser: string | null
): Extract<AttendanceErrorCode, `CAMERA_${string}`> {
  const name = (err as { name?: string } | null)?.name ?? ''
  if (inAppBrowser && (name === 'NotAllowedError' || name === 'NotSupportedError' || !name)) {
    return 'CAMERA_IN_APP_BROWSER'
  }
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'CAMERA_PERMISSION_DENIED'
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'CAMERA_IN_USE'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'CAMERA_NOT_FOUND'
    case 'NotSupportedError':
    case 'TypeError':
      return 'CAMERA_NOT_SUPPORTED'
    default:
      return 'CAMERA_OTHER'
  }
}

/** "iPhone · Safari", "Android · Chrome", "Windows · Edge"… a partir do user agent. */
export function describeDevice(userAgent: string | null | undefined): string {
  if (!userAgent) return 'Desconhecido'
  const ua = userAgent
  let os = 'Outro'
  if (/iPhone|iPod/i.test(ua)) os = 'iPhone'
  else if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile/i.test(ua))) os = 'iPad'
  else if (/Android/i.test(ua)) os = 'Android'
  else if (/Windows/i.test(ua)) os = 'Windows'
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'Mac'
  else if (/Linux/i.test(ua)) os = 'Linux'

  let browser = 'Navegador'
  if (/Instagram/i.test(ua)) browser = 'Instagram'
  else if (/FBAN|FBAV|FB_IAB/i.test(ua)) browser = 'Facebook'
  else if (/WhatsApp/i.test(ua)) browser = 'WhatsApp'
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet'
  else if (/EdgA?\//i.test(ua)) browser = 'Edge'
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera'
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox'
  else if (/CriOS|Chrome\//i.test(ua)) browser = 'Chrome'
  else if (/Safari/i.test(ua)) browser = 'Safari'

  return `${os} · ${browser}`
}
