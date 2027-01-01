# BotZVN Manager

> 🇬🇧 [Read in English](./README.md)

Trình quản lý browser profile cho BotZVN — giao diện web để tạo, quản lý và chạy các browser profile với fingerprint spoofing nâng cao.

---

## Mục lục

- [Dành cho người dùng cuối](#dành-cho-người-dùng-cuối)
  - [Yêu cầu](#yêu-cầu)
  - [Chạy nhanh với Docker](#chạy-nhanh-với-docker)
  - [Chạy bằng Docker Compose](#chạy-bằng-docker-compose)
  - [Biến môi trường](#biến-môi-trường)
  - [Cấu trúc dữ liệu](#cấu-trúc-dữ-liệu)
- [Dành cho developer](#dành-cho-developer)
  - [Yêu cầu phát triển](#yêu-cầu-phát-triển)
  - [Cấu trúc project](#cấu-trúc-project)
  - [Cài đặt](#cài-đặt)
  - [Chạy dev mode](#chạy-dev-mode)

---

## Dành cho người dùng cuối

### Yêu cầu

- Docker Engine 24+ (hoặc Docker Desktop)

### Chạy nhanh với Docker

```bash
docker run -d \
  --name botzvn \
  -p 8080:8080 \
  -v botzvn-data:/data \
  botzvn/browser-aio:latest
```

Truy cập giao diện quản lý tại: **http://localhost:8080**

### Chạy bằng Docker Compose

Tạo file `docker-compose.yml`:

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

Tạo file `.env`:

```env
BOTZVN_WORKER_URL=http://127.0.0.1:18085
BOTZVN_WORKER_TOKEN=
```

Chạy:

```bash
docker compose up -d
```

### Biến môi trường

| Biến                    | Mặc định                            | Mô tả                                       |
| ----------------------- | ----------------------------------- | ------------------------------------------- |
| `PORT` / `MANAGER_PORT` | `8080`                              | Cổng HTTP server                            |
| `MANAGER_DATA_DIR`      | `.botzvn-manager`                   | Thư mục lưu toàn bộ dữ liệu                 |
| `PROFILES_DIR`          | `.botzvn-manager/profiles`          | Thư mục chứa browser profiles               |
| `LOGS_DIR`              | `.botzvn-manager/logs`              | Thư mục log của các profile                 |
| `SQLITE_FILE`           | `.botzvn-manager/botzvn-manager.db` | Đường dẫn SQLite database                   |
| `SCREEN_WIDTH`          | `1365`                              | Độ rộng màn hình browser mặc định           |
| `SCREEN_HEIGHT`         | `768`                               | Chiều cao màn hình browser mặc định         |
| `BOTZVN_WORKER_URL`     | `http://127.0.0.1:18085`            | Endpoint HTTP của browser worker            |
| `BOTZVN_WORKER_TOKEN`   | *(trống)*                           | Bearer token xác thực với browser worker    |
| `VIEW_IDLE_MS`          | `30000`                             | Thời gian idle trước khi đóng VNC view (ms) |

### Cấu trúc dữ liệu

Dữ liệu được lưu mặc định trong thư mục `.botzvn-manager/` (hoặc mount volume `/data` khi dùng Docker).

> **Lưu ý:** Bạn có thể đổi thư mục lưu trữ sang nơi khác (ví dụ ra ổ đĩa khác để có thêm dung lượng) bằng cách cấu hình biến môi trường `MANAGER_DATA_DIR=/đường/dẫn/tới/thư/mục/mới` trong file `.env`. Toàn bộ database, profiles và logs sẽ tự động được chuyển sang thư mục mới này.

```text
.botzvn-manager/ (hoặc $MANAGER_DATA_DIR)
├── botzvn-manager.db     ← SQLite database (profiles, sessions)
├── database-setup.json   ← Trạng thái setup lần đầu
├── profiles/             ← Chrome user-data-dir của từng profile
│   └── <profile-id>/     ← Tạo tự động khi browser chạy lần đầu
├── logs/                 ← Log file của các browser session
└── runtime/              ← Runtime state (PID, ports, v.v.)
```

---

## Dành cho developer

### Yêu cầu phát triển

- **Node.js** 20.19+ (xem file `.nvmrc`)
- **pnpm** 10+ (`npm install -g pnpm`)
- **nvm** (khuyến nghị để quản lý version Node.js)
- Bundle BotZVN Linux x64 từ trang GitHub Releases của BotZVN Browser

### Cấu trúc project

```
browser-manager/
├── apps/
│   ├── api/                  ← Entry point: Express API server
│   │   ├── src/server.js     ← Main entry point
│   │   ├── .env.example      ← Mẫu biến môi trường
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
│   │       ├── config.js     ← Đọc env vars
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
│           └── locales/      ← Translation files (vi/, en/)
│               ├── vi/
│               └── en/
│
├── package.json              ← Workspace root
└── pnpm-workspace.yaml
```

### Cài đặt & Thiết lập môi trường dev

**1. Clone repo và cài dependencies:**

```bash
git clone <repo-url> browser-manager
cd browser-manager
pnpm install
```

**2. Cấu hình `.env`:**

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

```bash
# apps/api/.env
BOTZVN_WORKER_URL=http://127.0.0.1:18085
BOTZVN_WORKER_TOKEN=<your_worker_token>
```

### Chạy dev mode

Core chạy như **Control Plane Node.js thuần** (không cần Docker cho backend dev). Trỏ tới container `botzvn/browser-worker` để thực thi trình duyệt:

```bash
# Chạy cả API và Web dev server
pnpm dev

# Hoặc chạy riêng từng phần
pnpm dev:api   # API control plane (Node native, mặc định port 8082)
pnpm dev:web   # Web dev server (mặc định port 6789)
```

| Server | URL                   | Mô tả                        |
| ------ | --------------------- | ---------------------------- |
| API    | http://localhost:8082 | Express REST API + WebSocket |
| Web    | http://localhost:6789 | Vite dev server (hot reload) |

---

### Build Control Plane Docker image

```bash
docker build -f docker/Dockerfile -t botzvn/manager-core:latest .
```
