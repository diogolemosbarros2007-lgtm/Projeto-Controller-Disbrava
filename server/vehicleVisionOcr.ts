import { GoogleGenAI } from '@google/genai';

export type VehicleOcrDetectedType =
  | 'chassi_completo'
  | 'chassi_vidro'
  | 'placa'
  | 'nenhum';

export interface VehicleVisionOcrResult {
  bestCode: string;
  detectedType: VehicleOcrDetectedType;
  confidence: 'alta' | 'media' | 'baixa';
  fullVin: string;
  glassVin: string;
  plate: string;
  candidates: string[];
}

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

let cachedAi: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'Chave GEMINI_API_KEY não configurada no servidor. Verifique Settings > Secrets.'
    );
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAi;
}

function cleanAlnum(raw: unknown): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function toLetterChar(ch: string): string {
  switch (ch) {
    case '0':
      return 'O';
    case '1':
      return 'I';
    case '2':
      return 'Z';
    case '4':
      return 'A';
    case '5':
      return 'S';
    case '6':
      return 'G';
    case '8':
      return 'B';
    default:
      return ch;
  }
}

function toDigitChar(ch: string): string {
  switch (ch) {
    case 'O':
    case 'Q':
    case 'D':
      return '0';
    case 'I':
    case 'L':
      return '1';
    case 'Z':
      return '2';
    case 'A':
      return '4';
    case 'S':
      return '5';
    case 'G':
      return '6';
    case 'T':
      return '7';
    case 'B':
      return '8';
    default:
      return ch;
  }
}

/**
 * Normalizes a Brazilian license plate (Mercosul LLLNLNN or Old LLLNNNN),
 * fixing common OCR confusions (O/0, I/1, S/5, B/8) by character position.
 */
export function normalizeBrazilianPlate(raw: string): string {
  const s = cleanAlnum(raw);
  if (s.length !== 7) return '';

  // Try Mercosul (LLL N L NN) if 5th char is letter or clearly non-digit
  const mercosul = [
    toLetterChar(s[0]),
    toLetterChar(s[1]),
    toLetterChar(s[2]),
    toDigitChar(s[3]),
    toLetterChar(s[4]),
    toDigitChar(s[5]),
    toDigitChar(s[6]),
  ].join('');

  // Try Old format (LLL NNNN)
  const oldPlate = [
    toLetterChar(s[0]),
    toLetterChar(s[1]),
    toLetterChar(s[2]),
    toDigitChar(s[3]),
    toDigitChar(s[4]),
    toDigitChar(s[5]),
    toDigitChar(s[6]),
  ].join('');

  const isCharLetter = (c: string) => c >= 'A' && c <= 'Z';
  const isCharDigit = (c: string) => c >= '0' && c <= '9';

  // If 5th raw char is strictly a letter A-Z (except ambiguous O/I/S/B/Z/G when old plate?), prefer Mercosul
  if (isCharLetter(s[4]) && /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(mercosul)) {
    return mercosul;
  }
  if (isCharDigit(s[4]) && /^[A-Z]{3}[0-9]{4}$/.test(oldPlate)) {
    return oldPlate;
  }
  if (/^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(mercosul)) {
    return mercosul;
  }
  if (/^[A-Z]{3}[0-9]{4}$/.test(oldPlate)) {
    return oldPlate;
  }
  return '';
}

/**
 * Normalizes a 17-character VIN (ISO 3779 forbids I, O, Q).
 */
export function normalizeFullVin(raw: string): string {
  const s = cleanAlnum(raw)
    .replace(/O/g, '0')
    .replace(/Q/g, '0')
    .replace(/I/g, '1');
  if (s.length === 17 && /^[A-HJ-NPR-Z0-9]{17}$/.test(s)) {
    return s;
  }
  return '';
}

/**
 * Normalizes etched/sandblasted glass VIS chassi suffix (usually 6-10 chars,
 * e.g. TB157697, G123456, 8A123456). Last 6 characters are typically digits,
 * with 1-3 letters/digits before them.
 */
export function normalizeGlassVin(raw: string): string {
  const s = cleanAlnum(raw)
    .replace(/O/g, '0')
    .replace(/Q/g, '0')
    .replace(/I/g, '1');
  if (s.length < 6 || s.length > 12) return '';
  if (!/\d{4,}/.test(s)) return '';
  return s;
}

const SYSTEM_INSTRUCTION = `Você é um leitor óptico (OCR) automotivo especializado em auditoria física de estoque de concessionárias brasileiras.
Sua tarefa é examinar a foto de um veículo, placa, para-brisa, vidro lateral, etiqueta de porta ou chaveiro e extrair com máxima precisão:
1. fullVin: chassi completo de 17 caracteres (ex.: 9BGEY43T0TB157697). Lembre que VIN nunca usa letras I, O ou Q (use 1 e 0).
2. glassVin: gravação do chassi no vidro (VIS), geralmente entre asteriscos como *TB157697* ou *G123456* (comumente 1 ou 2 letras + 6 números, mas pode variar de 6 a 10 caracteres alfanuméricos). Remova asteriscos e espaços.
3. plate: placa brasileira, padrão Mercosul (3 letras, 1 número, 1 letra, 2 números — ex.: SZW0F09) ou padrão antigo (3 letras e 4 números — ex.: ABC1234). Ignore as palavras BRASIL, BR ou nome da cidade/estado.

Regras importantes:
- Se na mesma foto do vidro aparecerem tanto o chassi completo de 17 dígitos quanto a gravação curta no vidro (ex.: *TB157697* e 9BGEY43T0TB157697), preencha AMBOS os campos (fullVin e glassVin) e confira se o final do fullVin bate com o glassVin para eliminar dúvidas de reflexo!
- Não invente caracteres que não existam na imagem. Se não houver placa nem chassi legível, devolva strings vazias e detectedType = "nenhum".
- Responda estritamente no JSON especificado.`;

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    fullVin: {
      type: 'string',
      description: 'Chassi completo de 17 caracteres se visível na imagem, senão string vazia.',
    },
    glassVin: {
      type: 'string',
      description: 'Chassi curto gravado no vidro (ex: TB157697 ou G123456) sem asteriscos, senão string vazia.',
    },
    plate: {
      type: 'string',
      description: 'Placa brasileira de 7 caracteres sem hífen (ex: SZW0F09), senão string vazia.',
    },
    detectedType: {
      type: 'string',
      enum: ['chassi_completo', 'chassi_vidro', 'placa', 'nenhum'],
      description: 'Tipo principal identificado na foto.',
    },
    confidence: {
      type: 'string',
      enum: ['alta', 'media', 'baixa'],
      description: 'Nível de confiança da leitura visual.',
    },
  },
  required: ['fullVin', 'glassVin', 'plate', 'detectedType', 'confidence'],
};

