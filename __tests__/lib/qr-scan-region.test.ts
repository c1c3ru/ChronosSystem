import { scanRegion } from '@/lib/hooks/useQRScanner'

describe('scanRegion', () => {
  it('quadro par: recorte central quadrado dentro do vídeo 1080p', () => {
    const r = scanRegion(1920, 1080, 2)
    expect(r.sw).toBe(r.sh)
    expect(r.sw).toBe(864)
    expect(r.sx).toBe(528)
    expect(r.sy).toBe(108)
    expect(r.sx + r.sw).toBeLessThanOrEqual(1920)
    expect(r.outW).toBe(720)
  })

  it('quadro ímpar: quadro inteiro reduzido para no máximo 800px', () => {
    const r = scanRegion(1920, 1080, 1)
    expect(r).toMatchObject({ sx: 0, sy: 0, sw: 1920, sh: 1080, outW: 800, outH: 450 })
  })

  it('não amplia vídeos pequenos', () => {
    const r = scanRegion(640, 480, 1)
    expect(r.outW).toBe(640)
    expect(scanRegion(640, 480, 0).outW).toBe(384)
  })
})
