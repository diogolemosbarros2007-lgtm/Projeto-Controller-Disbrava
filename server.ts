import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  acknowledgeSyncedBatches,
  claimOrRotateApiKey,
  getApiKeyStatus,
  getDealerNetDashboardStatus,
  getLatestDatabaseSnapshot,
  getPendingSyncBatches,
  logSyncError,
  saveIncomingSyncBatches,
  verifyDealerNetApiKey,
} from './server/dealernetDb.ts';
import {
  buildDealerNetTestPayload,
  normalizeDealerNetJsonPayload,
  normalizeDealerNetSpreadsheetBuffer,
  SERVER_OFFICIAL_UNITS,
} from './server/dealernetNormalizer.ts';
import { recognizeVehicleCodeFromImage } from './server/vehicleVisionOcr.ts';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

interface VerifiedManager {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'gerente';
}

const DEFAULT_ORG_ID = 'disbrava-grupo';

function loadFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();

function extractBearerToken(req: express.Request): string {
  const authHeader = req.header('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function extractApiKey(req: express.Request): string {
  const direct = (req.header('x-api-key') || '').trim();
  if (direct) return direct;
  return extractBearerToken(req);
}

/**
 * Verifies the caller's Firebase ID token using Google Identity Toolkit and checks
 * that the authenticated user is an active Admin or Gerente in Firestore using
 * their own ID token (no service-account IAM needed; enforces firestore.rules).
 */
async function verifyAuthenticatedManager(
  req: express.Request
): Promise<{ ok: true; user: VerifiedManager } | { ok: false; status: number; error: string }> {
  const idToken = extractBearerToken(req);
  if (!idToken || idToken.length > 4096) {
    return { ok: false, status: 401, error: 'Sessão não autenticada. Faça login primeiro.' };
  }

  try {
    const lookupUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
      firebaseConfig.apiKey
    )}`;
    const lookupRes = await fetch(lookupUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(8000),
    });

    if (!lookupRes.ok) {
      return { ok: false, status: 401, error: 'Token de sessão inválido ou expirado.' };
    }

    const lookupData = (await lookupRes.json()) as {
      users?: Array<{ localId?: string; email?: string; displayName?: string }>;
    };
    const fbUser = lookupData.users?.[0];
    if (!fbUser?.localId) {
      return { ok: false, status: 401, error: 'Usuário não autenticado.' };
    }

    const uid = fbUser.localId;
    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    const memberUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(
      dbId
    )}/documents/orgs/${encodeURIComponent(DEFAULT_ORG_ID)}/members/${encodeURIComponent(uid)}`;

    const memberRes = await fetch(memberUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(8000),
    });

    if (!memberRes.ok) {
      return {
        ok: false,
        status: 403,
        error: 'Apenas Administradores e Gerentes ativos podem gerenciar a API DealerNet.',
      };
    }

    const memberDoc = (await memberRes.json()) as {
      fields?: {
        role?: { stringValue?: string };
        status?: { stringValue?: string };
        name?: { stringValue?: string };
      };
    };

    const role = memberDoc.fields?.role?.stringValue || '';
    const status = memberDoc.fields?.status?.stringValue || '';
    if (status !== 'ativo' || (role !== 'admin' && role !== 'gerente')) {
      return {
        ok: false,
        status: 403,
        error: 'Permissão restrita a Administradores e Gerentes da equipe.',
      };
    }

    return {
      ok: true,
      user: {
        uid,
        email: fbUser.email || '',
        displayName: memberDoc.fields?.name?.stringValue || fbUser.displayName || fbUser.email || uid,
        role,
      },
    };
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Não foi possível validar a sessão no momento. Tente novamente.',
    };
  }
}

const ACTIVE_MEMBER_AUTH_CACHE = new Map<
  string,
  { uid: string; role: string; expiresAt: number }
>();
const ACTIVE_MEMBER_CACHE_TTL_MS = 120_000;