export async function recognizeVehicleCodeFromImage(params: {
  imageBase64: string;
  mimeType: string;
}): Promise<VehicleVisionOcrResult> {
  const mimeType = params.mimeType.toLowerCase().trim();
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error('Formato de imagem inválido. Use JPEG, PNG ou WebP.');
  }

  const cleanedBase64 = params.imageBase64
    .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
    .trim();

  if (!cleanedBase64 || cleanedBase64.length > 8_500_000) {
    throw new Error('Imagem ausente ou acima do tamanho máximo permitido (6 MB).');
  }

  const ai = getGeminiClient();

  const requestInput = [
    {
      type: 'image' as const,
      mime_type: mimeType,
      data: cleanedBase64,
    },
    {
      type: 'text' as const,
      text: 'Leia a placa do veículo e/ou o chassi (completo de 17 dígitos e/ou gravação curta no vidro) presentes nesta imagem e retorne o JSON.',
    },
  ];

  const responseFormat = {
    type: 'text' as const,
    mime_type: 'application/json' as const,
    schema: RESPONSE_SCHEMA,
  };

  const attempts: Array<{ model: string; thinkingLevel?: 'low' }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: 'low' },
    { model: 'gemini-3.5-flash-lite' },
  ];

  let interaction: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
  let lastError: unknown = null;

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    try {
      interaction = await ai.interactions.create({
        model: attempt.model,
        system_instruction: SYSTEM_INSTRUCTION,
        input: requestInput,
        ...(attempt.thinkingLevel
          ? { generation_config: { thinking_level: attempt.thinkingLevel } }
          : {}),
        response_format: responseFormat,
        store: false,
      });
      break;
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const isTransient =
        errMsg.includes('503') ||
        errMsg.includes('high demand') ||
        errMsg.includes('service_unavailable') ||
        errMsg.includes('429') ||
        errMsg.includes('RESOURCE_EXHAUSTED');
      if (!isTransient || i === attempts.length - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  if (!interaction) {
    throw lastError ?? new Error('Falha ao consultar o serviço de leitura visual.');
  }

  const rawText = (interaction.output_text ?? '').trim();
  if (!rawText) {
    return {
      bestCode: '',
      detectedType: 'nenhum',
      confidence: 'baixa',
      fullVin: '',
      glassVin: '',
      plate: '',
      candidates: [],
    };
  }

  let parsed: {
    fullVin?: string;
    glassVin?: string;
    plate?: string;
    detectedType?: string;
    confidence?: string;
  };

  try {
    parsed = JSON.parse(rawText);
  } catch {
    const match = rawText.match(/\{[\s\S]*\}/);
    parsed = match ? JSON.parse(match[0]) : {};
  }

  const fullVin = normalizeFullVin(parsed.fullVin || '');
  const plate = normalizeBrazilianPlate(parsed.plate || '');
  let glassVin = normalizeGlassVin(parsed.glassVin || '');

  // If fullVin was detected and glassVin wasn't, also derive the 8-char & 7-char VIS suffixes as secondary candidates
  const candidateSet = new Set<string>();
  if (fullVin) candidateSet.add(fullVin);
  if (plate) candidateSet.add(plate);
  if (glassVin) {
    // Avoid duplicating a plate as glassVin
    if (glassVin !== plate) {
      candidateSet.add(glassVin);
    } else {
      glassVin = '';
    }
  }
  if (fullVin && !glassVin) {
    candidateSet.add(fullVin.slice(-8));
  }

  // Determine bestCode & detectedType deterministically
  let bestCode = '';
  let detectedType: VehicleOcrDetectedType = 'nenhum';

  if (fullVin) {
    bestCode = fullVin;
    detectedType = 'chassi_completo';
  } else if (plate) {
    bestCode = plate;
    detectedType = 'placa';
  } else if (glassVin) {
    bestCode = glassVin;
    detectedType = 'chassi_vidro';
  } else {
    // Fallback: if model put a valid partial VIN inside fullVin (e.g., 7-16 chars)
    const fallbackVin = normalizeGlassVin(parsed.fullVin || '');
    if (fallbackVin) {
      bestCode = fallbackVin;
      glassVin = fallbackVin;
      detectedType = 'chassi_vidro';
      candidateSet.add(fallbackVin);
    }
  }

  const confidence: 'alta' | 'media' | 'baixa' =
    parsed.confidence === 'alta' || parsed.confidence === 'media' || parsed.confidence === 'baixa'
      ? parsed.confidence
      : bestCode
      ? 'media'
      : 'baixa';

  return {
    bestCode,
    detectedType,
    confidence,
    fullVin,
    glassVin,
    plate,
    candidates: Array.from(candidateSet),
  };
}
