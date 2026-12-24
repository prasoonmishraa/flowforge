# FlowForge

A reliable workflow orchestration and background job execution platform built with Node.js, Express, PostgreSQL, and Redis.

FlowForge supports dependency-aware workflows, asynchronous execution, retry policies, execution recovery, and observability through a modular backend architecture.

## Architecture

FlowForge runs as a modular backend with independently managed application processes.

| Component | Responsibility |
|---|---|
| React | Frontend dashboard (planned) |
| Express API | REST API, authentication, and workflow management |
| PostgreSQL | Persistent storage and transactional outbox |
| Redis | Job queue and process coordination |
| Execution Worker | Executes workflow steps |
| Outbox Publisher | Reliably publishes execution jobs to Redis |

## Tech Stack

- **Backend:** Node.js, Express
- **Database:** PostgreSQL
- **Queue and coordination:** Redis, BullMQ
- **Authentication:** JWT, bcrypt
- **Validation:** Zod
- **Logging:** Pino
- **Security:** Helmet, CORS
- **Testing:** Vitest, Supertest
- **Containerization:** Docker, Docker Compose

## Core Features

- Workflow creation and management
- Workflow steps and dependency definitions
- Dependency-aware DAG execution
- Immutable execution snapshots
- Transactional outbox pattern
- Background job processing with BullMQ
- Configurable step retries and exponential backoff
- Step timeouts and cancellation
- Execution leases, heartbeats, and automatic recovery
- JWT authentication and workflow ownership authorization
- Structured logging and request correlation IDs
- Execution and outbox metrics
- Health and readiness monitoring

## Running with Docker

### Prerequisites

- Docker Desktop
- Docker Compose

### 1. Configure environment

Create the local environment file:

```bash
cp server/.env.example server/.env
```

Set a strong `JWT_SECRET` containing at least 32 bytes in `server/.env`.

Never commit environment files or production secrets.

### 2. Start PostgreSQL and Redis

```bash
docker compose up -d postgres redis
```

Wait for both services to become healthy:

```bash
docker compose ps
```

### 3. Initialize the database

For a fresh database, restore the PostgreSQL 18 schema baseline:

```bash
docker compose exec -T postgres psql \
  -v ON_ERROR_STOP=1 \
  -U flowforge \
  -d flowforge \
  < server/src/db/schema.sql
```

The baseline includes the database structure represented by migrations 001–009. Do not apply those migrations again after restoring it.

### 4. Start the application

```bash
docker compose up -d --build api worker outbox-publisher
```

### 5. Verify the application

API health:

```bash
curl http://localhost:3000/api/health
```

Application readiness:

```bash
curl http://localhost:3000/api/health/ready
```

View service status:

```bash
docker compose ps
```

### 6. View logs

```bash
docker compose logs -f api
docker compose logs -f worker
docker compose logs -f outbox-publisher
```

### 7. Stop the application

```bash
docker compose down
```

Named database and Redis volumes are preserved.

Use `docker compose down -v` only when intentionally deleting the persisted Docker data.

## Testing

Run the backend test suite:

```bash
cd server
npm test
```

## Project Status

**Backend:** Core workflow orchestration, authentication, reliability, observability, and Docker-based execution are implemented.

**Frontend:** React dashboard is planned.

**Deployment:** Production deployment and CI/CD improvements are ongoing areas of work.

## Engineering Principles

- Modular monolith before microservices
- Transactional consistency
- Explicit execution state transitions
- Idempotent job processing
- Reliable background execution
- Observable and recoverable processes
- Automated integration and end-to-end testing

## Future Improvements

- React workflow dashboard
- Real-time execution updates
- Production deployment
- CI/CD automation
- Additional workflow step integrations
