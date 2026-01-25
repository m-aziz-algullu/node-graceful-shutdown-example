# Node.js Graceful Shutdown Example

Production-ready graceful shutdown implementation for Node.js/Express applications.

## 🎯 Features

- Active request tracking and completion
- Resource cleanup (database, Redis, connections)
- Timeout handling to prevent hanging shutdowns
- Signal handling (SIGTERM, SIGINT)
- Health check endpoint (`/health`)
- Request timeout management
- Comprehensive error handling

## 🚀 Quick Start

```bash
npm install
npm start
```

Server runs on port 3000 (configurable via `PORT` environment variable).

## 📋 API Endpoints

- `GET /` - Server status
- `GET /health` - Health check (returns 503 during shutdown)
- `GET /slow` - Slow endpoint (5s) for testing graceful shutdown
- `GET /data` - Simulated database query

## 🧪 Testing

```bash
# Start server
npm start

# Make a slow request
curl http://localhost:3000/slow

# Send SIGTERM (Ctrl+C) - server waits for request to complete
```

## ⚙️ Configuration

```bash
PORT=3000                                    # Server port
GRACEFUL_SHUTDOWN_TIMEOUT_MS=30000          # Shutdown timeout (30s)
REQUEST_TIMEOUT_MS=10000                    # Request timeout (10s)
NODE_ENV=production
```

## 📖 How It Works

1. Signal received (SIGTERM/SIGINT)
2. Set shutdown flag (reject new requests with 503)
3. Close server (stop accepting connections)
4. Wait for active requests to complete (with timeout)
5. Cleanup resources (database, Redis, etc.)
6. Exit process

## 📝 Notes

- Replace simulated cleanup functions with your actual resource cleanup logic
- Adjust timeouts based on your application requirements
- Use with process managers like PM2 or Kubernetes in production

## 📄 License

ISC
