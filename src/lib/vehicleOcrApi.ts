import { auth } from '../firebase';

export type VehicleOcrDetectedType =
  | 'chassi_completo'
  | 'chassi_vidro'
  | 'placa'
  | 'nenhum';

export interface VehicleVisionOcrResponse {
  ok: boolean;
  bestCode: string;
  detectedType: VehicleOcrDetectedType;
  confidence: 'alta' | 'media' | 'baixa';
  fullVin: string;
  glassVin: string;
  plate: string;
  candidates: string[];
  error?: string;
}

/**
 * Attempts an instant (~20ms) hardware-accelerated native BarcodeDetector scan
 * when supported by the browser (Chrome/Android/Edge). Returns empty string if
 * unavailable or if no barcode/QR is found.
 */
export async function tryFastNativeBarcodeDetect(
  source: ImageBitmap | HTMLCanvasElement | HTMLVideoElement
): Promise<string> {
  try {
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (src: ImageBitmap | HTMLCanvasElement | HTMLVideoElement) => Promise<
            Array<{ rawValue?: string }>
          >;
        };
      }
    ).BarcodeDetector;
    if (!DetectorCtor) return '';
    const detector = new DetectorCtor({
      formats: ['code_128', 'code_39', 'qr_code', 'data_matrix', 'ean_13', 'itf'],
    });
    const results = await detector.detect(source);
    const hit = results.find((r) => r.rawValue && r.rawValue.trim().length >= 5);
    return hit?.rawValue?.trim() || '';
  } catch {
    return '';
  }
}

/**
 * Resizes an image file to at most `maxDimension` px on its longest side
 * using hardware-accelerated createImageBitmap (or objectURL fallback)
 * and returns a compact JPEG base64 (~80-150 KB) for rapid 4G upload and fast OCR.
 */
export async function compressImageFileToJpegBase64(
  file: File,
  maxDimension = 1024
): Promise<{ imageBase64: string; mimeType: string; nativeBarcode?: string }> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Navegador sem suporte a captura de imagem.');
  }

  let nativeBarcode = '';

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height, 1));
      const targetW = Math.max(1, Math.round(bitmap.width * scale));
      const targetH = Math.max(1, Math.round(bitmap.height * scale));
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
      nativeBarcode = await tryFastNativeBarcodeDetect(canvas);
    } finally {
      bitmap.close();
    }
  } else {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Não foi possível abrir a imagem selecionada.'));
        el.src = objectUrl;
      });
      const naturalW = img.naturalWidth || img.width;
      const naturalH = img.naturalHeight || img.height;
      const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH, 1));
      const targetW = Math.max(1, Math.round(naturalW * scale));
      const targetH = Math.max(1, Math.round(naturalH * scale));
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.drawImage(img, 0, 0, targetW, targetH);
      nativeBarcode = await tryFastNativeBarcodeDetect(canvas);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const jpegUrl = canvas.toDataURL('image/jpeg', 0.78);
  const base64 = jpegUrl.replace(/^data:image\/jpeg;base64,/, '');
  return { imageBase64: base64, mimeType: 'image/jpeg', nativeBarcode };
}

/**
 * Captures the current frame directly from the live camera <video>
 * sized cleanly for fast upload and crisp plate/VIN OCR.
 */
export function captureVideoFrameToJpegBase64(
  videoEl: HTMLVideoElement,
  maxDimension = 1024
): { imageBase64: string; mimeType: string } {
  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  if (!vw || !vh) {
    throw new Error('A câmera ainda está inicializando. Aguarde um instante e tente novamente.');
  }

  const scale = Math.min(1, maxDimension / Math.max(vw, vh, 1));
  const targetW = Math.max(1, Math.round(vw * scale));
  const targetH = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Navegador sem suporte a captura de quadro da câmera.');
  }
  ctx.drawImage(videoEl, 0, 0, targetW, targetH);

  const jpegUrl = canvas.toDataURL('image/jpeg', 0.8);
  const base64 = jpegUrl.replace(/^data:image\/jpeg;base64,/, '');
  return { imageBase64: base64, mimeType: 'image/jpeg' };
}

/**
 * Calls the server-side Gemini Vision OCR endpoint (/api/ocr-vehicle)
 * authenticated with the signed-in user's Firebase ID token.
 */
export async function recognizeVehicleCodeFromServer(params: {
  imageBase64: string;
  mimeType: string;
}): Promise<VehicleVisionOcrResponse> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Faça login para usar a leitura inteligente de placa e chassi.');
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch('/api/ocr-vehicle', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<VehicleVisionOcrResponse>;
  if (!res.ok || !data.ok) {
    throw new Error(
      data.error || 'Não foi possível ler a placa ou o chassi nesta foto.'
    );
  }

  return {
    ok: true,
    bestCode: data.bestCode || '',
    detectedType: data.detectedType || 'nenhum',
    confidence: data.confidence || 'baixa',
    fullVin: data.fullVin || '',
    glassVin: data.glassVin || '',
    plate: data.plate || '',
    candidates: Array.isArray(data.candidates) ? data.candidates : [],
  };
}
