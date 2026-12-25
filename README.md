
## Review branch deployment notes

Production still uses the original build command. For a separate preview set NEXT_PUBLIC_API_ORIGIN to the HTTPS API origin without a trailing slash. Run npm ci and npm run build in momentum-web and serve out. With the origin unset, npm test uses Playwright with Edge to capture disconnected views.

The API and workers require Python, Node, PostgreSQL and a supervisor. Inject server settings from .env.example through the host secret store. Use a random SESSION_SECRET of at least 32 bytes, a stable Fernet key, VAPID keys and contact URI. Set APP_ORIGIN to the exact dashboard origin. Configure positive simulation limits and costs in rupees per fill and ticks of slippage. Back up PostgreSQL before upgrading. From repository root run each command separately, supervising the last three independently.

    python -m pip install -r backend/requirements.txt
    python -m alembic upgrade head
    python -m uvicorn backend.api:create_app --factory
    python -m backend.worker
    python -m backend.push

Use TLS and single-owner Basic authentication (radar and SESSION_SECRET). Keep secrets out of Pages. Verify authentication across origins before cutover. Simulation only. Historical estimates use stop first for ambiguous bars. Prior sessions seed indicators and comparable time slots supply volume baselines. No before/after performance evidence yet.

Release blockers include recorded session integration, restart recovery, trailing exits, full cost reconciliation, hosted PostgreSQL migration checks, live scanner and Web Push verification, and connected visual comparison.
