import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type InboxStatus = 'pending' | 'applied' | 'failed' | 'cancelled';

export interface InboxItem {
  id: string;
  createdAt: string;
  kind: string;
  payload: Record<string, unknown>;
  summary: string;
  status: InboxStatus;
  result: string | null;
  updatedAt: string;
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const now = () => new Date().toISOString();

/** Everything the service persists, in one SQLite file. */
export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        received_at TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS inbox (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        summary TEXT NOT NULL,
        status TEXT NOT NULL,
        result TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS oauth_clients (client_id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS oauth_codes (
        code_hash TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        challenge TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        scopes TEXT NOT NULL,
        resource TEXT,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS oauth_tokens (
        token_hash TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        client_id TEXT NOT NULL,
        scopes TEXT NOT NULL,
        resource TEXT,
        expires_at INTEGER NOT NULL
      );
    `);
  }

  // ---- snapshots -------------------------------------------------------

  saveSnapshot(json: string, generatedAt: string, keep = 30) {
    this.db
      .prepare('INSERT INTO snapshots (received_at, generated_at, json) VALUES (?, ?, ?)')
      .run(now(), generatedAt, json);
    this.db
      .prepare('DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT ?)')
      .run(keep);
  }

  latestSnapshot(): { json: string; receivedAt: string; generatedAt: string } | null {
    const row = this.db
      .prepare('SELECT json, received_at, generated_at FROM snapshots ORDER BY id DESC LIMIT 1')
      .get() as { json: string; received_at: string; generated_at: string } | undefined;
    return row ? { json: row.json, receivedAt: row.received_at, generatedAt: row.generated_at } : null;
  }

  // ---- inbox -----------------------------------------------------------

  enqueue(kind: string, payload: Record<string, unknown>, summary: string): InboxItem {
    const item: InboxItem = {
      id: randomUUID(),
      createdAt: now(),
      kind,
      payload,
      summary,
      status: 'pending',
      result: null,
      updatedAt: now(),
    };
    this.db
      .prepare(
        'INSERT INTO inbox (id, created_at, kind, payload, summary, status, result, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(item.id, item.createdAt, kind, JSON.stringify(payload), summary, item.status, null, item.updatedAt);
    return item;
  }

  inbox(status?: InboxStatus, limit = 100): InboxItem[] {
    const rows = (
      status
        ? this.db.prepare('SELECT * FROM inbox WHERE status = ? ORDER BY created_at LIMIT ?').all(status, limit)
        : this.db.prepare('SELECT * FROM inbox ORDER BY created_at DESC LIMIT ?').all(limit)
    ) as Record<string, string>[];
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      kind: r.kind,
      payload: JSON.parse(r.payload),
      summary: r.summary,
      status: r.status as InboxStatus,
      result: r.result ?? null,
      updatedAt: r.updated_at,
    }));
  }

  /** Marks a pending item done. Returns false when it was not pending. */
  resolve(id: string, status: Exclude<InboxStatus, 'pending'>, result: string | null): boolean {
    const r = this.db
      .prepare("UPDATE inbox SET status = ?, result = ?, updated_at = ? WHERE id = ? AND status = 'pending'")
      .run(status, result, now(), id);
    return Number(r.changes) > 0;
  }

  // ---- oauth -----------------------------------------------------------

  getClient(clientId: string): Record<string, unknown> | undefined {
    const row = this.db.prepare('SELECT json FROM oauth_clients WHERE client_id = ?').get(clientId) as
      | { json: string }
      | undefined;
    return row ? JSON.parse(row.json) : undefined;
  }

  putClient(client: { client_id: string }) {
    this.db
      .prepare('INSERT OR REPLACE INTO oauth_clients (client_id, json) VALUES (?, ?)')
      .run(client.client_id, JSON.stringify(client));
  }

  putCode(code: string, v: { clientId: string; challenge: string; redirectUri: string; scopes: string[]; resource?: string; ttlMs: number }) {
    this.db
      .prepare(
        'INSERT INTO oauth_codes (code_hash, client_id, challenge, redirect_uri, scopes, resource, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(sha256(code), v.clientId, v.challenge, v.redirectUri, v.scopes.join(' '), v.resource ?? null, Date.now() + v.ttlMs);
  }

  getCode(code: string) {
    const row = this.db.prepare('SELECT * FROM oauth_codes WHERE code_hash = ?').get(sha256(code)) as
      | Record<string, string | number | null>
      | undefined;
    if (!row || Number(row.expires_at) < Date.now()) return undefined;
    return {
      clientId: String(row.client_id),
      challenge: String(row.challenge),
      redirectUri: String(row.redirect_uri),
      scopes: String(row.scopes).split(' ').filter(Boolean),
      resource: row.resource === null ? undefined : String(row.resource),
    };
  }

  deleteCode(code: string) {
    this.db.prepare('DELETE FROM oauth_codes WHERE code_hash = ?').run(sha256(code));
  }

  putToken(token: string, v: { kind: 'access' | 'refresh'; clientId: string; scopes: string[]; resource?: string; ttlMs: number }) {
    this.db
      .prepare(
        'INSERT INTO oauth_tokens (token_hash, kind, client_id, scopes, resource, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(sha256(token), v.kind, v.clientId, v.scopes.join(' '), v.resource ?? null, Date.now() + v.ttlMs);
  }

  getToken(token: string, kind: 'access' | 'refresh') {
    const row = this.db
      .prepare('SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = ?')
      .get(sha256(token), kind) as Record<string, string | number | null> | undefined;
    if (!row || Number(row.expires_at) < Date.now()) return undefined;
    return {
      clientId: String(row.client_id),
      scopes: String(row.scopes).split(' ').filter(Boolean),
      resource: row.resource === null ? undefined : String(row.resource),
      expiresAt: Number(row.expires_at),
    };
  }

  deleteToken(token: string) {
    this.db.prepare('DELETE FROM oauth_tokens WHERE token_hash = ?').run(sha256(token));
  }

  pruneExpired() {
    const t = Date.now();
    this.db.prepare('DELETE FROM oauth_codes WHERE expires_at < ?').run(t);
    this.db.prepare('DELETE FROM oauth_tokens WHERE expires_at < ?').run(t);
  }
}
