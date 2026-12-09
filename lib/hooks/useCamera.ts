'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { qrLogger } from '@/lib/logger'
import { describeCameraError, detectInAppBrowser, isIOSDevice } from '@/lib/camera-errors'
import { cameraErrorCode } from '@/lib/attendance-errors'
import { reportAttendanceError } from '@/lib/report-attendance-error'

interface UseCameraProps {
  onStreamStarted?: (stream: MediaStream) => void
  onStreamStopped?: () => void
  onError?: (error: string) => void
}

type FacingMode = 'environment' | 'user'

// Ordem de tentativas. Usamos sempre `ideal` (nunca `exact`): em iPhones Pro,
// `exact: environment` força a lente ultra-angular, que não foca de perto.
// 1080p dá mais pixels por módulo do QR, o que ajuda o leitor em JavaScript
// usado no Safari (o iOS não tem o leitor nativo BarcodeDetector).
function buildConstraints(mode: FacingMode): MediaStreamConstraints[] {
  return [
    {
      audio: false,
      video: { facingMode: { ideal: mode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    },
    {
      audio: false,
      video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
    },
    { audio: false, video: { facingMode: { ideal: mode } } },
    { audio: false, video: true },
  ]
}

function errorContext() {
  return {
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    maxTouchPoints: typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
  }
}

function isPermissionError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name
  return name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError'
}

export function useCamera({ onStreamStarted, onStreamStopped, onError }: UseCameraProps = {}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasPermission, setHasPermission] = useState(false)
  const [facingMode, setFacingMode] = useState<FacingMode>('environment')

  // Refs mantêm startCamera/stopCamera com identidade estável. Antes, trocar
  // de câmera mudava a identidade de startCamera e o efeito do QRScanner
  // abria a câmera de novo logo em seguida; no iOS isso deixava o vídeo preto.
  const facingModeRef = useRef<FacingMode>('environment')
  const activeRef = useRef(false)
  const startTokenRef = useRef(0)
  const onStreamStartedRef = useRef(onStreamStarted)
  const onStreamStoppedRef = useRef(onStreamStopped)
  const onErrorRef = useRef(onError)

  useEffect(() => {
    onStreamStartedRef.current = onStreamStarted
    onStreamStoppedRef.current = onStreamStopped
    onErrorRef.current = onError
  }, [onStreamStarted, onStreamStopped, onError])

  const releaseStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.onended = null
        track.stop()
      })
      streamRef.current = null
    }
  }

  const stopCamera = useCallback(() => {
    qrLogger.debug('🛑 [CAMERA-HOOK] Parando câmera...')
    activeRef.current = false
    startTokenRef.current++ // invalida um startCamera ainda em andamento
    releaseStream()
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.srcObject = null
    }
    setHasPermission(false)
    setIsLoading(false)
    onStreamStoppedRef.current?.()
  }, [])

  const fail = useCallback((msg: string) => {
    setError(msg)
    setIsLoading(false)
    onErrorRef.current?.(msg)
  }, [])

  const startCamera = useCallback(
    async (mode: FacingMode = facingModeRef.current) => {
      qrLogger.info(`[CAMERA-HOOK] Iniciando câmera (modo: ${mode})...`)
      const token = ++startTokenRef.current
      activeRef.current = true
      setIsLoading(true)
      setError(null)

      try {
        if (!videoRef.current) throw new Error('Elemento de vídeo não disponível')

        const isSecure =
          window.isSecureContext ||
          location.protocol === 'https:' ||
          location.hostname === 'localhost'
        if (!isSecure) {
          qrLogger.security('Tentativa de acesso à câmera em contexto não seguro')
          throw new Error('🔒 Acesso à câmera requer HTTPS')
        }

        if (!navigator.mediaDevices?.getUserMedia) {
          const err = new Error('Navegador não suporta câmera')
          err.name = 'NotSupportedError'
          throw err
        }

        // O iOS só deixa uma captura ativa por vez: libere a anterior antes
        releaseStream()

        let stream: MediaStream | null = null
        let lastErr: unknown = null
        const constraints = buildConstraints(mode)

        for (let i = 0; i < constraints.length; i++) {
          try {
            stream = await navigator.mediaDevices.getUserMedia(constraints[i])
            qrLogger.info(`[CAMERA-HOOK] Câmera conectada (configuração ${i + 1})`)
            break
          } catch (e) {
            lastErr = e
            qrLogger.warn(`[CAMERA-HOOK] Falha na configuração ${i + 1}`, { error: e })
            // Permissão negada não muda com outra configuração
            if (isPermissionError(e)) break
          }
        }

        if (!stream) throw lastErr || new Error('Não foi possível acessar a câmera')

        // Outra chamada (stop ou start) venceu enquanto esperávamos a câmera
        if (token !== startTokenRef.current || !videoRef.current) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }

        streamRef.current = stream
        const video = videoRef.current
        // Atributos exigidos pelo Safari do iOS para tocar inline e sem gesto
        video.setAttribute('playsinline', 'true')
        video.setAttribute('webkit-playsinline', 'true')
        video.muted = true
        video.playsInline = true
        video.srcObject = stream

        // Se o iOS encerrar a câmera (app em segundo plano, chamada, outra aba),
        // reabre automaticamente quando possível.
        stream.getVideoTracks().forEach((track) => {
          track.onended = () => {
            if (!activeRef.current || streamRef.current !== stream) return
            qrLogger.warn('[CAMERA-HOOK] Câmera encerrada pelo sistema')
            if (document.visibilityState === 'visible') void startCamera(facingModeRef.current)
          }
        })

        try {
          await video.play()
        } catch (playError) {
          // No iOS o play() pode rejeitar se o vídeo ainda não tem dados;
          // tentamos de novo quando os metadados chegarem.
          qrLogger.warn('[CAMERA-HOOK] play() rejeitado, aguardando metadados', {
            error: playError,
          })
          await new Promise<void>((resolve) => {
            const retry = () => {
              video.play().catch(() => undefined)
              resolve()
            }
            if (video.readyState >= video.HAVE_METADATA) retry()
            else video.addEventListener('loadedmetadata', retry, { once: true })
            setTimeout(resolve, 2000)
          })
        }

        if (token !== startTokenRef.current) return

        facingModeRef.current = mode
        setFacingMode(mode)
        setHasPermission(true)
        setIsLoading(false)
        onStreamStartedRef.current?.(stream)
        qrLogger.info('[CAMERA-HOOK] Câmera pronta e ativa')
      } catch (err: unknown) {
        if (token !== startTokenRef.current) return
        const e = err as Error
        qrLogger.error('[CAMERA-HOOK] Erro ao iniciar câmera', {
          name: e?.name,
          message: e?.message,
          ios: isIOSDevice(navigator.userAgent, navigator.maxTouchPoints),
          inApp: detectInAppBrowser(navigator.userAgent),
        })
        const message = describeCameraError(err, errorContext())
        reportAttendanceError(
          cameraErrorCode(err, detectInAppBrowser(navigator.userAgent)),
          message,
          `${e?.name || 'Erro'}: ${e?.message || 'sem detalhe'}`
        )
        fail(message)
      }
    },
    [fail]
  )

  const switchCamera = useCallback(async () => {
    const newMode = facingModeRef.current === 'environment' ? 'user' : 'environment'
    await startCamera(newMode)
  }, [startCamera])

  // Ao voltar para a página (o iOS pausa/encerra a câmera em segundo plano),
  // reabre a câmera se o scanner ainda estiver ativo.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || !activeRef.current) return
      const track = streamRef.current?.getVideoTracks()[0]
      if (!track || track.readyState === 'ended') {
        void startCamera(facingModeRef.current)
      } else if (videoRef.current?.paused) {
        videoRef.current.play().catch(() => undefined)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [startCamera])

  useEffect(() => {
    return () => stopCamera()
  }, [stopCamera])

  return {
    videoRef,
    isLoading,
    error,
    hasPermission,
    facingMode,
    startCamera,
    stopCamera,
    switchCamera,
    setError,
  }
}
