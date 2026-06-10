# HASAD — Smart Agriculture Management Platform

HASAD is an end-to-end smart farming platform built to empower small-scale farmers through data-driven irrigation management, AI-assisted decision-making, and automated crop disease risk detection.

---

## Features

### Farmer Dashboard
- Secure registration with email verification and optional 2FA
- Multi-farm management with coordinates, soil type, and irrigation method
- Real-time weather data fetched from OpenWeatherMap by farm location (latitude/longitude)
- Live irrigation status with countdown timer and water-volume tracking

### FAO-56 Irrigation Engine
- Calculates reference evapotranspiration (ET₀) using the Penman-Monteith method
- Applies crop coefficient (Kc) per crop type and growth stage
- Computes net and gross irrigation requirements accounting for effective rainfall and irrigation efficiency
- Generates per-farm irrigation recommendations stored in the database

### Disease Risk ML Model
- Random Forest classifier trained on weather-crop features
- Outputs risk score (0–100) and risk level: low / medium / high
- Assessments triggered automatically alongside irrigation recommendations

### Agentic AI Assistant (Groq)
- Powered by Groq `llama-3.3-70b-versatile` with native tool-calling
- Executes irrigation commands (start/stop) only after explicit farmer consent
- Deterministic Python-level bypass for start/stop intents — no hallucinations
- Bilingual support (Arabic and English)
- Conversation history persisted per farm session

### Admin Dashboard
- Platform KPI cards: registered users, active farms, AI chat sessions, high-risk disease alerts
- AI/ML analytics: irrigation runs, average ET₀, average net irrigation, disease assessments
- Live irrigation telemetry with countdown, water remaining, flow rate, and farmer attribution
- Full system fleet matrix: users, farms, crops, weather logs, recommendations, chat logs
- Cascading user deletion

### CI/CD Pipeline (GitHub Actions)
Three-stage pipeline that runs on every push and pull request:

| Stage | Job | Description |
|---|---|---|
| 1 | Functional Tests | pytest with 60% coverage gate (SQLite in-memory) |
| 2 | Security Scan | Bandit (SAST) + pip-audit (dependency CVE scan) |
| 3 | Container Build | Docker build, Trivy vulnerability scan, push to GHCR |

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, React Router |
| Backend | FastAPI, SQLAlchemy, Alembic, Pydantic |
| Database | PostgreSQL |
| AI / LLM | Groq API (`llama-3.3-70b-versatile`) |
| ML | scikit-learn Random Forest, pandas, numpy |
| Authentication | JWT, bcrypt, PyOTP (TOTP 2FA) |
| Containerization | Docker, Docker Compose |
| CI/CD | GitHub Actions |
| Weather | OpenWeatherMap API |

---

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running
- [Git](https://git-scm.com/)
- [OpenWeatherMap API key](https://openweathermap.org/api) (free tier)
- [Groq API key](https://console.groq.com/) (free tier)
- Gmail account with an [App Password](https://myaccount.google.com/apppasswords) (for email verification)

---

## Running Locally

### 1. Clone the repository

```bash
git clone <repository-url>
cd hasad-end-to-end
```

### 2. Create the environment file

```bash
cp .env.example backend/.env
```

### 3. Fill in your API keys

Open `backend/.env` and replace the placeholder values:

```
OPENWEATHER_API_KEY=your_openweathermap_key
GROQ_API_KEY=your_groq_key
SMTP_USER=your-gmail@gmail.com
SMTP_PASSWORD=your-16-char-app-password
```

### 4. Start all services

```bash
docker-compose up --build
```

This builds both images, runs Alembic database migrations, and starts all services.

---

## Access

| Service | URL |
|---|---|
| Application | http://localhost:3000 |
| Backend API | http://localhost:8000 |
| API Docs (Swagger) | http://localhost:8000/docs |
| Admin Dashboard | http://localhost:3000/admin |

---

## Stopping

```bash
# Stop services
docker-compose down

# Stop and wipe the database
docker-compose down -v
```

---

## Troubleshooting

**Registration email not arriving** — Verify `SMTP_USER` and `SMTP_PASSWORD`. Gmail requires an App Password, not your regular password. Generate one at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).

**Weather data not loading** — Verify `OPENWEATHER_API_KEY` is valid. New keys can take a few minutes to activate.

**AI assistant unavailable** — Verify `GROQ_API_KEY` is set in `backend/.env`. The free tier has a daily token limit that resets after 24 hours.

**Database errors on startup** — Run `docker-compose down -v` then `docker-compose up --build` to reset the database and re-run migrations.
