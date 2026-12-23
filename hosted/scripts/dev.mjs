// Runs the server on this computer: EMAILBISON_API_KEY=... node scripts/dev.mjs
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { createApp } from '../src/app.mjs';

const port = Number(process.env.PORT ?? 3334);
const app = createApp(process.env);

createServer(async (req, res) => {
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const response = await app(
    new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method,
      headers: /** @type {any} */ (req.headers),
      ...(hasBody ? { body: /** @type {any} */ (Readable.toWeb(req)), duplex: 'half' } : {}),
    }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/mcp`));
