# Revamp implementation plan

The target is the supplied product specification and the four screen references.
The web frontend remains a static Cloudflare Pages build; the authenticated API,
market worker, database, Redis and recording storage require separate hosting.
Simulation remains the default and broker order placement is out of scope.

## Existing implementation

- Retain as migration references: Upstox market API, protobuf decoder, contract
  selection, session handling, indicator and scanner logic, and replay behavior.
  Validate current broker contracts before moving integration code server-side.
- Refactor: strategy evaluation and paper/replay execution into a single shared
  backend engine, with explicit configuration versions and data provenance.
- Replace: browser-only dashboard, browser-held credentials, browser-scoped paper
  state, and tab-dependent notifications with the specified UI and backend services.
- Remove after dependency and migration checks: superseded UI and research-only
  depth observer. Preserve existing user data and provide a migration path before
  removing browser storage support.

The repository's current `main` does not contain a Python backend, a database
schema, or server-side workers. The separately supplied workspace contains older
Python files; assess their applicability before incorporating them. The current
scanner uses different confirmation and warm-up rules from the proposed PRD
baseline. Any change requires documented before/after replay results, including
costs and limitations, rather than an assumption of improved performance.

## Milestones

1. Establish authentication, configuration, PostgreSQL migrations, broker token
   handling, market session status and independently running feed ingestion.
2. Port and validate one shared strategy engine, versioned configuration,
   immutable alert snapshots and the Alerts screen.
3. Add persistent Web Push subscriptions, delivery/outbox processing and the
   reusable in-app signal card.
4. Add backend paper execution and a reconciled ledger, then Paper Trades UI.
5. Add isolated deterministic historical and recorded replay and Algo controls.
6. Complete data migration, cleanup, visual and integration verification, and
   documented separate backend deployment configuration.

Each milestone requires tests. No deployment is authorized by this plan.
The present `backend/risk.py` module is a tested calculation foundation only;
it is not connected to a running API or the existing scanner.

The current migrations create `users`, `strategy_configs`, `alerts`,
`alert_snapshots`, `alert_actions`, `notification_subscriptions`, and
`notification_deliveries`, plus paper accounts, trades and fills; these are not the complete PRD schema
and are not connected to authentication or the web app. Snapshot updates and
deletes are blocked at the database level. Alerts and their snapshots are
created in one caller-owned transaction. Alert access must be scoped to the
authenticated user by the API, which is not implemented yet.
`backend/strategy_configs.py` validates and versions drafts and requires a
separate activation operation. It is not yet connected to an API, replay, or
the active scanner; PostgreSQL locking behavior has not been tested live.
The notification outbox can stage one row per active subscription in the
alert transaction and deduplicates by event and subscription. There is no
delivery worker, subscription API, VAPID configuration or retry processing yet.
The service worker can display a valid unexpired push payload, but the existing
application does not create subscriptions or show the required rich popup.
Web Push delivery and operating-system display have not been tested over HTTPS.
For development, install `backend/requirements.txt`, set `DATABASE_URL` to a
dedicated PostgreSQL database, then run `alembic upgrade head` from the project
root. Back up any existing database before applying migrations. Tests exercise
upgrade, downgrade and constraints using SQLite and compile PostgreSQL SQL;
they do not replace a test against a real PostgreSQL server. No existing browser
data is migrated by this revision.

`backend/paper_ledger.py` and `backend/paper_store.py` account for and persist
already-simulated fills with explicit fees and idempotent event identifiers.
`backend/paper_execution.py` can estimate fills from an explicitly supplied
fresh top-of-book quote, liquidity and slippage/fee assumptions. It is not yet
connected to the scanner or scheduler; real brokerage and tax schedules are not
implemented. Database locking has not been verified against PostgreSQL.

## Historical replay execution correction

The existing replay conditioned next-open entry and exit fills on the next
bar's final volume, which is unavailable at the open. It now uses only a valid
opening price for that check. The prior completed option candle is still used
for the existing entry liquidity estimate. A synthetic regression fixture
confirms that changing the future bar's final volume no longer changes the
opening fill; no real-session before/after replay has been run. Opening-price
fills remain estimates: candle data cannot establish executable bid/ask, order
book liquidity, or whether a real order would have filled. This change does not
change the signal rules or establish profitability.
