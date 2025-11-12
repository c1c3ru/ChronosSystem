'use client'

import { useRef, useEffect, useState } from 'react'
import { Camera, X, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/Button'

interface QRScannerProps {
  onScan: (data: string) => void
  isActive: boolean
  onActivate: () => void
}

// Declaração do BarcodeDetector para TypeScript
declare global {
  interface Window {
    BarcodeDetector?: any;
  }
}

export default function QRScanner({ onScan, isActive, onActivate }: QRScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const scanIntervalRef = useRef<NodeJS.Timeout | null>(null)
  
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [hasPermission, setHasPermission] = useState(false)

  useEffect(() => {
    if (isActive) {
      startCamera()
    } else {
      stopCamera()
    }

    return () => {
      stopCamera()
    }
  }, [isActive])

  const startCamera = async () => {
    try {
      setIsLoading(true)
      setError(null)
      
      console.log('📱 [CAMERA] Iniciando câmera...')
      
      // Configuração simples e compatível
      const constraints: MediaStreamConstraints = {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      }
      
      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      
      console.log('✅ [CAMERA] Stream obtido')
      
      streamRef.current = stream
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        
        const onLoaded = () => {
          console.log('📹 [CAMERA] Vídeo carregado')
          setHasPermission(true)
          setIsLoading(false)
          startScanning()
        }

        videoRef.current.addEventListener('loadeddata', onLoaded, { once: true })
        
        // Fallback timeout
        setTimeout(() => {
          if (videoRef.current && videoRef.current.readyState >= 2) {
            onLoaded()
          }
        }, 3000)
      }
      
    } catch (err: any) {
      console.error('❌ [CAMERA] Erro ao acessar câmera:', err)
      setIsLoading(false)
      
      if (err.name === 'NotAllowedError') {
        setError('Permissão da câmera negada. Permita o acesso e tente novamente.')
      } else if (err.name === 'NotFoundError') {
        setError('Nenhuma câmera encontrada neste dispositivo.')
      } else if (err.name === 'OverconstrainedError') {
        // Tentar com configuração mais simples
        try {
          const simpleStream = await navigator.mediaDevices.getUserMedia({ video: true })
          streamRef.current = simpleStream
          if (videoRef.current) {
            videoRef.current.srcObject = simpleStream
            setHasPermission(true)
            setIsLoading(false)
            startScanning()
          }
        } catch (simpleErr) {
          setError('Nenhuma câmera compatível encontrada.')
        }
      } else {
        setError(`Erro ao acessar câmera: ${err.message}`)
      }
    }
  }

  const stopCamera = () => {
    console.log('🛑 [CAMERA] Parando câmera...')
    
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current)
      scanIntervalRef.current = null
    }
    
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        track.stop()
      })
      streamRef.current = null
    }
    
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    
    setHasPermission(false)
    setIsLoading(false)
    setError(null)
  }

  const startScanning = async () => {
    if (!videoRef.current || !canvasRef.current) {
      console.log('⏸️ [QR] Scanner não iniciado - elementos não disponíveis')
      return
    }
    
    console.log('🔍 [QR] Iniciando detecção...')
    
    const canvas = canvasRef.current
    const context = canvas.getContext('2d', { willReadFrequently: true })
    const video = videoRef.current

    if (!context) {
      console.error('❌ [QR] Contexto 2D não disponível')
      return
    }

    // Aguardar vídeo estar pronto
    const waitForVideo = () => {
      return new Promise<void>((resolve) => {
        const checkReady = () => {
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            canvas.width = video.videoWidth
            canvas.height = video.videoHeight
            console.log(`🎯 [QR] Canvas configurado: ${canvas.width}x${canvas.height}`)
            resolve()
          } else {
            setTimeout(checkReady, 100)
          }
        }
        checkReady()
      })
    }

    await waitForVideo()

    // Tentar BarcodeDetector primeiro (mais eficiente)
    if (window.BarcodeDetector) {
      console.log('🔍 [QR] Usando BarcodeDetector nativo')
      
      const barcodeDetector = new window.BarcodeDetector({
        formats: ['qr_code']
      })

      scanIntervalRef.current = setInterval(async () => {
        if (!isActive || video.readyState !== video.HAVE_ENOUGH_DATA) return

        try {
          const barcodes = await barcodeDetector.detect(video)
          if (barcodes.length > 0) {
            const qrData = barcodes[0].rawValue
            console.log('✅ [QR] Código detectado:', qrData)
            onScan(qrData)
            stopCamera()
          }
        } catch (err) {
          // Ignorar erros de detecção
        }
      }, 500)

    } else {
      // Fallback para jsQR
      console.log('🔍 [QR] Usando jsQR (fallback)')
      
      try {
        // Importação dinâmica da biblioteca
        const jsQRLibrary = await import('jsqr')
        const jsQR = jsQRLibrary.default
        
        scanIntervalRef.current = setInterval(() => {
          if (!isActive || video.readyState !== video.HAVE_ENOUGH_DATA) return

          try {
            context.drawImage(video, 0, 0, canvas.width, canvas.height)
            const imageData = context.getImageData(0, 0, canvas.width, canvas.height)
            const code = jsQR(imageData.data, imageData.width, imageData.height, {
              inversionAttempts: 'dontInvert',
            })
            
            if (code) {
              console.log('✅ [QR] Código detectado via jsQR:', code.data)
              onScan(code.data)
              stopCamera()
            }
          } catch (err) {
            // Ignorar erros de detecção
          }
        }, 300)
      } catch (importError) {
        console.error('❌ [QR] Erro ao carregar jsQR:', importError)
        setError('Biblioteca de QR code não disponível.')
      }
    }
  }

  // Se não está ativo, mostrar botão para ativar
  if (!isActive) {
    return (
      <div className="text-center py-8">
        <div className="w-20 h-20 bg-gradient-to-br from-blue-500 to-purple-600 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-lg">
          <Camera className="h-10 w-10 text-white" />
        </div>
        <h3 className="text-xl font-bold text-gray-800 mb-2">Scanner QR Code</h3>
        <p className="text-gray-600 mb-6">Clique no botão abaixo para ativar a câmera</p>
        <Button
          onClick={onActivate}
          className="bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700 px-8 py-3 text-lg font-semibold shadow-lg"
        >
          <Camera className="h-5 w-5 mr-2" />
          Ativar Scanner
        </Button>
      </div>
    )
  }

  // Scanner ativo - mostrar interface da câmera
  return (
    <div className="relative bg-black rounded-lg overflow-hidden min-h-[400px] flex items-center justify-center">
      {isLoading && (
        <div className="text-center p-8">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500 mx-auto mb-2"></div>
          <p className="text-white text-sm">Iniciando câmera...</p>
        </div>
      )}
      
      {error && (
        <div className="text-center p-8">
          <AlertTriangle className="h-8 w-8 text-red-400 mx-auto mb-2" />
          <p className="text-red-400 text-sm mb-4">{error}</p>
          <Button onClick={startCamera} size="sm" className="mr-2">
            <Camera className="h-4 w-4 mr-2" />
            Tentar Novamente
          </Button>
          <Button onClick={stopCamera} variant="secondary" size="sm">
            <X className="h-4 w-4 mr-2" />
            Cancelar
          </Button>
        </div>
      )}
      
      {hasPermission && !error && !isLoading && (
        <div className="relative w-full">
          <video
            ref={videoRef}
            className="w-full h-auto bg-gray-900"
            playsInline
            muted
            autoPlay
            style={{ 
              minHeight: '300px',
              maxHeight: '400px',
              objectFit: 'cover'
            }}
          />
          
          {/* Overlay de scanning */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="border-2 border-blue-500 rounded-lg w-48 h-48 relative">
              <div className="absolute top-0 left-0 w-6 h-6 border-t-4 border-l-4 border-blue-500 rounded-tl-lg"></div>
              <div className="absolute top-0 right-0 w-6 h-6 border-t-4 border-r-4 border-blue-500 rounded-tr-lg"></div>
              <div className="absolute bottom-0 left-0 w-6 h-6 border-b-4 border-l-4 border-blue-500 rounded-bl-lg"></div>
              <div className="absolute bottom-0 right-0 w-6 h-6 border-b-4 border-r-4 border-blue-500 rounded-br-lg"></div>
              
              {/* Linha de scanning animada */}
              <div className="absolute top-1/2 left-0 right-0 h-0.5 bg-blue-500 animate-pulse">
                <div className="absolute -top-1 left-1/2 w-4 h-2 bg-blue-500 rounded-full transform -translate-x-1/2"></div>
              </div>
            </div>
          </div>
          
          {/* Botão de fechar */}
          <div className="absolute top-4 right-4">
            <Button
              onClick={stopCamera}
              variant="ghost"
              size="sm"
              className="bg-black/50 border-white/20 text-white hover:bg-black/70"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          
          <canvas
            ref={canvasRef}
            className="hidden"
          />
        </div>
      )}
      
      {/* Status */}
      {hasPermission && !error && !isLoading && (
        <div className="absolute bottom-4 left-1/2 transform -translate-x-1/2">
          <div className="bg-black/70 text-white px-4 py-2 rounded-lg text-sm">
            ✅ Scanner ativo - Aponte para o QR code
          </div>
        </div>
      )}
    </div>
  )
}

// Exportar também como named export para compatibilidade
export { QRScanner }
