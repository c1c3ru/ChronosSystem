'use client'

import { useState, useEffect, useCallback, type FormEvent } from 'react'
import {
  Clock,
  Wifi,
  WifiOff,
  RotateCw,
  MapPin,
  Users,
  CheckCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Eye,
  EyeOff,
  KeyRound,
} from 'lucide-react'
import QRCode from 'qrcode'
import Image from 'next/image'
import Link from 'next/link'
import { generateClientSecureQR } from '@/lib/client-crypto'
import { getNowInFortaleza } from '@/lib/timezone'

interface QRData {
  qrData: string
  machineId: string
  machineName: string
  location: string
  expiresAt: string
  validFor: number
}

interface Machine {
  id: string
  name: string
  location: string
  isActive: boolean
}

// A cada 10 minutos o quiosque busca a semente de novo (ver QR_PREVIOUS_GRACE_MS
// em lib/qr-security.ts, que precisa ser maior que este intervalo).
const KIOSK_SEED_REFRESH_MS = 10 * 60 * 1000

export default function KioskPage() {
  const [currentTime, setCurrentTime] = useState<Date | null>(null)
  const [qrCodeUrl, setQrCodeUrl] = useState('')
  const [qrData, setQrData] = useState<QRData | null>(null)
  const [qrError, setQrError] = useState<string | null>(null)
  const [isOnline, setIsOnline] = useState(true)
  const [timeLeft, setTimeLeft] = useState(0)
  interface RecentScan {
    id: string
    user: string
    type: 'ENTRY' | 'EXIT'
    timestamp: string
  }
  const [recentScans, setRecentScans] = useState<RecentScan[]>([])
  const [machines, setMachines] = useState<Machine[]>([])
  const [selectedMachineId, setSelectedMachineId] = useState<string>('')
  const [machineSecret, setMachineSecret] = useState<string | null>(null)
  const [machineInfo, setMachineInfo] = useState({
    name: 'Carregando...',
    location: 'Aguarde...',
    id: '',
  })

  // Segredo de provisionamento do terminal físico. É digitado uma única vez
  // por quem instala o kiosk e persistido apenas neste navegador/dispositivo.
  const KIOSK_SECRET_STORAGE_KEY = 'chronos_kiosk_secret'
  const [kioskSecret, setKioskSecret] = useState<string | null>(null)
  const [kioskSecretLoaded, setKioskSecretLoaded] = useState(false)
  const [secretInput, setSecretInput] = useState('')
  const [secretError, setSecretError] = useState<string | null>(null)
  const [showSecretInput, setShowSecretInput] = useState(false)

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(KIOSK_SECRET_STORAGE_KEY)
      setKioskSecret(stored)
    } catch {
      setKioskSecret(null)
    } finally {
      setKioskSecretLoaded(true)
    }
  }, [])

  const handleSetupSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!secretInput.trim()) return
    try {
      window.localStorage.setItem(KIOSK_SECRET_STORAGE_KEY, secretInput.trim())
    } catch {
      // localStorage indisponível (modo privado, etc.) — segue em memória
    }
    setSecretError(null)
    setKioskSecret(secretInput.trim())
    setSecretInput('')
  }

  const handleResetSecret = () => {
    try {
      window.localStorage.removeItem(KIOSK_SECRET_STORAGE_KEY)
    } catch {
      // ignore
    }
    setKioskSecret(null)
    setMachineSecret(null)
  }

  // Carregar máquinas disponíveis
  useEffect(() => {
    if (!kioskSecret) return

    const fetchMachines = async () => {
      try {
        const response = await fetch('/api/kiosk/machines')
        if (response.ok) {
          const data = await response.json()
          const machinesList = data.machines || []
          setMachines(machinesList)
          if (machinesList.length > 0) {
            handleMachineChange(machinesList[0].id, machinesList)
          }
        }
      } catch (error) {
        console.error('Erro ao carregar máquinas:', error)
      }
    }

    fetchMachines()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kioskSecret])

  // Atualizar relógio a cada segundo (apenas no cliente). Usa
  // getNowInFortaleza() (não new Date()) porque formatTime formata com
  // timeZone: 'UTC' — o mesmo truque usado em toda a aplicação para exibir
  // horários de Fortaleza-CE independente do fuso do dispositivo; misturar
  // a hora real (new Date()) com essa formatação adianta o relógio em 3h.
  useEffect(() => {
    // Definir o horário inicial apenas no cliente
    setCurrentTime(getNowInFortaleza())

    const timer = setInterval(() => {
      setCurrentTime(getNowInFortaleza())
    }, 1000)

    return () => clearInterval(timer)
  }, [])

  // Renova a semente do terminal de tempos em tempos. Depois de uma troca do
  // QR_SECRET, o quiosque passa a usar a chave nova sem precisar recarregar a
  // página. Em caso de erro, mantém a semente atual e tenta no próximo ciclo.
  useEffect(() => {
    if (!kioskSecret || !selectedMachineId) return

    const interval = setInterval(async () => {
      try {
        const response = await fetch(`/api/kiosk/init?machineId=${selectedMachineId}`, {
          headers: { 'x-kiosk-secret': kioskSecret },
        })
        if (response.ok) {
          const data = await response.json()
          if (data.machineSecret) setMachineSecret(data.machineSecret)
        }
      } catch {
        // sem rede no momento: segue com a semente atual
      }
    }, KIOSK_SEED_REFRESH_MS)

    return () => clearInterval(interval)
  }, [kioskSecret, selectedMachineId])

  // Gerar QR code dinâmico usando Web Crypto API Client-Side
  const generateQRCode = useCallback(async () => {
    if (!machineInfo.id || !machineSecret) return

    setQrError(null)
    try {
      // Geração 100% Client-Side TOTP! Nenhuma requisição de rede aqui!
      const data = await generateClientSecureQR(machineInfo.id, machineSecret, 60)

      // Gerar imagem do QR code
      const qrUrl = await QRCode.toDataURL(data.fullQR, {
        // Preto sobre branco e imagem grande: o iPhone não tem leitor nativo de
        // QR no navegador e depende do jsQR, que falhava com o verde-claro
        // (pouco contraste depois que a câmera ajusta a exposição da tela).
        // Nível L deixa o código menos denso (módulos maiores, foco mais fácil).
        scale: 10, // módulos com tamanho inteiro (sem bordas irregulares)
        margin: 4,
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
        errorCorrectionLevel: 'L',
      })

      setQrCodeUrl(qrUrl)
      setQrError(null)
      setTimeLeft(60) // Expira em 60s
    } catch (error) {
      console.error('Erro ao gerar QR code localmente:', error)
      setQrCodeUrl('')
      setQrError('Falha de segurança ao gerar QR code. Verifique as credenciais.')
    }
  }, [machineInfo.id, machineSecret])

  // Função para mudar de máquina e obter a semente mestra
  const handleMachineChange = async (machineId: string, currentMachines = machines) => {
    if (!kioskSecret) return
    const selected = currentMachines.find((m) => m.id === machineId)
    if (selected) {
      setSelectedMachineId(machineId)
      setMachineInfo({
        id: selected.id,
        name: selected.name,
        location: selected.location,
      })

      try {
        const initResponse = await fetch(`/api/kiosk/init?machineId=${machineId}`, {
          headers: { 'x-kiosk-secret': kioskSecret },
        })
        if (initResponse.ok) {
          const initData = await initResponse.json()
          setMachineSecret(initData.machineSecret)
        } else if (initResponse.status === 401) {
          // Segredo de provisionamento inválido/expirado: pede reconfiguração
          setMachineSecret(null)
          setSecretError(
            'Segredo do terminal inválido ou desatualizado. Peça o valor atual a um administrador e digite novamente.'
          )
          handleResetSecret()
        } else {
          setQrError('Erro ao inicializar Kiosk. Não autorizado ou máquina inativa.')
          setMachineSecret(null)
        }
      } catch (e) {
        setQrError('Falha ao inicializar o terminal com o servidor.')
        setMachineSecret(null)
      }
    }
  }

  // Gerar QR code inicial e configurar regeneração automática a cada 60 segundos
  useEffect(() => {
    generateQRCode()

    const qrTimer = setInterval(generateQRCode, 60 * 1000) // 60 segundos

    return () => clearInterval(qrTimer)
  }, [generateQRCode])

  // Countdown do tempo restante do QR
  useEffect(() => {
    if (timeLeft > 0) {
      const timer = setTimeout(() => setTimeLeft(timeLeft - 1), 1000)
      return () => clearTimeout(timer)
    } else if (timeLeft === 0 && qrCodeUrl) {
      // QR expirou após 60 segundos, gerar novo
      generateQRCode()
    }
  }, [timeLeft, qrCodeUrl, generateQRCode])

  // Verificar conectividade
  useEffect(() => {
    const checkConnection = () => {
      setIsOnline(navigator.onLine)
    }

    checkConnection()
    window.addEventListener('online', checkConnection)
    window.addEventListener('offline', checkConnection)

    return () => {
      window.removeEventListener('online', checkConnection)
      window.removeEventListener('offline', checkConnection)
    }
  }, [])

  // Buscar atividade recente real
  const fetchRecentActivity = useCallback(async () => {
    try {
      let url = '/api/kiosk/recent-activity'
      if (machineInfo.id) {
        url += `?machineId=${machineInfo.id}`
      }
      const response = await fetch(url)
      const data = await response.json()

      if (data.success) {
        // Garantir que timestamp venha como string ISO e seja usado para formatar a hora no frontend
        const normalized = (data.activity || []).map(
          (item: {
            id: string
            user: string
            type: string
            timestamp: string | number | Date
          }) => ({
            ...item,
            timestamp:
              typeof item.timestamp === 'string'
                ? item.timestamp
                : new Date(item.timestamp).toISOString(),
          })
        )

        setRecentScans(normalized)
      } else {
        console.error('Erro ao buscar atividade:', data.error)
        setRecentScans([])
      }
    } catch (error) {
      console.error('Erro ao buscar atividade recente:', error)
      setRecentScans([])
    }
  }, [machineInfo.id])

  // Buscar atividade inicial e configurar polling a cada 30 segundos.
  // Já foi 5s ("instantâneo"), mas para um terminal ligado o dia todo isso
  // significa ~500 mil requisições/mês só desse endpoint (cada uma com 2
  // queries no banco) — arriscando estourar as cotas gratuitas da Vercel
  // (Hobby não tem pay-as-you-go: excede e pausa/limita) e do Supabase. 30s
  // ainda é rápido o bastante para um feed de "atividade recente" e reduz
  // esse volume em ~6x.
  useEffect(() => {
    fetchRecentActivity()

    const activityTimer = setInterval(fetchRecentActivity, 30 * 1000) // 30 segundos

    return () => clearInterval(activityTimer)
  }, [fetchRecentActivity])

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString('pt-BR', {
      timeZone: 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('pt-BR', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  }

  const formatTimeLeft = (seconds: number) => {
    const minutes = Math.floor(seconds / 60)
    const remainingSeconds = seconds % 60
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`
  }

  // Aguardando leitura do localStorage: evita "piscar" a tela de setup
  if (!kioskSecretLoaded) {
    return (
      <div className="min-h-screen bg-neutral-900 flex items-center justify-center">
        <RotateCw className="h-8 w-8 text-primary animate-spin" />
      </div>
    )
  }

  // Terminal ainda não provisionado: exige o segredo do dispositivo antes de
  // liberar o QR code (evita que qualquer visitante extraia o machineSecret).
  if (!kioskSecret) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-neutral-900 via-neutral-800 to-neutral-900 flex items-center justify-center p-4">
        <form
          onSubmit={handleSetupSubmit}
          className="glass w-full max-w-sm rounded-xl p-6 space-y-4 border border-neutral-700/50"
        >
          <div className="text-center space-y-1">
            <KeyRound className="h-8 w-8 text-primary mx-auto" />
            <h1 className="text-lg font-bold text-white">Configurar Terminal</h1>
            <p className="text-sm text-neutral-400">
              Insira o segredo de provisionamento deste dispositivo. Ele é solicitado apenas uma vez
              por terminal — o navegador vai lembrar dele depois.
            </p>
          </div>

          <div className="bg-neutral-900/50 border border-neutral-700/50 rounded-lg p-3 text-xs text-neutral-400 leading-relaxed">
            Não sabe qual é esse valor? Ele não é gerado automaticamente aqui — é um segredo único,
            configurado por um administrador do sistema em{' '}
            <span className="text-neutral-300">Painel Admin → Gerenciar Máquinas</span>. Peça esse
            valor a um administrador, ou{' '}
            <Link href="/admin/machines" className="text-primary hover:underline">
              acesse o painel de máquinas
            </Link>{' '}
            se você tiver acesso de administrador.
          </div>

          <div>
            <label htmlFor="kiosk-secret" className="sr-only">
              Segredo do terminal
            </label>
            <div className="relative">
              <input
                id="kiosk-secret"
                type={showSecretInput ? 'text' : 'password'}
                autoComplete="off"
                value={secretInput}
                onChange={(e) => setSecretInput(e.target.value)}
                className="w-full px-3 py-2 pr-10 bg-neutral-700/50 border border-neutral-600 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-primary/50"
                placeholder="Segredo do terminal"
              />
              <button
                type="button"
                onClick={() => setShowSecretInput((prev) => !prev)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200 transition-colors"
                aria-label={showSecretInput ? 'Ocultar segredo' : 'Mostrar segredo'}
                title={showSecretInput ? 'Ocultar segredo' : 'Mostrar segredo'}
              >
                {showSecretInput ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          {secretError && <p className="text-sm text-red-400">{secretError}</p>}
          <button
            type="submit"
            className="w-full py-2 rounded-lg bg-primary text-white font-medium hover:bg-primary/90 transition-colors"
          >
            Confirmar
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-neutral-900 via-neutral-800 to-neutral-900 flex flex-col">
      {/* Header */}
      <div className="glass border-b border-neutral-700/50 p-4 md:p-6">
        <div className="flex flex-col md:flex-row items-center justify-between gap-4 md:gap-0">
          <div className="flex flex-col sm:flex-row items-center space-y-3 sm:space-y-0 sm:space-x-4 w-full md:w-auto text-center sm:text-left">
            <div className="bg-primary/20 rounded-xl p-3">
              <Clock className="h-8 w-8 text-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white">Chronos Kiosk</h1>
              {machines.length > 0 ? (
                <div className="flex flex-col mt-2">
                  <label htmlFor="machine-select" className="sr-only">
                    Selecionar Máquina
                  </label>
                  <select
                    id="machine-select"
                    title="Selecionar Máquina"
                    value={selectedMachineId}
                    onChange={(e) => handleMachineChange(e.target.value)}
                    className="px-3 py-1 bg-neutral-700/50 border border-neutral-600 rounded-lg text-sm text-neutral-300 hover:bg-neutral-700 transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/50"
                  >
                    {machines.map((machine) => (
                      <option key={machine.id} value={machine.id}>
                        {machine.name} - {machine.location}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="flex items-center text-neutral-400 mt-1">
                  <MapPin className="h-4 w-4 mr-1" />
                  Nenhuma máquina disponível
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end space-x-6 w-full md:w-auto mt-4 md:mt-0 pt-4 md:pt-0 border-t border-neutral-700/50 md:border-0">
            <div
              className={`flex items-center space-x-2 ${isOnline ? 'text-success' : 'text-error'}`}
            >
              {isOnline ? <Wifi className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
              <span className="text-sm font-medium">{isOnline ? 'Online' : 'Offline'}</span>
            </div>
            <div className="text-right">
              <div className="text-xl sm:text-2xl font-bold text-white">
                {currentTime ? formatTime(currentTime) : '--:--:--'}
              </div>
              <div className="text-xs sm:text-sm text-neutral-400">
                {currentTime ? formatDate(currentTime) : '--/--/----'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col gap-6 p-4 md:flex-row md:p-8 md:gap-8">
        {/* QR Code Section */}
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center max-w-lg">
            <div className="glass rounded-2xl p-8 mb-6">
              <h2 className="text-3xl font-semibold text-white mb-6">Registrar Ponto</h2>

              {qrError ? (
                <div className="flex flex-col items-center justify-center h-80 gap-4">
                  <div className="bg-red-900/40 border border-red-500/50 rounded-xl p-6 max-w-sm text-center">
                    <div className="text-red-400 text-4xl mb-3">⚠️</div>
                    <p className="text-red-300 font-semibold mb-1">Erro ao gerar QR Code</p>
                    <p className="text-red-400 text-sm">{qrError}</p>
                  </div>
                  <button
                    onClick={generateQRCode}
                    className="flex items-center gap-2 px-4 py-2 bg-primary/20 hover:bg-primary/30 border border-primary/40 text-primary rounded-lg text-sm transition-colors"
                  >
                    <RotateCw className="h-4 w-4" />
                    Tentar novamente
                  </button>
                </div>
              ) : qrCodeUrl ? (
                <div className="flex flex-col items-center">
                  <div className="bg-white p-6 rounded-2xl mb-4 shadow-2xl">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrCodeUrl}
                      alt="QR Code para registro de ponto"
                      className="w-[min(24rem,80vw)] h-[min(24rem,80vw)]"
                    />
                  </div>

                  <div className="flex items-center justify-between w-full text-sm">
                    <div className="flex items-center text-neutral-400">
                      <RotateCw className="h-4 w-4 mr-2" />
                      Atualiza automaticamente
                    </div>
                    <div className="flex items-center text-primary font-medium">
                      <Clock className="h-4 w-4 mr-1" />
                      {formatTimeLeft(timeLeft)}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-center h-80">
                  <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-primary"></div>
                </div>
              )}
            </div>

            {/* Instructions */}
            <div className="glass rounded-xl p-6">
              <h3 className="text-lg font-semibold text-white mb-4">Como usar:</h3>
              <div className="space-y-3 text-left">
                <div className="flex items-center text-neutral-300">
                  <div className="bg-primary/20 rounded-full w-8 h-8 flex items-center justify-center text-primary font-bold mr-3">
                    1
                  </div>
                  <span>Abra o app Chronos no seu celular</span>
                </div>
                <div className="flex items-center text-neutral-300">
                  <div className="bg-primary/20 rounded-full w-8 h-8 flex items-center justify-center text-primary font-bold mr-3">
                    2
                  </div>
                  <span>Toque em &quot;Registrar Ponto&quot;</span>
                </div>
                <div className="flex items-center text-neutral-300">
                  <div className="bg-primary/20 rounded-full w-8 h-8 flex items-center justify-center text-primary font-bold mr-3">
                    3
                  </div>
                  <span>Escaneie o QR code acima</span>
                </div>
                <div className="flex items-center text-neutral-300">
                  <div className="bg-success/20 rounded-full w-8 h-8 flex items-center justify-center text-success font-bold mr-3">
                    ✓
                  </div>
                  <span>Ponto registrado automaticamente!</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Recent Activity Sidebar */}
        <div className="w-full md:w-80 md:mt-0 mt-4">
          <div className="glass rounded-xl p-6 h-full">
            <div className="flex items-center mb-6">
              <Users className="h-5 w-5 text-primary mr-2" />
              <h3 className="text-lg font-semibold text-white">Atividade Recente</h3>
            </div>

            <div className="space-y-3 max-h-96 overflow-y-auto">
              {recentScans.map((scan) => (
                <div
                  key={scan.id}
                  className="flex items-center justify-between p-3 rounded-lg bg-neutral-800/30 hover:bg-neutral-800/50 transition-colors"
                >
                  <div className="flex items-center">
                    {scan.type === 'ENTRY' ? (
                      <ArrowDownLeft className="w-5 h-5 text-green-500 mr-3 flex-shrink-0" />
                    ) : (
                      <ArrowUpRight className="w-5 h-5 text-red-500 mr-3 flex-shrink-0" />
                    )}
                    <div>
                      <p className="text-white font-medium text-sm">{scan.user}</p>
                      <p className="text-xs text-neutral-400">
                        {scan.type === 'ENTRY' ? 'Entrada' : 'Saída'}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-sm text-neutral-300 font-mono">
                      {(() => {
                        try {
                          const date = new Date(scan.timestamp)
                          if (Number.isNaN(date.getTime())) return '--:--'
                          return date.toLocaleTimeString('pt-BR', {
                            timeZone: 'UTC',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        } catch {
                          return '--:--'
                        }
                      })()}
                    </p>
                    <CheckCircle className="h-4 w-4 text-green-500 ml-auto mt-1" />
                  </div>
                </div>
              ))}
            </div>

            {recentScans.length === 0 && (
              <div className="text-center py-8">
                <Users className="h-12 w-12 text-neutral-600 mx-auto mb-3" />
                <p className="text-neutral-500">Nenhum registro recente</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="glass border-t border-neutral-700/50 p-6">
        <div className="flex flex-col items-center justify-center space-y-4">
          <div className="flex flex-col md:flex-row items-center space-y-3 md:space-y-0 md:space-x-3 text-center">
            <Image
              src="/assets/logoifce.png"
              alt="Logo IFCE"
              width={36}
              height={36}
              className="object-contain mix-blend-screen opacity-90"
              style={{ mixBlendMode: 'screen' }}
            />
            <p className="text-neutral-500 text-sm">
              © 2024 Chronos System • Coordenação de Tecnologia da Informação. Sistema de ponto
              eletrônico moderno e seguro.
            </p>
          </div>
          <p className="text-neutral-600 text-[10px] mt-1 uppercase tracking-wider opacity-50 text-center">
            Desenvolvido por c1c3ru • Campus Maracanau
          </p>
        </div>
      </div>
    </div>
  )
}
