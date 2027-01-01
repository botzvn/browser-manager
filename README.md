# BotZVN Manager

> 🇻🇳 [Đọc bằng tiếng Việt](./README.vi.md)

Web-based browser profile manager for BotZVN — create, manage, and launch browser profiles with advanced fingerprint spoofing.

---

## Table of Contents

- [For End Users](#for-end-users)
  - [Requirements](#requirements)
  - [Quick Start with Docker](#quick-start-with-docker)
  - [Running with Docker Compose](#running-with-docker-compose)
  - [Environment Variables](#environment-variables)
  - [Data Structure](#data-structure)
- [For Developers](#for-developers)
  - [Development Requirements](#development-requirements)
  - [Project Structure](#project-structure)
  - [Installation](#installation)
  - [Running in Dev Mode](#running-in-dev-mode)

---

## For End Users

### Requirements

- Docker Engine 24+ (or Docker Desktop)

### Quick Start with Docker

```bash
docker run -d \
  --name botzvn \
  -p 8080:8080 \
  -v botzvn-data:/data \
  botzvn/browser-aio:latest
```

Access the management UI at: **http://localhost:8080**

### Running with Docker Compose

Create a `docker-compose.yml` file:

```yaml
services:
  botzvn:
    image: botzvn/browser-aio:latest
    container_name: botzvn
    restart: unless-stopped
    ports:
      - "8080:8080"
    volumes:
      - ./data:/data
    environment:
      - BOTZVN_WORKER_URL=${BOTZVN_WORKER_URL}
      - BOTZVN_WORKER_TOKEN=${BOTZVN_WORKER_TOKEN}
```

Create a `.env` file:

```env
BOTZVN_WORKER_URL=http://127.0.0.1:18085
BOTZVN_WORKER_TOKEN=
```

Start the service:

```bash
docker compose up -d
```

### Environment Variables

| Variable                | Default                             | Description                                               |
| ----------------------- | ----------------------------------- | --------------------------------------------------------- |
| `PORT` / `MANAGER_PORT` | `8080`                              | HTTP server port                                          |
| `MANAGER_DATA_DIR`      | `.botzvn-manager`                   | Root data directory                                       |
| `PROFILES_DIR`          | `.botzvn-manager/profiles`          | Browser profile storage directory                         |
| `LOGS_DIR`              | `.botzvn-manager/logs`              | Profile session log directory                             |
| `SQLITE_FILE`           | `.botzvn-manager/botzvn-manager.db` | SQLite database path                                      |
| `SCREEN_WIDTH`          | `1365`                              | Default browser screen width                              |
| `SCREEN_HEIGHT`         | `768`                               | Default browser screen height                             |
| `BOTZVN_WORKER_URL`     | `http://127.0.0.1:18085`            | Browser worker HTTP endpoint                              |
| `BOTZVN_WORKER_TOKEN`   | *(empty)*                           | Bearer token for browser worker                           |

### Data Structure

Data is stored by default in the `.botzvn-manager/` directory (or mounted as `/data` volume in Docker).

> **Note:** You can change the storage directory (e.g., to another drive for more space) by configuring the `MANAGER_DATA_DIR=/path/to/new/directory` environment variable in the `.env` file. All databases, profiles, and logs will automatically be moved to this new directory.

```text
.botzvn-manager/ (or $MANAGER_DATA_DIR)
├── botzvn-manager.db     ← SQLite database (profiles, sessions)
├── database-setup.json   ← First-run setup state
├── profiles/             ← Chrome user-data-dir for each profile
│   └── <profile-id>/     ← Created automatically on first browser launch
├── logs/                 ← Browser session log files
└── runtime/              ← Runtime state (PIDs, ports, etc.)
```

---

## For Developers

### Development Requirements

- **Node.js** 20.19+ (see `.nvmrc`)
- **pnpm** 10+ (`npm install -g pnpm`)
- **nvm** (recommended for Node.js version management)
- BotZVN Linux x64 bundle from the BotZVN Browser GitHub Releases page

### Project Structure

```
browser-manager/
├── apps/
│   ├── api/                  ← Entry point: Express API server
│   │   ├── src/server.js     ← Main entry point
│   │   ├── .env.example      ← Environment variable template
│   │   └── package.json
│   └── web/                  ← Entry point: React/Vite frontend
│       ├── src/main.tsx      ← Main entry point
│       ├── vite.config.ts
│       └── package.json
│
├── packages/
│   ├── backend/              ← Shared backend logic
│   │   └── src/
│   │       ├── server.js
│   │       ├── config.js     ← Environment variable reader
│   │       ├── database.js   ← SQLite/PostgreSQL setup
│   │       ├── context.js    ← Runtime context (VNC, CDP bridges)
│   │       ├── modules/
│   │       │   ├── profiles/ ← Profile CRUD
│   │       │   ├── groups/   ← Groups CRUD
│   │       │   ├── proxy/    ← Proxy management
│   │       │   └── setup/    ← Setup wizard
│   │       ├── proxy/        ← CDP & VNC WebSocket proxy
│   │       ├── runtime/      ← Browser process manager
│   │       ├── middleware/
│   │       └── utils/
│   └── frontend/             ← Shared UI components & logic
│       └── src/
│           ├── features/     ← Feature modules (profiles, groups...)
│           ├── components/   ← Shared UI components
│           ├── lib/          ← i18n, api client, utilities
│           └── locales/      ← Translation files
│               ├── vi/       ← Vietnamese (vi)
│               └── en/       ← English (en)
│
├── package.json              ← Workspace root
└── pnpm-workspace.yaml
```

### Installation

**1. Clone the repo and install dependencies:**

```bash
git clone <repo-url> browser-manager
cd browser-manager
pnpm install
```

**2. Configure `.env`:**

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

```bash
# apps/api/.env
BOTZVN_WORKER_URL=http://127.0.0.1:18085
BOTZVN_WORKER_TOKEN=<your_worker_token>
```

### Running in Dev Mode

Core runs as a pure Node.js control plane (no Docker required for backend dev). Point it at a running `botzvn/browser-worker` container for browser execution:

```bash
# Start both API and Web dev servers
pnpm dev

# Or run separately
pnpm dev:api   # API control plane (native Node, default port 8082)
pnpm dev:web   # Web dev server (default port 6789)
```

| Server | URL                   | Description                  |
| ------ | --------------------- | ---------------------------- |
| API    | http://localhost:8082 | Express REST API + WebSocket |
| Web    | http://localhost:6789 | Vite dev server (hot reload) |

### Build the Control Plane Docker image

```bash
docker build -f docker/Dockerfile -t botzvn/manager-core:latest .
```
