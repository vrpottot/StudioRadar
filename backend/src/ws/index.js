import { WebSocketServer, WebSocket } from 'ws';

let wss = null;

/**
 * Инициализация WebSocket сервера
 * @param {import('http').Server} server 
 */
export function initWs(server, auth) {
  wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/ws/leads' || !auth?.originAllowed(request) || !auth.authenticated(request)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
  });

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ 
      type: 'connected', 
      message: 'StudioRadar WebSocket Active' 
    }));
  });

  return wss;
}

/**
 * Рассылка события всем подключенным клиентам
 * @param {object} data - Данные для отправки
 */
export function broadcast(data) {
  if (!wss) return;
  const payload = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}
