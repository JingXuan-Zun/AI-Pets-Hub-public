import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { defineConfig, mergeConfig, type Plugin, type UserConfig } from 'vite';
import baseConfig from './vite.config';

// Dev server for the memory brain trial page (brain-lab.html) only: same as the app's, plus a
// small log of what the person trying it does (level, clicks, buttons, camera), so the developer
// can see where they were when they give feedback. Local only; nothing leaves this computer.

const LOG_FILE = path.resolve(process.env.BRAIN_LAB_LOG ?? path.join(os.tmpdir(), 'brain-lab-log.jsonl'));

function brainLabLog(): Plugin {
  return {
    configureServer(server) {
      server.middlewares.use('/__brain-log', (request, response) => {
        if (request.method !== 'POST') { response.statusCode = 405; response.end(); return; }
        let body = '';
        request.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); if (body.length > 20_000) request.destroy(); });
        request.on('end', () => {
          try {
            const event = JSON.parse(body) as Record<string, unknown>;
            fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
            fs.appendFileSync(LOG_FILE, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`, 'utf8');
          } catch { /* ignore broken lines */ }
          response.statusCode = 204;
          response.end();
        });
      });
    },
    name: 'brain-lab-log',
  };
}

export default defineConfig((env) => {
  const base = typeof baseConfig === 'function' ? baseConfig(env) : baseConfig;
  return mergeConfig(base as UserConfig, {
    // Its own dependency cache, so it never touches the one the pet's dev server uses, and only
    // the two pages are scanned (not the voice runtime or old release folders).
    cacheDir: process.env.BRAIN_LAB_CACHE ?? path.join(os.tmpdir(), 'vite-brain-lab-cache'),
    optimizeDeps: { entries: ['index.html', 'brain-lab.html'] },
    plugins: [brainLabLog()],
  });
});