function hashTokenForCache(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Verifies any active authenticated member (Admin, Gerente, or Auditor)
 * for operational yard endpoints like visual plate/VIN OCR.
 */
async function verifyAuthenticatedActiveMember(
  req: express.Request
): Promise<
  | { ok: true; uid: string; role: string }
  | { ok: false; status: number; error: string }
> {
  const idToken = extractBearerToken(req);
  if (!idToken || idToken.length > 4096) {
    return { ok: false, status: 401, error: 'Sessão não autenticada. Faça login primeiro.' };
  }

  const cacheKey = hashTokenForCache(idToken);
  const now = Date.now();
  const cached = ACTIVE_MEMBER_AUTH_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { ok: true, uid: cached.uid, role: cached.role };
  }

  try {
    const lookupUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
      firebaseConfig.apiKey
    )}`;
    const lookupRes = await fetch(lookupUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(8000),
    });

    if (!lookupRes.ok) {
      ACTIVE_MEMBER_AUTH_CACHE.delete(cacheKey);
      return { ok: false, status: 401, error: 'Token de sessão inválido ou expirado.' };
    }

    const lookupData = (await lookupRes.json()) as {
      users?: Array<{ localId?: string }>;
    };
    const uid = lookupData.users?.[0]?.localId;
    if (!uid) {
      return { ok: false, status: 401, error: 'Usuário não autenticado.' };
    }

    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    const memberUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(
      dbId
    )}/documents/orgs/${encodeURIComponent(DEFAULT_ORG_ID)}/members/${encodeURIComponent(uid)}`;

    const memberRes = await fetch(memberUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(8000),
    });

    if (!memberRes.ok) {
      ACTIVE_MEMBER_AUTH_CACHE.delete(cacheKey);
      return {
        ok: false,
        status: 403,
        error: 'Usuário sem acesso ativo ao workspace do Grupo Disbrava.',
      };
    }

    const memberDoc = (await memberRes.json()) as {
      fields?: {
        role?: { stringValue?: string };
        status?: { stringValue?: string };
      };
    };

    const role = memberDoc.fields?.role?.stringValue || '';
    const status = memberDoc.fields?.status?.stringValue || '';
    if (status !== 'ativo' || (role !== 'admin' && role !== 'gerente' && role !== 'auditor')) {
      ACTIVE_MEMBER_AUTH_CACHE.delete(cacheKey);
      return {
        ok: false,
        status: 403,
        error: 'Apenas operadores ativos (Auditor, Gerente ou Admin) podem usar a leitura visual.',
      };
    }

    if (ACTIVE_MEMBER_AUTH_CACHE.size > 300) {
      for (const [k, v] of ACTIVE_MEMBER_AUTH_CACHE) {
        if (v.expiresAt <= now) ACTIVE_MEMBER_AUTH_CACHE.delete(k);
      }
    }
    ACTIVE_MEMBER_AUTH_CACHE.set(cacheKey, {
      uid,
      role,
      expiresAt: now + ACTIVE_MEMBER_CACHE_TTL_MS,
    });

    return { ok: true, uid, role };
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Não foi possível validar sua sessão no momento. Tente novamente.',
    };
  }
}

function requireApiKey(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const status = getApiKeyStatus();
  if (!status.configured) {
    res.status(503).json({
      ok: false,
      error:
        'A chave da API DealerNet ainda não foi configurada no painel do Controller Disbrava.',
    });
    return;
  }

  const provided = extractApiKey(req);
  if (!verifyDealerNetApiKey(provided)) {
    res.status(401).json({
      ok: false,
      error: 'Chave da API inválida ou ausente. Envie no cabeçalho X-API-Key.',
    });
    return;
  }

  next();
}

