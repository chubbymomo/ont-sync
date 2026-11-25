import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { Store } from '../src/db.js';
import { FoodSearch } from '../src/foods.js';
import { fixture } from './fixture.js';

const APP_TOKEN = 'app-token-for-tests';
const PASSWORD = 'correct horse battery staple';
let base: string;
let server: Server;
const store = new Store(':memory:');

before(async () => {
  const foods = new FoodSearch({
    userAgent: 'test',
    fetchImpl: (async () => new Response(JSON.stringify({ hits: [] }))) as typeof fetch,
  });
  // PUBLIC_URL is only known after listen; bind first, then build the app on that port.
  const probe = createApp({ publicUrl: new URL('http://127.0.0.1/'), appToken: APP_TOKEN, ownerPasswordHash: hashPassword(PASSWORD), store, foods, today: () => '2026-11-24', log: () => {} });
  server = probe.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  server.close();
  const app = createApp({ publicUrl: new URL(base + '/'), appToken: APP_TOKEN, ownerPasswordHash: hashPassword(PASSWORD), store, foods, today: () => '2026-11-24', log: () => {} });
  server = app.listen(port, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
});

after(() => server.close());

const appFetch = (path: string, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { Authorization: `Bearer ${APP_TOKEN}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });

let accessToken = '';
let rpcId = 1;
async function rpc(method: string, params: Record<string, unknown> = {}) {
  const res = await fetch(base + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as any;
}
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await rpc('tools/call', { name, arguments: args });
  return { isError: Boolean(r.result.isError), data: (() => { try { return JSON.parse(r.result.content[0].text); } catch { return r.result.content[0].text; } })() };
};

test('the app API refuses a missing or wrong token', async () => {
  assert.equal((await fetch(base + '/api/v1/status')).status, 401);
  assert.equal((await fetch(base + '/api/v1/status', { headers: { Authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await appFetch('/api/v1/status')).status, 200);
});

test('the app uploads a snapshot', async () => {
  const res = await appFetch('/api/v1/snapshot', { method: 'POST', body: JSON.stringify(fixture()) });
  assert.equal(res.status, 200);
  const bad = await appFetch('/api/v1/snapshot', { method: 'POST', body: JSON.stringify({ schema: 9 }) });
  assert.equal(bad.status, 400);
});

test('MCP without a token points at the OAuth metadata', async () => {
  const res = await fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate') ?? '', /resource_metadata=/);
  const meta = await (await fetch(base + '/.well-known/oauth-authorization-server')).json();
  assert.ok(meta.registration_endpoint && meta.authorization_endpoint && meta.token_endpoint);
});

test('OAuth: register, password sign-in, PKCE code exchange, refresh', async () => {
  const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
  const reg = await (await fetch(base + '/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
  })).json();
  assert.ok(reg.client_id);

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authUrl = new URL(base + '/authorize');
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' })) authUrl.searchParams.set(k, v);
  const page = await (await fetch(authUrl)).text();
  const requestId = /name="request" value="([^"]+)"/.exec(page)?.[1];
  assert.ok(requestId, page);

  const wrong = await fetch(base + '/oauth/login', { method: 'POST', body: new URLSearchParams({ request: requestId!, password: 'nope' }), redirect: 'manual' });
  assert.equal(wrong.status, 401);

  const ok = await fetch(base + '/oauth/login', { method: 'POST', body: new URLSearchParams({ request: requestId!, password: PASSWORD }), redirect: 'manual' });
  assert.equal(ok.status, 302);
  const location = new URL(ok.headers.get('location')!);
  assert.equal(location.origin + location.pathname, redirectUri);
  assert.equal(location.searchParams.get('state'), 'xyz');
  const code = location.searchParams.get('code')!;

  const badPkce = await fetch(base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: reg.client_id, code_verifier: 'x'.repeat(43), redirect_uri: redirectUri }) });
  assert.equal(badPkce.status, 400);

  // A new code, since a failed exchange may have consumed nothing but we stay strict.
  const page2 = await (await fetch(authUrl)).text();
  const request2 = /name="request" value="([^"]+)"/.exec(page2)![1];
  const ok2 = await fetch(base + '/oauth/login', { method: 'POST', body: new URLSearchParams({ request: request2, password: PASSWORD }), redirect: 'manual' });
  const code2 = new URL(ok2.headers.get('location')!).searchParams.get('code')!;
  const tokens = await (await fetch(base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, client_id: reg.client_id, code_verifier: verifier, redirect_uri: redirectUri }) })).json();
  assert.ok(tokens.access_token && tokens.refresh_token, JSON.stringify(tokens));

  const replay = await fetch(base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, client_id: reg.client_id, code_verifier: verifier, redirect_uri: redirectUri }) });
  assert.equal(replay.status, 400, 'a code works once');

  const refreshed = await (await fetch(base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: reg.client_id }) })).json();
  assert.ok(refreshed.access_token);
  const reused = await fetch(base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: reg.client_id }) });
  assert.equal(reused.status, 400, 'refresh tokens rotate');
  accessToken = refreshed.access_token;
});

test('MCP tools read the snapshot', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'opennutritracker');
  const tools = (await rpc('tools/list')).result.tools.map((t: { name: string }) => t.name);
  for (const name of ['get_overview', 'get_day', 'get_trends', 'get_nutrient_report', 'log_food', 'set_goal_schedule']) assert.ok(tools.includes(name), name);

  const overview = await call('get_overview');
  assert.equal(overview.data.coverage.foodEntries, 4);
  const day = await call('get_day', { date: '2026-11-23' });
  assert.equal(day.data.totals.kcal, 786);
  const trends = await call('get_trends', { start: '2026-11-10', end: '2026-11-24' });
  assert.equal(trends.data.periods.length, 3); // Tue 10th–Sun 15th, 16th–22nd, 23rd–24th
  const weight = await call('get_weight_trend', { unit: 'lb' });
  assert.equal(weight.data.unit, 'lb');
  const raw = await call('get_raw_records', { collection: 'intakes', start: '2026-11-24', end: '2026-11-24' });
  assert.equal(raw.data.total, 1);
});

test('write tools queue changes the app pulls and acknowledges', async () => {
  const logged = await call('log_food', {
    food: { name: 'Protein bar', unit: 'g', servingQuantity: 45, nutrimentsPer100: { energyKcal100: 400, proteins100: 44 } },
    amount: 1,
    unit: 'serving',
    meal: 'snack',
  });
  assert.equal(logged.isError, false);
  assert.match(logged.data.summary, /45 g Protein bar \(180 kcal\) to snack on 2026-11-24/);
  const recipe = await call('log_recipe', { recipeId: 'r1', servings: 1, meal: 'breakfast' });
  assert.match(recipe.data.summary, /150 g of Overnight oats/);
  const badMacros = await call('set_macro_split', { carbsPct: 50, proteinPct: 30, fatPct: 30 });
  assert.equal(badMacros.isError, true);

  const inbox = await (await appFetch('/api/v1/inbox')).json();
  assert.deepEqual(inbox.items.map((i: { kind: string }) => i.kind), ['log_food', 'log_recipe']);
  assert.equal(inbox.items[0].payload.amountBase, 45);

  await appFetch(`/api/v1/inbox/${inbox.items[0].id}/ack`, { method: 'POST', body: JSON.stringify({ status: 'applied' }) });
  const cancel = await call('cancel_pending_change', { changeId: inbox.items[1].id });
  assert.equal(cancel.isError, false);
  const after = await (await appFetch('/api/v1/inbox')).json();
  assert.equal(after.items.length, 0);
  const history = await call('list_pending_changes');
  assert.deepEqual(history.data.map((h: { status: string }) => h.status).sort(), ['applied', 'cancelled']);
});

test('a gzipped snapshot from the app is accepted', async () => {
  const { gzipSync } = await import('node:zlib');
  const res = await fetch(base + '/api/v1/snapshot', {
    method: 'POST',
    headers: { Authorization: `Bearer ${APP_TOKEN}`, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
    body: gzipSync(Buffer.from(JSON.stringify(fixture()))),
  });
  assert.equal(res.status, 200, await res.clone().text());
});
