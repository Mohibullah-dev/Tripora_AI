# Tripora AI

Tripora AI is a FastAPI, SQLAlchemy, and LangGraph travel planner with a React/Vite dashboard. It verifies destinations, attractions, hotels, weather, currency, Pakistan bus routes and fares, and (when an origin airport and date are supplied) flight offers against live provider APIs. Provider failures are reported as unavailable; the planner does not invent quotes.

## Local setup

The project reads `../.env` from the backend directory using `python-dotenv`. Keep API credentials in that file and out of source control. The settings include `DATABASE_URL`, `JWT_SECRET_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `TAVILY_API_KEY`, `OPENWEATHER_API_KEY`, `GEOAPIFY_API_KEY`, `EXCHANGE_RATE_API_KEY`, `DUFFEL_ACCESS_TOKEN`, `QDRANT_URL`, `QDRANT_API_KEY`, `SAFEPAY_API_KEY`, and `SAFEPAY_SECRET_KEY`. Set `SAFEPAY_ENV=sandbox` for Safepay sandbox (the default) or `SAFEPAY_ENV=production` after production credentials and checkout are approved. `FRONTEND_URL` defaults to `http://localhost:5173` and controls the payment return URL. `DATABASE_URL` may be a Neon PostgreSQL URL; if it is absent, the backend uses `sqlite:///./tripora.db`.

Install backend dependencies in the Python environment you intend to run:

```bash
python -m pip install -r backend/requirements.txt
```

In the first terminal:

```bash
cd ~/Documents/AI_project/backend
uvicorn main:app --reload
```

In a second terminal:

```bash
cd ~/Documents/AI_project/frontend
npm install
npm run dev
```

Open `http://localhost:5173`. The API health check and interactive API documentation are at `http://localhost:8000/api/health` and `http://localhost:8000/docs`.

## Deployment

- Deploy `backend/` as a Python 3.11+ ASGI service with `uvicorn main:app --host 0.0.0.0 --port $PORT`; install `backend/requirements.txt` and configure the settings above as platform secrets/environment variables.
- Use a managed PostgreSQL URL for `DATABASE_URL`. Table creation and additive booking-column migrations run at application startup; these migrations preserve existing booking records.
- Set `CORS_ORIGINS` to a comma-separated list containing the deployed frontend origin. The local default is `http://localhost:5173`.
- Set the frontend build-time variable `VITE_API_URL` to the deployed backend origin, then run `npm run build` and serve `frontend/dist/` with a static host.
- If uploaded photos must survive container replacement, mount persistent storage and set `UPLOADS_DIR` to that mounted directory. The default local directory is `backend/uploads/`.
- Bus and hotel reservations can be created, listed, and cancelled through the `/api/bookings` endpoints. Safepay checkout sessions are created with `POST /api/payments/safepay/create-session`; the browser return is verified server-side before a booking is marked “Confirmed & Paid”. Payment verification requires the Safepay secret and a successful PKR payment status/amount check.
- Assigned bus seats and hotel room numbers in Tripora receipts are provisional internal labels, not supplier inventory holds or supplier-issued tickets/vouchers. Confirm the itinerary, price, seat/room availability, terminal, and check-in details directly with the operator or hotel. The requested Safepay `/order/v1/init` integration is a legacy checkout flow; verify current Safepay account support in sandbox before enabling production.
