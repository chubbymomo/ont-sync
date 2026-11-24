import express, { type NextFunction, type Request, type Response } from 'express';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { OwnerAuthProvider, SCOPES, secretEquals } from './auth.js';
import type { Store } from './db.js';
import type { FoodSearch } from './foods.js';
import { buildMcpServer } from './mcp.js';
import { parseSnapshot } from './snapshot.js';

export interface AppConfig {
  publicUrl: URL;
  appToken: string;
  ownerPasswordHash: string;
  store: Store;
  foods: FoodSearch;
  today: () => string;
  log?: (msg: string) => void;
}

export function createApp(cfg: AppConfig) {
  const log = cfg.log ?? ((m: string) => console.log(m));
  const app = express();
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');

  const provider = new OwnerAuthProvider(cfg.store, cfg.ownerPasswordHash);
  const mcpUrl = new URL('/mcp', cfg.publicUrl);

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  // ---- OAuth for the MCP client (claude.ai) ------------------------------
  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: cfg.publicUrl,
      resourceServerUrl: mcpUrl,
      scopesSupported: SCOPES,
      resourceName: 'OpenNutriTracker',
    }),
  );
  app.post('/oauth/login', express.urlencoded({ extended: false, limit: '10kb' }), provider.handleLogin);

  // ---- MCP ---------------------------------------------------------------
  const bearer = requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
  });
  app.post('/mcp', bearer, express.json({ limit: '1mb' }), async (req, res) => {
    const server = buildMcpServer({ store: cfg.store, foods: cfg.foods, today: cfg.today });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      log(`MCP request failed: ${(error as Error).stack ?? error}`);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      }
    }
  });
  const notAllowed = (_req: Request, res: Response) => {
    res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
  };
  app.get('/mcp', bearer, notAllowed);
  app.delete('/mcp', bearer, notAllowed);

  // ---- the phone app -------------------------------------------------------
  const appAuth = (req: Request, res: Response, next: NextFunction) => {
    const header = req.get('authorization') ?? '';
    const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!presented || !secretEquals(presented, cfg.appToken)) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    next();
  };
  const api = express.Router();
  api.use(appAuth);

  api.post('/snapshot', express.json({ limit: '100mb' }), (req, res) => {
    try {
      const snapshot = parseSnapshot(req.body);
      cfg.store.saveSnapshot(JSON.stringify(snapshot), snapshot.generatedAt);
      log(`snapshot: ${snapshot.intakes.length} intakes, ${snapshot.weights.length} weights`);
      res.json({ ok: true, pending: cfg.store.inbox('pending').length });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });

  api.get('/inbox', (_req, res) => {
    res.json({ items: cfg.store.inbox('pending', 200).map(({ id, kind, payload, createdAt }) => ({ id, kind, payload, createdAt })) });
  });

  api.post('/inbox/:id/ack', express.json({ limit: '64kb' }), (req, res) => {
    const status = req.body?.status === 'failed' ? 'failed' : 'applied';
    const result = typeof req.body?.result === 'string' ? req.body.result.slice(0, 2000) : null;
    const ok = cfg.store.resolve(String(req.params.id), status, result);
    res.status(ok ? 200 : 404).json({ ok });
  });

  api.get('/status', (_req, res) => {
    const latest = cfg.store.latestSnapshot();
    res.json({ lastSnapshotAt: latest?.receivedAt ?? null, pending: cfg.store.inbox('pending').length });
  });

  app.use('/api/v1', api);
  return app;
}
