# FACELESS AI

A self-hosted AI chat platform with its own REST API. The application does **not** call Groq, OpenAI, Gemini, or another hosted inference provider. It sends inference requests to an Ollama server that you run and control.

## What is included

- Responsive dark AI chat dashboard
- Email/password registration with emailed six-digit verification codes\n- Secure password hashing, expiring verification codes and attempt limits
- SQLite-backed conversations and message history
- Per-user API key creation and revocation (keys are shown only once)
- OpenAI-style `POST /v1/chat/completions` endpoint
- `GET /v1/models` and `GET /v1/health`
- Local inference through Ollama
- Docker Compose deployment with persistent model and app volumes

## Run with Docker

Requirements: Docker Engine with Compose plugin. A machine with enough RAM/VRAM for your selected model is required.

1. Copy `.env.example` to `.env`.
2. Set a long random `JWT_SECRET` and a strong `ADMIN_PASSWORD`.
3. Run:

```bash
docker compose up -d --build
docker compose exec ollama ollama pull llama3.2:3b
```

4. Open `http://localhost:3000`.
5. Sign in with the configured `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

The first model download can be large and takes time. Select a model that fits your server memory. The default `llama3.2:3b` is a small starting point, not a claim that the model was trained by this project.

## Run without Docker

Install Node.js 20+ and Ollama. Start Ollama, then pull a model:

```bash
ollama pull llama3.2:3b
cp .env.example .env
npm install
npm start
```

Set `OLLAMA_URL` to the reachable Ollama address. The app listens on port 3000 by default.

## API usage

Create an API key in **API & Developers** in the dashboard. The raw key is displayed once.

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer fai_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "llama3.2:3b",
    "messages": [{"role":"user","content":"Hello, FACELESS AI"}]
  }'
```

Other endpoints:
- `GET /v1/models` — installed local models (API key required)
- `GET /v1/health` — inference health (API key required)
- `GET /health` — public app health check
- `POST /auth/register`, `POST /auth/login` — account auth
- `POST /api/chat` — dashboard chat (session token required)

## Important architecture note

FACELESS AI owns the application server, user system, API routes, API-key system, database, and inference deployment. The initial language model is an existing open-weight model executed on infrastructure you control. It is **not** a foundation model trained from scratch. Training a genuinely new model requires a separate dataset, tokenizer/model design, GPU compute, training pipeline, evaluation and safety work.

## Production checklist

- Set `NODE_ENV=production`, a unique `JWT_SECRET` (32+ characters), and a strong admin password.
- Use HTTPS behind a reverse proxy.
- Restrict network access to the Ollama port; do not expose port 11434 publicly.
- Back up the persistent `data` and model volumes.
- Choose a model whose memory requirements fit your host.
- Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and SMTP_FROM for email verification. Add password reset, audit logs, usage quotas and billing before opening public registration at scale.
- Do not deploy a public instance with development secrets.

## Current limitations

Streaming responses, file uploads, embeddings, billing, password reset, email verification and fine-tuning are not implemented in this first foundation. The API and UI must be deployed alongside an accessible Ollama inference server for real AI responses.


## Admin console, analytics and model management

Set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` before first start. The server creates the administrator account if it does not already exist. Sign in with that account; the **Admin console** navigation is only shown to accounts with the admin role.

The admin console includes:
- User counts, conversations, API request and token totals
- Request activity grouped by day for the last seven days
- User listing, role changes and account deletion
- Recent usage events
- Ollama model listing, model download progress, default model selection and model deletion

The model manager talks directly to the configured Ollama server. Ensure that only the application server can reach the Ollama management port; never expose Ollama's port to the public internet.

## Streaming

The dashboard uses `POST /api/chat/stream` and receives Server-Sent Events. API clients can set `"stream": true` in `POST /v1/chat/completions` to receive OpenAI-style streaming chunks and a final `[DONE]` event.

Usage analytics are collected from completed model requests. Historical requests made before this usage table was introduced are not backfilled.


## Email verification and attachments

New account registration sends a six-digit verification code by email. Configure these server environment variables before enabling public signup:

- `SMTP_HOST`
- `SMTP_PORT` (usually 587)
- `SMTP_SECURE` (`true` for implicit TLS, otherwise `false`)
- `SMTP_USER`
- `SMTP_PASSWORD`
- `SMTP_FROM`

Codes expire after ten minutes and are limited to five attempts. If SMTP is not configured, registration is intentionally disabled with a clear setup error; existing accounts can still sign in.

The chat composer accepts images, PDF, plain text, CSV, Markdown and common video attachments (up to 25 MB per file, five files per message). PDF and text content is extracted into the prompt; images are passed to Ollama as image input. **Image understanding requires a vision-capable Ollama model** (for example, a suitable Llama Vision model). Video files can be attached, but the current model pipeline does not interpret video frames or audio.

## Deployment troubleshooting

If the dashboard says the AI engine is offline or a response fails with a network error:

1. Confirm the Ollama service is running.
2. Set `OLLAMA_URL` to the address reachable **from the FACELESS AI server**, not from your phone or browser. For a separate VPS, use its private network address where possible.
3. Run `ollama list` on the Ollama host and confirm the configured model is installed.
4. Keep port 11434 private and allow access only from the app server.
5. Restart/redeploy FACELESS AI after changing its environment variables.

On Render, `127.0.0.1:11434` points to the Render app container itself. It will not reach Ollama on a different VPS. Do not expose an unauthenticated Ollama port to the public internet.
