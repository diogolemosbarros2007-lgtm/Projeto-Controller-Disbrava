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
 * Resizes an image file to at most `maxDimension` px on its longest side
 * and returns clean JPEG base64 (without data URI prefix) for fast 4G upload
 * while preserving crisp legibility on etched glass VINs and license plates.
 */
export async function compressImageFileToJpegBase64(
  file: File,
  maxDimension = 1400
): Promise<{ imageBase64: string; mimeType: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Não foi possível abrir a imagem selecionada.'));
    el.src = dataUrl;
  });

  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH, 1));
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Navegador sem suporte a captura de imagem.');
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const jpegUrl = canvas.toDataURL('image/jpeg', 0.88);
  const base64 = jpegUrl.replace(/^data:image\/jpeg;base64,/, '');
  return { imageBase64: base64, mimeType: 'image/jpeg' };
}

/**
 * Captures the current high-resolution frame directly from the live camera <video>.
 */
export function captureVideoFrameToJpegBase64(
  videoEl: HTMLVideoElement,
  maxDimension = 1400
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

  const jpegUrl = canvas.toDataURL('image/jpeg', 0.9);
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
