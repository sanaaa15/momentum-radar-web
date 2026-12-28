# Cloudflare simulation milestone

This is an isolated synthetic-data demo. It does not connect to Upstox, execute orders, provide live signals, or implement the existing dashboard protocol. A single shared simulation advances every five seconds while running. Durable Object alarms are best-effort, not a real-time clock; delayed alarms advance one step, without fabricating missed steps. State and alarm intent are stored transactionally so a recreated object resumes. Stop retains history; start resumes it. No AI or external database is involved.

All endpoints require `Authorization: Bearer <token>`: `GET /status`, `POST /start`, and `POST /stop`. Use a unique cryptographically random 32–256 character base64url token. This is a single-user API key, not a multi-user identity system. Do not put it in a browser bundle, URL, logs or Git. Missing or invalid configuration fails closed. No CORS is enabled.

## Local development

Run `npm ci` in this directory to install the pinned Wrangler version, then create `cloudflare-simulation/.dev.vars` containing `SIMULATION_API_TOKEN="<your-random-token>"`, then run `npm run dev` from this directory. Generate a token privately, for example with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`; do not paste it into shared chat. Local Wrangler state is under `.wrangler/` and ignored.

Run `npm test` for unit tests and `npm run test:runtime` for the local workerd integration test. The runtime test starts a loopback-only Worker with an isolated temporary token and local storage, checks authentication and alarm updates, restarts the runtime to verify persisted state and resumed alarms, and verifies that stopping survives another restart. It removes its own test files afterwards. Local workerd is an emulator; production behavior and recovery still require separate validation. Never deploy without explicit approval. For a future deployment, set the token as a Cloudflare secret, authenticate and restrict access, review costs, and validate alarms and recovery on the deployed runtime. No deployment is configured or performed by these instructions.