async function startServer(): Promise<void> {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Parse JSON and raw binary spreadsheet uploads (DealerNet .xlsx/.xls/.csv)
  app.use(express.json({ limit: '15mb' }));
  app.use(
    express.raw({
      limit: '15mb',
      type: [
        'application/octet-stream',
        'text/csv',
        'application/csv',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel',
      ],
    })
  );

  // =========================================================================
  // HEALTH CHECK
  // =========================================================================
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'controller-disbrava-api' });
  });

  // =========================================================================
  // VISUAL VEHICLE OCR (License Plate, Etched Glass VIN, Full 17-char VIN)
  // =========================================================================
  app.post('/api/ocr-vehicle', async (req, res) => {
    const authCheck = await verifyAuthenticatedActiveMember(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
    const mimeType =
      typeof body.mimeType === 'string' && body.mimeType.trim()
        ? body.mimeType.trim()
        : 'image/jpeg';

    if (!imageBase64) {
      res.status(400).json({ ok: false, error: 'Nenhuma imagem recebida para leitura.' });
      return;
    }

    try {
      const result = await recognizeVehicleCodeFromImage({ imageBase64, mimeType });
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      console.error('[api/ocr-vehicle] error:', err);
      const rawMsg = err instanceof Error ? err.message : '';
      const status =
        rawMsg.includes('API_KEY') || rawMsg.includes('PERMISSION_DENIED')
          ? 503
          : rawMsg.includes('Formato de imagem') || rawMsg.includes('tamanho máximo')
          ? 400
          : 502;
      res.status(status).json({
        ok: false,
        error:
          status === 400
            ? rawMsg
            : 'Não foi possível processar a leitura da imagem no momento. Tente novamente ou digite o código.',
      });
    }
  });

  // =========================================================================
  // EXTERNAL DEALERNET INTEGRATION ENDPOINTS (Protected by X-API-Key)
  // =========================================================================
  app.post('/api/dealernet/sync', requireApiKey, async (req, res) => {
    const unitHint = (req.header('x-unit-id') || req.header('x-unidade') || '').trim();
    const replaceAllHeader = (req.header('x-replace-all') || '').toLowerCase() === 'true';
    const fileNameHeader = (req.header('x-filename') || 'dealernet_sync.xlsx').trim();

    try {
      let normalized;
      let sourceLabel = 'API DealerNet (JSON)';

      if (Buffer.isBuffer(req.body)) {
        sourceLabel = `API DealerNet (Arquivo: ${fileNameHeader.slice(0, 60)})`;
        normalized = normalizeDealerNetSpreadsheetBuffer(
          req.body,
          fileNameHeader,
          unitHint,
          replaceAllHeader
        );
      } else if (
        req.body &&
        typeof req.body === 'object' &&
        (req.body as Record<string, unknown>).format === 'xlsx_base64'
      ) {
        const obj = req.body as Record<string, unknown>;
        const b64 = typeof obj.contentBase64 === 'string' ? obj.contentBase64 : '';
        if (!b64) {
          res.status(400).json({
            ok: false,
            error: 'Campo contentBase64 ausente para envio de planilha em Base64.',
          });
          return;
        }
        const fName =
          typeof obj.fileName === 'string' && obj.fileName.trim()
            ? obj.fileName.trim()
            : fileNameHeader;
        const buf = Buffer.from(b64, 'base64');
        sourceLabel = `API DealerNet (Planilha Base64: ${fName.slice(0, 50)})`;
        normalized = normalizeDealerNetSpreadsheetBuffer(
          buf,
          fName,
          typeof obj.unitId === 'string' ? obj.unitId : unitHint,
          obj.replaceAll === true || replaceAllHeader
        );
      } else {
        normalized = normalizeDealerNetJsonPayload(req.body, unitHint);
        if (replaceAllHeader) normalized.replaceAll = true;
      }

      if (normalized.batches.length === 0) {
        const msg =
          normalized.warnings[0] ||
          'Nenhum veículo válido com chassi e unidade oficial reconhecida foi encontrado no envio.';
        logSyncError(sourceLabel, msg);
        res.status(400).json({
          ok: false,
          error: msg,
          ignoredCount: normalized.ignoredCount,
          validUnitIds: SERVER_OFFICIAL_UNITS.map((u) => ({ id: u.id, name: u.name })),
        });
        return;
      }

      const saved = saveIncomingSyncBatches({
        batches: normalized.batches,
        replaceAll: normalized.replaceAll,
        sourceLabel,
      });

      // Automatically push directly to Firestore unitInventories so mobile/PC clients get updates instantly without manual sync button
      try {
        const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
        const autoActor = `Robô DealerNet (${sourceLabel})`;

        for (const b of normalized.batches) {
          const docId = b.unitId.replace(/[^a-z0-9-]/g, '').slice(0, 40) || 'unidade';
          const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            firebaseConfig.projectId
          )}/databases/${encodeURIComponent(
            dbId
          )}/documents/orgs/${encodeURIComponent(DEFAULT_ORG_ID)}/unitInventories/${encodeURIComponent(docId)}`;

          const sanitizedVehicles = b.vehicles.slice(0, 1500).map((v) => ({
            empresa: (v.empresa || b.unitName).slice(0, 80),
            localizacao: (v.localizacao || b.unitName).slice(0, 80),
            tipoEstoque: (v.tipoEstoque || '').slice(0, 80),
            modelo: (v.modelo || 'Modelo não informado').slice(0, 120),
            chassi: (v.chassi || '').trim().toUpperCase().slice(0, 30),
            placa: (v.placa || '').trim().toUpperCase().slice(0, 16),
            codigo: (v.codigo || '').slice(0, 30),
            cor: (v.cor || '').slice(0, 60),
            km: Number.isFinite(v.km) ? Math.max(0, Math.round(v.km)) : 0,
            dias: Number.isFinite(v.dias) ? Math.max(0, Math.round(v.dias)) : 0,
            dataChegada: (v.dataChegada || '').slice(0, 20),
            emTransito: Boolean(v.emTransito),
            unitId: b.unitId,
            unitName: b.unitName,
          }));

          const firestoreFields = {
            ownerId: { stringValue: 'dealernet_api_bot' },
            unitId: { stringValue: b.unitId },
            unitName: { stringValue: b.unitName },
            brand: { stringValue: b.unitId.startsWith('gm') ? 'GM' : b.unitId.startsWith('hmb') ? 'HMB' : b.unitId.startsWith('byd') ? 'BYD' : 'PDV' },
            inventoryDate: { stringValue: b.inventoryDate || new Date().toLocaleDateString('pt-BR') },
            sourceFileName: { stringValue: b.sourceFileName || 'dealernet_sync.xlsx' },
            reportedTotal: { integerValue: String(b.reportedTotal ?? sanitizedVehicles.length) },
            vehicleCount: { integerValue: String(sanitizedVehicles.length) },
            totalValorNE: { doubleValue: 0 },
            totalValorContabil: { doubleValue: 0 },
            vehicles: {
              arrayValue: {
                values: sanitizedVehicles.map((v) => ({
                  mapValue: {
                    fields: {
                      empresa: { stringValue: v.empresa },
                      localizacao: { stringValue: v.localizacao },
                      tipoEstoque: { stringValue: v.tipoEstoque },
                      modelo: { stringValue: v.modelo },
                      chassi: { stringValue: v.chassi },
                      placa: { stringValue: v.placa },
                      codigo: { stringValue: v.codigo },
                      cor: { stringValue: v.cor },
                      km: { integerValue: String(v.km) },
                      dias: { integerValue: String(v.dias) },
                      dataChegada: { stringValue: v.dataChegada },
                      emTransito: { booleanValue: v.emTransito },
                      unitId: { stringValue: v.unitId },
                      unitName: { stringValue: v.unitName },
                    },
                  },
                })),
              },
            },
            updatedByName: { stringValue: autoActor.slice(0, 100) },
            updatedAt: { timestampValue: new Date().toISOString() },
            createdAt: { timestampValue: new Date().toISOString() },
          };

          // Try patch first, if not exists do post
          const patchRes = await fetch(`${docUrl}?updateMask.fieldPaths=vehicles&updateMask.fieldPaths=vehicleCount&updateMask.fieldPaths=reportedTotal&updateMask.fieldPaths=inventoryDate&updateMask.fieldPaths=sourceFileName&updateMask.fieldPaths=updatedByName&updateMask.fieldPaths=updatedAt`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: firestoreFields }),
            signal: AbortSignal.timeout(10000),
          });

          if (!patchRes.ok) {
            await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/orgs/${encodeURIComponent(DEFAULT_ORG_ID)}/unitInventories?documentId=${encodeURIComponent(docId)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ fields: firestoreFields }),
              signal: AbortSignal.timeout(10000),
            });
          }
        }

        acknowledgeSyncedBatches(saved.batchIds, autoActor);
      } catch (autoErr) {
        console.error('[dealernet/sync] Auto-sync to Firestore warning:', autoErr);
      }

      res.status(200).json({
        ok: true,
        message: 'Estoque DealerNet recebido e sincronizado na nuvem (Firestore) com sucesso.',
        batchIds: saved.batchIds,
        unitsReceived: saved.unitIds,
        totalVehicles: saved.totalVehicles,
        ignoredCount: normalized.ignoredCount,
        warnings: normalized.warnings,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro interno ao processar envio.';
      logSyncError('API DealerNet', msg);
      res.status(500).json({ ok: false, error: 'Erro interno ao processar o envio do estoque.' });
    }
  });

  app.get('/api/dealernet/inventory', requireApiKey, (_req, res) => {
    const units = getLatestDatabaseSnapshot();
    res.json({
      ok: true,
      unitsCount: units.length,
      totalVehicles: units.reduce((sum, u) => sum + u.vehicleCount, 0),
      units,
      officialUnitIds: SERVER_OFFICIAL_UNITS.map((u) => ({ id: u.id, name: u.name })),
    });
  });

  // =========================================================================
  // MANAGER / ADMIN CONTROL PANEL ENDPOINTS (Protected by Firebase Auth RBAC)
  // =========================================================================
  app.get('/api/dealernet/status', async (req, res) => {
    const authCheck = await verifyAuthenticatedManager(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    const dashboard = getDealerNetDashboardStatus();
    res.json({
      ok: true,
      ...dashboard,
      officialUnits: SERVER_OFFICIAL_UNITS.map((u) => ({ id: u.id, name: u.name, brand: u.brand })),
    });
  });

  app.post('/api/dealernet/key/claim', async (req, res) => {
    const authCheck = await verifyAuthenticatedManager(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }

    const customKey =
      req.body && typeof req.body === 'object' && typeof (req.body as Record<string, unknown>).customKey === 'string'
        ? String((req.body as Record<string, unknown>).customKey)
        : undefined;

    const result = claimOrRotateApiKey({
      actorLabel: authCheck.user.displayName,
      allowReplaceExisting: false,
      customKey,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json({
      ok: true,
      apiKey: result.plainKey,
      keyPrefix: result.keyPrefix,
    });
  });

  app.post('/api/dealernet/key/rotate', async (req, res) => {
    const authCheck = await verifyAuthenticatedManager(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (authCheck.user.role !== 'admin') {
      res.status(403).json({
        ok: false,
        error: 'Apenas Administradores podem rotacionar a chave secreta da API.',
      });
      return;
    }

    const result = claimOrRotateApiKey({
      actorLabel: authCheck.user.displayName,
      allowReplaceExisting: true,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(200).json({
      ok: true,
      apiKey: result.plainKey,
      keyPrefix: result.keyPrefix,
    });
  });

  app.get('/api/dealernet/pending', async (req, res) => {
    const authCheck = await verifyAuthenticatedManager(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    const batches = getPendingSyncBatches();
    res.json({ ok: true, batches });
  });

  app.post('/api/dealernet/ack', async (req, res) => {
    const authCheck = await verifyAuthenticatedManager(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }

    const rawIds =
      req.body && typeof req.body === 'object' && Array.isArray((req.body as Record<string, unknown>).batchIds)
        ? ((req.body as Record<string, unknown>).batchIds as unknown[])
        : [];
    const batchIds = rawIds
      .map((v) => Number(v))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 50);

    const updated = acknowledgeSyncedBatches(batchIds, authCheck.user.displayName);
    res.json({ ok: true, updated });
  });

  app.post('/api/dealernet/test-sync', async (req, res) => {
    const authCheck = await verifyAuthenticatedManager(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }

    const samplePayload = buildDealerNetTestPayload();
    const normalized = normalizeDealerNetJsonPayload(samplePayload);
    const saved = saveIncomingSyncBatches({
      batches: normalized.batches,
      replaceAll: false,
      sourceLabel: `Simulação DealerNet (${authCheck.user.displayName})`,
    });

    res.json({
      ok: true,
      batchIds: saved.batchIds,
      unitsReceived: saved.unitIds,
      totalVehicles: saved.totalVehicles,
    });
  });

  const httpServer = http.createServer(app);

  // =========================================================================
  // VITE MIDDLEWARE (DEV) OR STATIC ASSETS (PROD)
  // =========================================================================
  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';

    if (hmrDisabled) {
      // Serve a lightweight stub for /@vite/client so Vite 8 never opens an orphan WebSocket
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(
          `export function createHotContext(){return {accept(){},dispose(){},prune(){},invalidate(){},on(){},off(){},send(){},data:{}};}
export function injectQuery(u){return u;}
export function updateStyle(id,css){let el=document.querySelector('style[data-vite-dev-id="'+id+'"]');if(!el){el=document.createElement('style');el.setAttribute('data-vite-dev-id',id);document.head.appendChild(el);}el.textContent=css;}
export function removeStyle(id){document.querySelector('style[data-vite-dev-id="'+id+'"]')?.remove();}
export const ErrorOverlay = class {};`
        );
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Controller Disbrava server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
