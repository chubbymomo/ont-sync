# ont-sync

Companion server for the OpenNutriTracker **willey** fork. The phone app uploads
a full snapshot of its diary; Claude reads it through an MCP server and queues
changes that the app applies on its next sync.

```
ONT Willey (phone) ──snapshot──▶ ont-sync ◀──MCP (OAuth)── Claude (claude.ai)
                   ◀──inbox────┘
```

- **Reads** answer from the latest snapshot: every food entry with 24 nutrients,
  daily goals, weight, water, workouts, fasting, recipes, custom foods.
- **Writes** never touch the snapshot. They queue a command; the app performs it
  through its own code (so totals, goals and Health Connect stay consistent),
  acknowledges it, and uploads a fresh snapshot.
- **Food search** goes straight to Open Food Facts and, with a free key, USDA
  FoodData Central.

## MCP tools

| Read | Write (queued) |
|---|---|
| `get_overview`, `get_day`, `get_days` | `log_food`, `log_recipe`, `update_food_entry`, `delete_entry` |
| `get_trends` (week/month), `get_weight_trend` | `log_weight`, `log_water`, `log_activity` |
| `get_nutrient_report`, `get_top_foods`, `get_meal_patterns` | `create_custom_food`, `create_recipe` |
| `search_entries`, `get_activities`, `get_water`, `get_fasting_history` | `set_goal_schedule`, `set_macro_split`, `set_water_goal` |
| `list_recipes`, `get_recipe`, `list_custom_foods`, `get_raw_records` | `cancel_pending_change` |
| `search_food_database`, `lookup_barcode`, `list_pending_changes` | |

## Security

- `/mcp` requires an OAuth 2.1 access token. claude.ai registers itself
  (dynamic client registration), then opens a password page served here; PKCE
  is enforced. Access tokens last an hour, refresh tokens 90 days and rotate.
  Codes and tokens are stored as SHA-256 hashes. 5 wrong passwords lock the IP
  out for 15 minutes.
- `/api/v1/*` (the phone) requires `APP_TOKEN` as a bearer token.
- Nothing listens publicly: the container binds `127.0.0.1:8110` behind nginx.

## Setup

1. DNS: `nutrition.thewilley.family` → this server.
2. Secrets in `/docker/ont-sync/ont-sync.env` (see `deploy/ont-sync.env.example`):
   ```sh
   npm ci && npm run build
   node dist/src/cli.js generate-token     # APP_TOKEN
   node dist/src/cli.js hash-password      # OWNER_PASSWORD_HASH
   ```
3. System config: `deploy/guix-service.scm` (service + certificate) and
   `deploy/nginx-nutrition.conf` (server block), then reconfigure.
4. Claude: Settings → Connectors → Add custom connector →
   `https://nutrition.thewilley.family/mcp`, then sign in with the password.
5. Phone: ONT Willey → Settings → Server sync → URL + `APP_TOKEN`.

## Development

```sh
npm ci
npm test        # unit + end-to-end (OAuth flow, MCP calls, inbox)
PUBLIC_URL=http://127.0.0.1:8110/ APP_TOKEN=dev OWNER_PASSWORD_HASH=$(node dist/src/cli.js hash-password) npm start
```
