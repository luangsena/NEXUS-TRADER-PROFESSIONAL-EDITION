import type { Signal } from '../types'

export function signalLabel(signal: Signal) {
  if (signal === 'BUY') return 'COMPRAR'
  if (signal === 'SELL') return 'VENDER'
  return 'AGUARDAR'
}

export function signalToDirection(signal: Signal) {
  if (signal === 'BUY') return 'CALL' as const
  if (signal === 'SELL') return 'PUT' as const
  return 'WAIT' as const
}

export async function fileToDataUrl(file: File, maxSize = 1600, quality = 0.9): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Falha ao ler a imagem'))
    reader.readAsDataURL(file)
  })

  // Resize/compress via canvas to keep storage reasonable, but preserve enough detail for analysis.
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Falha ao carregar a imagem'))
    image.src = dataUrl
  })

  const scale = Math.min(1, maxSize / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return dataUrl
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)
  // PNG preserves chart colors/edges better than JPEG for analysis.
  return canvas.toDataURL('image/png')
}
