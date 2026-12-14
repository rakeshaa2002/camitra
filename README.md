# Arquette Digital — CA Firm OS

A CA practice management app for many firms. The app (React 18, Vite) is in [`frontend/`](frontend/) and the API (Node.js, PostgreSQL) is in [`backend/`](backend/).

```bash
cd backend  && npm install && npm run setup && npm run dev   # http://localhost:4000
cd frontend && npm install && npm run dev                    # http://localhost:5173, in a second terminal
```

Everything a company does is saved in PostgreSQL and shared between its people, each company apart from the others. [backend/README.md](backend/README.md) explains the set-up and who can do what.

The Practice Assistant answers how-to questions from each firm's knowledge base with Google Gemini and a Qdrant vector database in Docker: set `GEMINI_API_KEY` in `backend/.env` and run `docker compose up -d` here, or start both servers with `npm run dev` here, which starts Qdrant too. Without them the Assistant answers only from live data. See [backend/README.md](backend/README.md#practice-assistant-answers-from-the-knowledge-base).

To see the app with demo data and no backend, run `npm run dev:demo` in `frontend/`. [frontend/README.md](frontend/README.md) covers the demo logins and what is simulated.

CI (`.github/workflows/ci-cd.yml`) tests and builds `frontend/`, and pushes to `main` deploy the demo to GitHub Pages.
