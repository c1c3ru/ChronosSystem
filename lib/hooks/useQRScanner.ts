'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { reportAttendanceError } from '@/lib/report-attendance-error'
import { qrLogger } from '@/lib/logger'
import { validateQRFormat, validateQRSecurity, type QRValidationResult } from '@/lib/qr-validation'

interface UseQRScannerProps {
  onScan: (data: string) => void
  enabled: boolean
}

interface BarcodeDetector {
  detect(image: ImageBitmapSource): Promise<Array<{ rawValue: string }>>
}

/**
 * Região do vídeo analisada pelo jsQR em cada quadro.
 *
 * Quadros alternados: o quadro inteiro reduzido (QR longe ou fora do centro) e
 * o recorte central em resolução nativa (onde fica a moldura da tela). O
 * recorte dá ao jsQR bem mais pixels por módulo, o que faz diferença no iPhone,
 * que não tem leitor nativo e depende só do jsQR.
 */
export function scanRegion(videoW: number, videoH: number, frame: number) {
  const fullMax = 800
  const cropMax = 720
  if (frame % 2 === 0) {
    const side = Math.floor(Math.min(videoW, videoH) * 0.8)
    const sx = Math.floor((videoW - side) / 2)
    const sy = Math.floor((videoH - side) / 2)
    const out = Math.min(side, cropMax)
    return { sx, sy, sw: side, sh: side, outW: out, outH: out }
  }
  const scale = Math.min(1, fullMax / Math.max(videoW, videoH))
  return {
    sx: 0,
    sy: 0,
    sw: videoW,
    sh: videoH,
    outW: Math.floor(videoW * scale),
    outH: Math.floor(videoH * scale),
  }
}

