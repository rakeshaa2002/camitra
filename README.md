# Arquette Digital — CA Firm OS

A CA practice management app for many firms. The app (React 18, Vite) is in [`frontend/`](frontend/) and the API (Node.js, PostgreSQL) is in [`backend/`](backend/).

You need Node 22.18 or newer and [Docker Desktop](https://www.docker.com/products/docker-desktop/), running. Then, here:

```bash
npm run install:all
npm run setup     # first time: starts PostgreSQL in Docker, makes the database and your super admin
npm run dev       # every day: the databases, the API (:4000) and the app, http://localhost:5173
```

Everything a company does is saved in PostgreSQL (in Docker, `backend/docker-compose.yml`) and shared between its people, each company apart from the others. [backend/README.md](backend/README.md) explains the set-up and who can do what.

The Practice Assistant answers how-to questions from each firm's knowledge base with Google Gemini and a Qdrant vector database in Docker: set `GEMINI_API_KEY` in `backend/.env`. Without it the Assistant answers only from live data. See [backend/README.md](backend/README.md#practice-assistant-answers-from-the-knowledge-base).

**Online:** `render.yaml` puts the app, the API and the database on [Render](https://render.com)'s free plan, for demos. The steps and limits are in [backend/README.md](backend/README.md#on-render).

To see the app with demo data and no backend, run `npm run dev:demo` in `frontend/`. [frontend/README.md](frontend/README.md) covers the demo logins and what is simulated.

CI/CD (`.github/workflows/ci-cd.yml`): every push and pull request runs the type checks, the frontend tests and build, and the backend tests against PostgreSQL. Render deploys a push to `main` only after these pass (`autoDeployTrigger: checksPass` in `render.yaml`), and GitHub Pages gets the demo build.
