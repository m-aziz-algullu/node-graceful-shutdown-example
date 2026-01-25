const express = require('express');
const http = require('http');

const config = {
    port: process.env.PORT || 3000,
    gracefulShutdownTimeout: parseInt(process.env.GRACEFUL_SHUTDOWN_TIMEOUT_MS || '30000', 10),
    requestTimeout: parseInt(process.env.REQUEST_TIMEOUT_MS || '10000', 10),
    healthCheckPath: '/health',
};

const appState = {
    isShuttingDown: false,
    activeRequests: new Set(),
    server: null,
    shutdownStartTime: null,
};

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use((req, res, next) => {
    if (appState.isShuttingDown) {
        res.status(503).json({
            error: 'Service Unavailable',
            message: 'Server is shutting down. Please try again later.',
            retryAfter: config.gracefulShutdownTimeout / 1000,
        });
        return;
    }

    const requestId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    req.requestId = requestId;
    appState.activeRequests.add(requestId);

    console.log(`[${requestId}] ${req.method} ${req.path} - Request started (Active: ${appState.activeRequests.size})`);

    res.on('finish', () => {
        appState.activeRequests.delete(requestId);
        console.log(`[${requestId}] ${req.method} ${req.path} - Request completed (Active: ${appState.activeRequests.size})`);
    });

    res.on('close', () => {
        if (appState.activeRequests.has(requestId)) {
            appState.activeRequests.delete(requestId);
            console.log(`[${requestId}] ${req.method} ${req.path} - Request closed/aborted (Active: ${appState.activeRequests.size})`);
        }
    });

    const timeout = setTimeout(() => {
        if (!res.headersSent) {
            res.status(504).json({
                error: 'Gateway Timeout',
                message: 'Request timeout',
            });
            res.end();
        }
    }, config.requestTimeout);

    res.on('finish', () => clearTimeout(timeout));
    res.on('close', () => clearTimeout(timeout));

    next();
});

app.get('/', (req, res) => {
    res.json({
        message: 'Welcome to Graceful Shutdown Example',
        status: 'running',
        activeRequests: appState.activeRequests.size,
        uptime: process.uptime(),
    });
});

app.get(config.healthCheckPath, (req, res) => {
    if (appState.isShuttingDown) {
        return res.status(503).json({
            status: 'shutting_down',
            message: 'Server is shutting down',
        });
    }

    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        activeRequests: appState.activeRequests.size,
        memory: process.memoryUsage(),
    });
});

app.get('/slow', async (req, res) => {
    console.log(`[${req.requestId}] Slow endpoint started`);

    await new Promise(resolve => setTimeout(resolve, 5000));

    res.json({
        message: 'Slow response completed',
        duration: '5 seconds',
        requestId: req.requestId,
    });
});

app.get('/data', async (req, res) => {
    await new Promise(resolve => setTimeout(resolve, 100));

    res.json({
        data: [
            { id: 1, name: 'Item 1' },
            { id: 2, name: 'Item 2' },
            { id: 3, name: 'Item 3' },
        ],
        requestId: req.requestId,
    });
});

app.use((err, req, res, next) => {
    console.error(`[${req.requestId || 'unknown'}] Error:`, err);

    if (!res.headersSent) {
        res.status(err.status || 500).json({
            error: 'Internal Server Error',
            message: process.env.NODE_ENV === 'production'
                ? 'An error occurred'
                : err.message,
            requestId: req.requestId,
        });
    }
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        error: 'Not Found',
        message: `Route ${req.method} ${req.path} not found`,
    });
});


async function cleanupResources() {
    console.log('Cleaning up resources...');

    await new Promise(resolve => setTimeout(resolve, 500));
    console.log('✓ Database connections closed');

    await new Promise(resolve => setTimeout(resolve, 200));
    console.log('✓ Redis connections closed');

    await new Promise(resolve => setTimeout(resolve, 200));
    console.log('✓ Message queue connections closed');

    console.log('✓ All resources cleaned up');
}

