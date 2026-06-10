# Running HASAD Locally

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running
- [Git](https://git-scm.com/)
- An [OpenWeatherMap API key](https://openweathermap.org/api) (free tier)
- A [Groq API key](https://console.groq.com/) (free tier — for the AI assistant)
- A Gmail account with an [App Password](https://myaccount.google.com/apppasswords) (for registration emails)

---

## Steps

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

### 4. Start the application

```bash
docker-compose up --build
```

This builds both images, runs database migrations, and starts all services.

---

## Access the Application

| Service | URL |
|---|---|
| Frontend | http://localhost:3000 |
| Backend API | http://localhost:8000 |
| API Docs (Swagger) | http://localhost:8000/docs |

---

## Stopping the Application

```bash
# Stop services
docker-compose down

# Stop and wipe the database
docker-compose down -v
```

---

## Troubleshooting

**Registration email not arriving** — Check that `SMTP_USER` and `SMTP_PASSWORD` are set correctly. Gmail requires an App Password (not your regular password). Generate one at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).

**Weather data not loading** — Verify `OPENWEATHER_API_KEY` is valid. New keys can take a few minutes to activate.

**AI assistant returns 503** — Verify `GROQ_API_KEY` is set in `backend/.env`.

**Database errors on startup** — Run `docker-compose down -v` then `docker-compose up --build` to reset the database.
