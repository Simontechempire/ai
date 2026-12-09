# FACELESS AI

FACELESS AI is a hosted AI chat application with account management, conversation history, streamed responses, and an OpenAI-compatible API. The application runs on Node.js/Express and SQLite. AI inference is provided by Groq's hosted API; the Groq secret is kept on the server.

## Hosted AI setup

1. Create a Groq account and generate an API key from the Groq Console.
2. In Render, open the FACELESS AI web service and go to **Environment**.
3. Add:
   - `GROQ_API_KEY` — your private Groq API key
   - `GROQ_MODEL` — `llama-3.3-70b-versatile` (or another model currently available to your Groq account)
4. Save the environment changes and redeploy the service.
5. Open the app, sign in, and send a test message.

Never commit the real API key to GitHub, put it in `public/app.js`, or send it in a chat message. Only store it in Render's private environment settings.

## Render deployment

- Runtime: Node.js 20+
- Build command: `npm install`
- Start command: `npm start`
- The app listens on Render's assigned `PORT` and binds to `0.0.0.0`.
- Persistent storage is required for SQLite data if accounts and chat history must survive redeploys. Configure a Render persistent disk and set `DATABASE_PATH` to a path on that disk.

## Features

- Responsive AI chat dashboard
- User registration and login
- SQLite-backed conversations and message history
- Streamed dashboard responses using Server-Sent Events
- Per-user FACELESS API key creation and revocation
- OpenAI-compatible `POST /v1/chat/completions` endpoint
- `GET /v1/models` and `GET /v1/health`
- Admin console with user and usage analytics
- Text and document attachment extraction

## API usage

Create an API key in **API & Developers** in the dashboard. The raw key is displayed once.

```bash
curl https://YOUR-HOST/v1/chat/completions \
  -H "Authorization: Bearer fai_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "llama-3.3-70b-versatile",
    "messages": [{"role":"user","content":"Hello, FACELESS AI"}]
  }'
```

Set `"stream": true` to receive OpenAI-style streamed chunks.

## Important notes

- FACELESS AI is the application and service layer; it does not claim that its developers trained the underlying foundation model.
- Groq usage, model availability, rate limits and billing/free-tier terms are controlled by Groq and may change.
- The default model is text-only in this integration. Image files are not interpreted by the selected model; PDF and text content can be extracted and included in prompts.
- Configure SMTP settings if email verification is enabled in your deployment.
- Use a long random `JWT_SECRET`, a strong administrator password, HTTPS, and persistent storage for production.
- Do not expose provider credentials or private database files.

## Environment variables

See `.env.example` for the supported server settings. At minimum, set `GROQ_API_KEY` in Render to enable hosted AI responses.
