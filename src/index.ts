import { join } from 'node:path';
import { createApp } from './app.js';
import { Store } from './db.js';
import { FoodSearch } from './foods.js';

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is not set; see README.md`);
    process.exit(1);
  }
  return v;
}

const publicUrl = new URL(required('PUBLIC_URL'));
const store = new Store(join(process.env.DATA_DIR ?? './data', 'ont-sync.sqlite'));
const foods = new FoodSearch({
  fdcApiKey: process.env.FDC_API_KEY || undefined,
  userAgent: 'ont-sync/0.1 (personal OpenNutriTracker companion)',
});
const zone = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());

const app = createApp({
  publicUrl,
  appToken: required('APP_TOKEN'),
  ownerPasswordHash: required('OWNER_PASSWORD_HASH'),
  store,
  foods,
  today,
});
setInterval(() => store.pruneExpired(), 60 * 60 * 1000).unref();

const port = Number(process.env.PORT ?? 8110);
const host = process.env.HOST ?? '127.0.0.1';
app.listen(port, host, () => console.log(`ont-sync on http://${host}:${port}, public ${publicUrl.href}, zone ${zone}`));
