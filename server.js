import { createServer } from 'http';
import next from 'next';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import fs from 'fs';
import chalk from 'chalk';
import { WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const dev = process.env.NODE_ENV !== 'production';
const app = next({ dev });
const handle = app.getRequestHandler();
const PORT = process.env.PORT || 3000;

const logClients = new Set();

const logStream = fs.createWriteStream(join(__dirname, 'logs', 'server.log'), { flags: 'a' });

if (!fs.existsSync(join(__dirname, 'logs'))) {
  fs.mkdirSync(join(__dirname, 'logs'));
}

function emitLog(level, data) {
  const logEntry = {
    timestamp: new Date().toISOString(),
    level,
    ...data
  };
  
  logStream.write(JSON.stringify(logEntry) + '\n');
  
  const message = JSON.stringify({
    type: 'log',
    data: logEntry
  });
  
  logClients.forEach((client) => {
    if (client.readyState === 1) {
      client.send(message);
    }
  });
  
  const time = chalk.gray(`[${new Date().toLocaleTimeString()}]`);
  
  switch (level) {
    case 'INFO':
      if (data.event === 'new_visitor') {
        console.log(`${time} ${chalk.green('🆕 New Visitor')} ${chalk.cyan(data.ip)}`);
      } else if (data.event === 'request') {
        const statusColor = data.status >= 500 ? chalk.red : data.status >= 400 ? chalk.yellow : chalk.green;
        const methodColor = data.method === 'GET' ? chalk.blue : data.method === 'POST' ? chalk.magenta : chalk.white;
        console.log(`${time} ${statusColor(data.status)} ${methodColor(data.method)} ${chalk.white(data.route)} ${chalk.dim(data.duration)}`);
      } else if (data.event === 'server_start') {
        console.log(`${time} ${chalk.green('🚀 Server started')} ${chalk.yellow('Port:')} ${chalk.cyan(data.port)}`);
      } else if (data.event === 'ws_connection') {
        console.log(`${time} ${chalk.blue('🔌 WebSocket Client Connected')} ${chalk.dim(`Total: ${data.total}`)}`);
      } else if (data.event === 'ws_disconnection') {
        console.log(`${time} ${chalk.blue('🔌 WebSocket Client Disconnected')} ${chalk.dim(`Total: ${data.total}`)}`);
      } else {
        console.log(`${time} ${chalk.green('ℹ️')} ${data.event || JSON.stringify(data)}`);
      }
      break;
    case 'WARN':
      console.log(`${time} ${chalk.yellow('⚠️')} ${data.event || JSON.stringify(data)}`);
      break;
    case 'ERROR':
      console.log(`${time} ${chalk.red('❌')} ${data.event || JSON.stringify(data)}`);
      break;
    default:
      console.log(JSON.stringify(logEntry));
  }
}

const visitorStats = new Map();

setInterval(() => {
  const now = Date.now();
  let removed = 0;

  for (const [ip, data] of visitorStats.entries()) {
    const lastSeen = new Date(data.lastSeen).getTime();
    if (now - lastSeen > 24 * 60 * 60 * 1000) {
      visitorStats.delete(ip);
      removed++;
    }
  }

  if (removed > 0) {
    emitLog('INFO', { event: 'cleanup', removed, remaining: visitorStats.size });
  }
}, 60 * 60 * 1000);

app.prepare().then(() => {
  const server = createServer((req, res) => {
    const protocol = req.headers['x-forwarded-proto'] || 'http';
    const host = req.headers.host;
    const parsedUrl = new URL(req.url, `${protocol}://${host}`);
    const pathname = parsedUrl.pathname;

    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
               req.headers['x-real-ip'] ||
               req.socket.remoteAddress ||
               'unknown';
    const userAgent = req.headers['user-agent'] || 'unknown';
    const start = Date.now();

    if (!visitorStats.has(ip)) {
      visitorStats.set(ip, {
        firstSeen: new Date().toISOString(),
        visitCount: 0,
        routes: new Set()
      });
      emitLog('INFO', { event: 'new_visitor', ip, userAgent });
    }

    const visitor = visitorStats.get(ip);
    visitor.visitCount++;
    visitor.routes.add(pathname);
    visitor.lastSeen = new Date().toISOString();

    res.on('finish', () => {
      const duration = Date.now() - start;
      emitLog('INFO', {
        event: 'request',
        ip,
        method: req.method,
        route: pathname,
        status: res.statusCode,
        duration: `${duration}ms`,
        visitCount: visitor.visitCount
      });
    });

    const query = Object.fromEntries(parsedUrl.searchParams);
    handle(req, res, { pathname, query });
  });

  const wss = new WebSocketServer({ noServer: true });
  
  server.on('upgrade', (request, socket, head) => {
    const { pathname } = new URL(request.url, `http://${request.headers.host}`);
    
    if (pathname === '/api/logs/stream') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });
  
  wss.on('connection', (ws) => {
    logClients.add(ws);
    emitLog('INFO', { event: 'ws_connection', total: logClients.size });
    
    ws.send(JSON.stringify({
      type: 'connected',
      message: 'Connected to log stream',
      timestamp: new Date().toISOString()
    }));
    
    ws.on('close', () => {
      logClients.delete(ws);
      emitLog('INFO', { event: 'ws_disconnection', total: logClients.size });
    });
    
    ws.on('error', (error) => {
      emitLog('ERROR', { event: 'ws_error', error: error.message });
      logClients.delete(ws);
    });
  });

  server.listen(PORT, (err) => {
    if (err) throw err;
    emitLog('INFO', { event: 'server_start', port: PORT, env: process.env.NODE_ENV || 'development' });
    console.log(chalk.green(`\n✨ WebSocket log stream available at: ws://localhost:${PORT}/api/logs/stream\n`));
  });
});

process.on('SIGINT', () => {
  emitLog('INFO', { event: 'server_shutdown', reason: 'SIGINT' });
  process.exit(0);
});

process.on('SIGTERM', () => {
  emitLog('INFO', { event: 'server_shutdown', reason: 'SIGTERM' });
  process.exit(0);
});