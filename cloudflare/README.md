# Private Cloudflare scanner trial

Run npm ci then npm test here. Wrangler bundles locally in dry-run mode. Miniflare denies broker traffic and tests the no-secret path. Lifecycle tests simulate clock and connection transitions.

The scheduled handler addresses one SQLite Durable Object by name. Cron checks every five minutes around the session. Alarms check every minute from 09:00 to 15:30 IST. Session eligibility comes from Upstox. The supervisor allows a premarket warmup and reconnect grace period. No browser request starts the scanner. HTTP access is disabled.

The deployed private trial uses UPSTOX_ACCESS_TOKEN as a Worker secret, WATCHLIST as one to ten comma-separated equity symbols and STRATEGY_JSON containing the active strategy parameters from the backend. The ten-symbol cap is a trial limit, not a measured Free plan capacity. Never put these credentials in Pages or source control.

This experiment saves alert snapshots and health in object storage. It does not synchronize with PostgreSQL, run the paper ledger or dispatch notifications. Do not run concurrently with the Python scanner on a live account. Before cutover measure memory for the compressed NSE master and parsed records, CPU, subrequests, socket lifetime and daily quotas. Verify token rollover, restart recovery and persisted alert timestamps with all clients closed. The local tests do not change hosted resources. Check the deployed bindings with wrangler secret list and the scheduler with wrangler tail. The trial uses RELIANCE and SBIN, 1 minute bars, EMA 5/13, 1.8x RVOL, VWAP and breakout confirmation. The secret configuration is independent of the dashboard. Rotate expired tokens with wrangler secret put UPSTOX_ACCESS_TOKEN in this directory. Never put a token in command arguments.

