<div align="center">

# 🎬 AfterCredits

**Rate what you've watched. Shape what comes next.**

Movie, series and anime recommendations that learn your taste from what you actually watch.

![React](https://img.shields.io/badge/React-TypeScript-61DAFB?logo=react&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white)
![TMDB](https://img.shields.io/badge/TMDB-01B4E4?logo=themoviedatabase&logoColor=white)
![Status](https://img.shields.io/badge/status-early%20development-8B5CF6)

</div>

## Features

| | |
|---|---|
| ✅ | Sign-in, onboarding and smart logging (watching, finished, dropped, watchlist) |
| ✅ | Recommendations with a reason for every pick, plus feedback buttons |
| 🚧 | Format balance, trailers, logged badges, caught-up tracking |
| ✅ | Smart search ("80s action comedies", "movies with Brad Pitt") |
| 🔜 | Where to watch, taste profile, password reset |

## Quick start

<details>
<summary><b>Run locally</b></summary>

**Backend** → http://localhost:8000/docs
```bash
cd backend && source .venv/bin/activate
uvicorn app.main:app --reload
```

**Frontend** → http://localhost:5173
```bash
cd frontend && npm run dev
```

**Database:** run the files in `supabase/migrations/` in order in the Supabase SQL Editor.

</details>

<details>
<summary><b>Environment variables</b></summary>

| File | Variables |
|---|---|
| `frontend/.env.local` | `VITE_SUPABASE_URL` · `VITE_SUPABASE_ANON_KEY` · `VITE_API_URL` |
| `backend/.env` | `TMDB_READ_TOKEN` |

Never commit these. Use only the publishable/anon key in the frontend.

</details>

## Stack

React + TypeScript (Vite) · FastAPI · Supabase (auth + Postgres) · TMDB API

---

<sub>This product uses the TMDB API but is not endorsed or certified by TMDB.</sub>
