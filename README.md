# AfterCredits

*Rate what you've watched. Shape what comes next.*

A movie, series and anime recommendation website that learns your taste from what you watch.

## Status

Early development. Sign-in, onboarding and TMDB search are working. The recommendation engine is next.

## Stack

React + TypeScript (Vite) · FastAPI · Supabase · TMDB API

## Run locally

**Backend**
```bash
cd backend
source .venv/bin/activate
uvicorn app.main:app --reload
```

**Frontend**
```bash
cd frontend
npm run dev
```

You'll need `frontend/.env.local` (Supabase URL, anon key, API URL) and `backend/.env` (TMDB token).

## Attribution

This product uses the TMDB API but is not endorsed or certified by TMDB.
