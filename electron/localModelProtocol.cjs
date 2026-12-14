const fs = require('fs');
const { net, protocol } = require('electron');
const { pathToFileURL } = require('url');

const LOCAL_MODEL_PROTOCOL_SCHEME = 'desktop-pet-file';

if (protocol?.registerSchemesAsPrivileged) {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: LOCAL_MODEL_PROTOCOL_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

function decodeLocalModelProtocolPath(requestUrl) {
  const parsedUrl = new URL(requestUrl);
  const decodedPathname = decodeURIComponent(parsedUrl.pathname || '');

  if (process.platform === 'win32') {
    if (decodedPathname.startsWith('/unc/')) {
      return `\\\\${decodedPathname.slice('/unc/'.length).replace(/\//g, '\\')}`;
    }

    return decodedPathname.replace(/^\/+/u, '').replace(/\//g, '\\');
  }

  return decodedPathname;
}

function registerLocalModelProtocol(options = {}) {
  const normalizedOptions = typeof options === 'function'
    ? { log: options }
    : (options ?? {});
  const targetSession = normalizedOptions.session ?? null;
  const log = typeof normalizedOptions.log === 'function'
    ? normalizedOptions.log
    : () => {};
  const targetProtocol = targetSession?.protocol ?? protocol;

  if (!targetProtocol?.handle) {
    return;
  }

  targetProtocol.handle(LOCAL_MODEL_PROTOCOL_SCHEME, async (request) => {
    try {
      const localPath = decodeLocalModelProtocolPath(request.url);
      if (!localPath || !fs.existsSync(localPath)) {
        log('local-model-protocol missing file', {
          requestUrl: request.url,
          localPath,
        });
        return new Response('Not Found', { status: 404 });
      }

      const response = await net.fetch(pathToFileURL(localPath).toString());
      // The page (http://127.0.0.1 in dev, file:// when packaged) reads pixels of these files:
      // a 2D video pet measures where the character is in its frame (12-08: without this header
      // the frame was "tainted", the measurement silently failed and the whole wide, mostly
      // transparent frame was used, so the pet stopped far from the edge of its area).
      const headers = new Headers(response.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(response.body, { headers, status: response.status, statusText: response.statusText });
    } catch (error) {
      log('local-model-protocol failed', error?.stack || error);
      return new Response('Internal Error', { status: 500 });
    }
  });
}

module.exports = {
  LOCAL_MODEL_PROTOCOL_SCHEME,
  decodeLocalModelProtocolPath,
  registerLocalModelProtocol,
};