export function useQRScanner({ onScan, enabled }: UseQRScannerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scanIntervalRef = useRef<NodeJS.Timeout | null>(null)
  const [validation, setValidation] = useState<QRValidationResult | null>(null)
  const [lastError, setLastError] = useState<string | null>(null)
  const barcodeDetectorRef = useRef<BarcodeDetector | null>(null)
  const jsQRRef = useRef<
    | ((
        data: Uint8ClampedArray,
        width: number,
        height: number,
        options?: {
          inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst'
        }
      ) => { data: string } | null)
    | null
  >(null)
  const isLoadingLibRef = useRef(false)
  const busyRef = useRef(false)
  const frameCountRef = useRef(0)
  // null = ainda não testado; false = indisponível (ex.: Safari do iOS)
  const nativeSupportRef = useRef<boolean | null>(null)

  // Use ref to stabilize the callback identity
  const onScanRef = useRef(onScan)

  // Update ref when prop changes
  useEffect(() => {
    onScanRef.current = onScan
  }, [onScan])

  const stopScanning = useCallback(() => {
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current)
      scanIntervalRef.current = null
    }
  }, [])

  const processFrame = useCallback(
    async (video: HTMLVideoElement) => {
      // Evita sobreposição: no iPhone o jsQR pode levar mais que o intervalo
      if (busyRef.current) return
      if (!canvasRef.current || video.readyState < video.HAVE_CURRENT_DATA) return
      if (!video.videoWidth || !video.videoHeight) return

      const canvas = canvasRef.current
      const context = canvas.getContext('2d', {
        willReadFrequently: true,
        alpha: false,
      }) as CanvasRenderingContext2D | null
      if (!context) return

      busyRef.current = true
      frameCountRef.current++
      try {
        let qrData: string | null = null

        // 1. BarcodeDetector nativo (Chrome/Android). O Safari do iOS não tem
        //    ou não suporta qr_code; nesse caso desistimos dele de vez.
        if (nativeSupportRef.current !== false && 'BarcodeDetector' in window) {
          try {
            if (!barcodeDetectorRef.current) {
              const Ctor = (
                window as Window &
                  typeof globalThis & {
                    BarcodeDetector: {
                      new (opts?: unknown): BarcodeDetector
                      getSupportedFormats?: () => Promise<string[]>
                    }
                  }
              ).BarcodeDetector
              const formats = (await Ctor.getSupportedFormats?.()) ?? ['qr_code']
              if (!formats.includes('qr_code')) throw new Error('qr_code não suportado')
              barcodeDetectorRef.current = new Ctor({ formats: ['qr_code'] })
              nativeSupportRef.current = true
            }
            const barcodes = await barcodeDetectorRef.current.detect(video)
            if (barcodes.length > 0) qrData = barcodes[0].rawValue
          } catch (e) {
            nativeSupportRef.current = false
            barcodeDetectorRef.current = null
            qrLogger.debug('[QR-SCANNER] BarcodeDetector indisponível, usando jsQR')
          }
        }

        // 2. jsQR (iPhone e navegadores sem leitor nativo)
        if (!qrData) {
          if (!jsQRRef.current) {
            if (isLoadingLibRef.current) return
            isLoadingLibRef.current = true
            try {
              const { default: jsQR } = await import('jsqr')
              jsQRRef.current = jsQR
            } finally {
              isLoadingLibRef.current = false
            }
          }

          const region = scanRegion(video.videoWidth, video.videoHeight, frameCountRef.current)
          if (canvas.width !== region.outW || canvas.height !== region.outH) {
            canvas.width = region.outW
            canvas.height = region.outH
          }
          context.drawImage(
            video,
            region.sx,
            region.sy,
            region.sw,
            region.sh,
            0,
            0,
            region.outW,
            region.outH
          )
          const imageData = context.getImageData(0, 0, region.outW, region.outH)
          const code = jsQRRef.current(imageData.data, imageData.width, imageData.height, {
            // O QR do quiosque é escuro sobre claro; inverter só a cada 4 quadros
            // para não dobrar o custo em todo quadro.
            inversionAttempts: frameCountRef.current % 4 === 0 ? 'attemptBoth' : 'dontInvert',
          })
          if (code?.data) qrData = code.data
        }

        if (qrData) {
          qrLogger.debug('[QR-SCANNER] QR code capturado, iniciando validação')

          const formatVal = validateQRFormat(qrData)
          const securityVal = validateQRSecurity(qrData)

          setValidation(formatVal)

          // Validação de segurança crítica
          if (!securityVal.isSafe && securityVal.risks.some((r) => r.includes('malicioso'))) {
            qrLogger.security('Ataque de QR Code detectado', {
              risks: securityVal.risks,
              qrLength: qrData.length,
            })
            setLastError('QR code bloqueado por segurança: código malicioso detectado')
            return // Mantém o scanner aberto para tentar outro, mas bloqueia este
          }

          // Validação de formato para o sistema Chronos
          if (!formatVal.isValid) {
            qrLogger.warn('[QR-SCANNER] QR code inválido para este sistema', {
              type: formatVal.type,
              error: formatVal.error,
            })
            reportAttendanceError(
              'QR_WRONG_CODE',
              formatVal.error || 'QR code não é do Chronos',
              `tipo=${formatVal.type}`
            )
            // Não chamamos onScan e NÃO paramos o scanner
            // O estado de validation já fará a UI mostrar o erro
            return
          }

          qrLogger.info('[QR-SCANNER] QR code válido e seguro detectado', {
            machineId: formatVal.machineId,
            type: formatVal.type,
          })

          onScanRef.current(qrData)
          stopScanning()
        }
      } catch (e) {
        qrLogger.warn('[QR-SCANNER] Erro ao processar quadro', { error: e })
      } finally {
        busyRef.current = false
      }
    },
    [stopScanning]
  )

  const startScanning = useCallback(
    (video: HTMLVideoElement) => {
      stopScanning()
      if (!enabled) return

      // 250ms: leitura mais rápida; a trava busyRef impede acúmulo de quadros
      scanIntervalRef.current = setInterval(() => {
        void processFrame(video)
      }, 250)
    },
    [enabled, processFrame, stopScanning]
  )

  useEffect(() => {
    if (!enabled) stopScanning()
    return () => stopScanning()
  }, [enabled, stopScanning])

  return {
    canvasRef,
    validation,
    lastError,
    setLastError,
    startScanning,
    stopScanning,
  }
}
