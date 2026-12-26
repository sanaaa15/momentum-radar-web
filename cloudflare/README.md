# Offline scanner evaluation

Run npm ci then npm test here. Wrangler bundles locally in dry-run mode. Miniflare denies broker traffic and tests the no-secret path. Lifecycle tests simulate clock and connection transitions.

The scheduled handler addresses one SQLite Durable Object by name. Cron checks every five minutes around the session. Alarms check every minute from 09:00 to 15:30 IST. Session eligibility comes from Upstox. The supervisor allows a premarket warmup and reconnect grace period. No browser request starts the scanner. HTTP access is disabled.

A future private preview requires UPSTOX_ACCESS_TOKEN as a Worker secret, WATCHLIST as one to ten comma-separated equity symbols and STRATEGY_JSON containing the active strategy parameters from the backend. The ten-symbol cap is a trial limit, not a measured Free plan capacity. Never put these credentials in Pages or source control.

This experiment saves alert snapshots and health in object storage. It does not synchronize with PostgreSQL, run the paper ledger or dispatch notifications. Do not run concurrently with the Python scanner on a live account. Before cutover measure memory for the compressed NSE master and parsed records, CPU, subrequests, socket lifetime and daily quotas. Verify token rollover, restart recovery and persisted alert timestamps with all clients closed. No hosted resources are configured by these tests.
