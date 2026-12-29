# HarvestDB

HarvestDB (CropCapture) is a web application for agricultural field data collection and harvest-record querying. It consists of a FastAPI backend, a React/Vite frontend, and a PostgreSQL database.

## Features

- Log in with an email and password.
- Create and list fields and harvest events.
- Create, query, update, and delete harvest records.
- Filter and paginate harvest-record queries.
- Import harvest records from CSV and Excel (`.xlsx`) files. Excel uploads can create missing fields and harvest events. See [Bulk uploads](docs/bulk-uploads.md).
- Attach images to harvest records.
- Export harvest records as CSV.
- Track seed inventory.

There is no public sign-up. Accounts are created with a script, as described in [AUTHENTICATION.md](AUTHENTICATION.md).

## Running Locally

Prerequisites: Python 3.10+, Node.js 22.12+, and Docker with the Compose plugin.

### 1. Start PostgreSQL

From the repository root:

```bash
docker compose -f db_testing/docker-compose.yml up -d
```

This starts PostgreSQL 15 on `localhost:5432` with database `testing_db`, user `myuser`, and password `testing_password`. To initialize the test schema and sample data, run `bash TEST_DB_SETUP.sh` from the repository root. **The setup script drops and recreates the test tables**, so do not run it if you need to preserve data in those tables. See [TEST_DB_SETUP.md](TEST_DB_SETUP.md) for details.

### 2. Install and start the backend

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

Copy `backend/.env.example` to `backend/.env`. It points both database connections at the local test database; set `DATABASE_URL` to your application database when using a separate database. `BIRD_API_KEY` and `ALERT_EMAIL_TO` are only required when `EMAIL_ALERTS` is `true`. At minimum, you need:

```env
DATABASE_URL=postgresql+psycopg://myuser:testing_password@localhost:5432/testing_db
TESTING_DATABASE_URL=postgresql+psycopg://myuser:testing_password@localhost:5432/testing_db
SECRET_KEY=your-generated-key
```

Generate a value for `SECRET_KEY`, which signs login tokens:

```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

The setup script doesn't create the `users` table. Create it once from `backend/`, with the virtual environment active:

```bash
python -c "from app.db.session import engine; from app.models.user import User; User.__table__.create(bind=engine, checkfirst=True)"
```

Then add an account to log in with:

```bash
python -m app.scripts.create_user
```

Start the server from the `backend/` directory:

```bash
uvicorn app.main:app --reload --port 8000
```

The API is available at <http://localhost:8000/api/v1>. The root URL redirects to the interactive API documentation at <http://localhost:8000/docs>. `GET /api/v1/health` checks that the API is running; `GET /api/v1/test-db` checks the test database connection and requires a login token.

When hosting the app, set `APP_ENV=production` to turn off the test database endpoints, and set `ALLOWED_ORIGINS` to the website's address as a JSON list, such as `["https://harvestdb.example.com"]`. With `EMAIL_ALERTS=true`, database problems and unexpected server errors are emailed to `ALERT_EMAIL_TO`, at most once every 15 minutes.

Run backend tests from `backend/` with PostgreSQL running:

```bash
pytest
```

The tests use `TESTING_DATABASE_URL` and create any missing tables. GitHub Actions also runs the backend tests, frontend tests, and frontend build on every pull request.

### 3. Install and start the frontend

In another terminal, from the repository root:

```bash
cd frontend
npm install
npm run dev
```

The frontend is served at <http://localhost:5173> and forwards `/api` requests to `http://localhost:8000`. Set `VITE_BACKEND_URL` in `frontend/.env` to forward them somewhere else, or `VITE_API_BASE_URL` to have the browser call a different API URL directly. Log in with the account you created above. The backend allows `http://localhost:5173` and `http://127.0.0.1:5173` unless `ALLOWED_ORIGINS` is set.

Run frontend tests from `frontend/` with `npm test`.

## API Endpoints

All routes below are prefixed with `/api/v1`. Every route except `/auth/login` and `/health` requires an `Authorization: Bearer <token>` header.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | API health check |
| `GET` | `/test-db` | Test-database connection check (development only) |
| `POST` | `/auth/login` | Check an email and password and return a login token |
| `GET` | `/auth/me` | Get the logged-in user |
| `POST`, `GET` | `/fields/` | Create a field; list fields |
| `POST`, `GET` | `/harvests/` | Create a harvest event (requires `field_id`); list harvest events (optional `field_id`) |
| `POST` | `/harvest-records/?harvest_event_id={id}` | Create a harvest record |
| `GET` | `/harvest-records/` | List records with optional `harvest_event_id`, `field_id`, `plot_number`, `harvest_date_from`, and `harvest_date_to` filters; supports `page` and `page_size` |
| `PATCH`, `DELETE` | `/harvest-records/{record_id}` | Update or delete a harvest record |
| `POST` | `/harvest-records/upload` | Import records from a UTF-8 CSV file (requires `harvest_event_id`) or an XLSX file (requires the `sheet_events` form field); 10 MB limit by default |
| `POST` | `/harvest-records/upload/worksheets` | List an XLSX file's worksheets with the locations and dates found in each |
| `POST`, `GET` | `/harvest-records/{record_id}/images` | Upload images to a record; list its images |
| `GET`, `DELETE` | `/harvest-records/images/{image_id}` | Retrieve or delete an image |
| `GET` | `/exports/harvest-records.csv` | Export records from the application database as CSV |
| `GET` | `/exports/test-harvest-records.csv` | Export records from the test database as CSV (development only); requires that database to be available |
| `POST` | `/seeds/` | Create a new seed inventory record |
| `GET` | `/seeds/` | List all seed inventory records; supports optional `crop_type` filter |
| `GET` | `/seeds/{seed_id}` | Retrieve a seed inventory record by ID |
| `PUT` | `/seeds/{seed_id}` | Update an existing seed inventory record |
| `DELETE` | `/seeds/{seed_id}` | Delete a seed inventory record |

Interactive API documentation at `/docs` includes request and response schemas.

## Project Structure

```text
HarvestDB/
├── backend/
│   ├── app/
│   │   ├── api/v1/endpoints/  # FastAPI route handlers
│   │   ├── core/              # Settings, security, and logging
│   │   ├── db/                # SQLAlchemy base and sessions
│   │   ├── models/            # Fields, harvest events, records, images, seeds, users
│   │   ├── schemas/           # API request and response models
│   │   ├── scripts/           # Account creation and data import
│   │   └── services/          # Business logic and import/export
│   ├── tests/                 # Backend tests
│   └── requirements.txt
├── db_testing/                # PostgreSQL Compose file and SQL setup scripts
├── docs/                      # Feature and import documentation
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   └── services/
│   ├── tests/
│   └── package.json
├── AUTHENTICATION.md
├── TEST_DB_SETUP.md
└── TEST_DB_SETUP.sh
```

## Data Model

- **Field** represents a physical research location and can have multiple harvest events.
- **Harvest event** belongs to a field and stores the harvest date, optional harvest number, and notes.
- **Harvest record** belongs to a harvest event and stores a plot number and flexible measurement data in PostgreSQL `JSONB`.
- **Record image** stores an image and its metadata for a harvest record.
- **Seed inventory** stores a crop type, variety or breeding line, seed weight and count, and notes. It isn't linked to fields or harvests.
- **User** stores a login email, a password hash, and whether the account is active.

The harvest event provides the field and date context for each record, while `dynamic_data` holds measurements that may vary by collection or year.