async function waitForActiveRequests(maxWaitTime) {
    const startTime = Date.now();
    const checkInterval = 100;

    return new Promise((resolve) => {
        const checkRequests = setInterval(() => {
            const elapsed = Date.now() - startTime;
            const remaining = appState.activeRequests.size;

            if (remaining === 0) {
                clearInterval(checkRequests);
                console.log(`✓ All active requests completed (waited ${elapsed}ms)`);
                resolve(true);
                return;
            }

            if (elapsed >= maxWaitTime) {
                clearInterval(checkRequests);
                console.warn(`⚠ Timeout waiting for requests. ${remaining} requests still active after ${elapsed}ms`);
                resolve(false);
                return;
            }

            console.log(`⏳ Waiting for ${remaining} active request(s) to complete... (${elapsed}ms elapsed)`);
        }, checkInterval);
    });
}

async function gracefulShutdown(signal) {
    if (appState.isShuttingDown) {
        console.log('Shutdown already in progress, ignoring signal:', signal);
        return;
    }

    appState.isShuttingDown = true;
    appState.shutdownStartTime = Date.now();

    console.log(`\n🛑 Received ${signal}. Initiating graceful shutdown...`);
    console.log(`   Active requests: ${appState.activeRequests.size}`);
    console.log(`   Timeout: ${config.gracefulShutdownTimeout}ms\n`);

    try {
        console.log('Step 1: Closing server to new connections...');
        await new Promise((resolve, reject) => {
            if (!appState.server) {
                return resolve();
            }

            appState.server.close((err) => {
                if (err) {
                    console.error('Error closing server:', err);
                    reject(err);
                } else {
                    console.log('✓ Server closed to new connections');
                    resolve();
                }
            });
        });

        console.log('\nStep 2: Waiting for active requests to complete...');
        const allCompleted = await waitForActiveRequests(config.gracefulShutdownTimeout);

        if (!allCompleted) {
            console.warn('⚠ Some requests did not complete within timeout. Proceeding with shutdown...');
        }

        console.log('\nStep 3: Cleaning up resources...');
        await cleanupResources();

        const shutdownDuration = Date.now() - appState.shutdownStartTime;
        console.log(`\n✅ Graceful shutdown completed in ${shutdownDuration}ms`);
        console.log('   Process exiting...\n');

        process.exit(0);
    } catch (error) {
        console.error('❌ Error during graceful shutdown:', error);
        console.error('   Forcing exit...\n');
        process.exit(1);
    }
}

function forceShutdown() {
    console.error('\n⚠ Force shutdown triggered due to timeout');
    console.error(`   ${appState.activeRequests.size} requests were forcefully terminated\n`);
    process.exit(1);
}

/**
 * Setup signal handlers
 */
function setupSignalHandlers() {
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

    process.on('SIGINT', () => gracefulShutdown('SIGINT'));

    process.on('uncaughtException', (error) => {
        console.error('Uncaught Exception:', error);
        gracefulShutdown('uncaughtException').then(() => {
            process.exit(1);
        });
    });

    process.on('unhandledRejection', (reason, promise) => {
        console.error('Unhandled Rejection at:', promise, 'reason:', reason);
        gracefulShutdown('unhandledRejection').then(() => {
            process.exit(1);
        });
    });
}

async function startServer() {
    return new Promise((resolve, reject) => {
        try {
            appState.server = http.createServer(app);

            appState.server.listen(config.port, () => {
                console.log('🚀 Server started successfully');
                console.log(`   Port: ${config.port}`);
                console.log(`   Environment: ${process.env.NODE_ENV || 'development'}`);
                console.log(`   Health check: http://localhost:${config.port}${config.healthCheckPath}`);
                console.log(`   Graceful shutdown timeout: ${config.gracefulShutdownTimeout}ms\n`);
                resolve(appState.server);
            });

            appState.server.on('error', (error) => {
                if (error.code === 'EADDRINUSE') {
                    console.error(`❌ Port ${config.port} is already in use`);
                } else {
                    console.error('❌ Server error:', error);
                }
                reject(error);
            });
        } catch (error) {
            console.error('❌ Failed to start server:', error);
            reject(error);
        }
    });
}

async function main() {
    try {
        setupSignalHandlers();

        await startServer();

        console.log('Server is ready to accept connections\n');
    } catch (error) {
        console.error('Failed to start application:', error);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = {
    app,
    appState,
    startServer,
    gracefulShutdown,
    cleanupResources,
};
