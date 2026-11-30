import { createServer } from 'node:http';
import { attachSocketServer } from './network/socket-server';

const PORT = Number(process.env.PORT ?? 3001);
const CORS = (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',');

const http = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, ...net.manager.stats }));
    return;
  }
  res.writeHead(404);
  res.end();
});

const net = attachSocketServer(http, CORS);
http.listen(PORT, () => console.info(`[itvr-server] listening on :${PORT} (cors: ${CORS.join(', ')})`));
