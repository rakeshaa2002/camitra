# Arquette Digital — CA Firm OS

The CA practice management app (a frontend MVP with demo data) is in [`frontend/`](frontend/). It is built with React 18 and Vite.

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173
```

[frontend/README.md](frontend/README.md) covers demo logins and what is real or simulated.

CI (`.github/workflows/ci-cd.yml`) tests and builds `frontend/`, and pushes to `main` deploy it to GitHub Pages.
