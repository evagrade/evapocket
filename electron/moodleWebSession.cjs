/**
 * Cliente HTTP con cookie jar en memoria (solo proceso principal Electron)
 * para abrir sesiones web de Moodle (MoodleSession + sesskey) y enviar formularios
 * modedit.php sin verse bloqueado por las restricciones CORS/Cookie de Chromium.
 */

const cookieJars = new Map();

function getJar(sessionKey) {
  let jar = cookieJars.get(sessionKey);
  if (!jar) {
    jar = new Map();
    cookieJars.set(sessionKey, jar);
  }
  return jar;
}

function absorbSetCookies(jar, headers) {
  let setCookies = [];
  if (typeof headers.getSetCookie === 'function') {
    setCookies = headers.getSetCookie();
  } else {
    const raw = headers.get('set-cookie');
    if (raw) setCookies = [raw];
  }
  for (const sc of setCookies) {
    const pair = String(sc).split(';')[0];
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name) continue;
    if (!value || value === 'deleted') {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
}

function buildCookieHeader(jar) {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function clearMoodleWebSession(sessionKey) {
  if (sessionKey) {
    cookieJars.delete(sessionKey);
  } else {
    cookieJars.clear();
  }
}

function buildBinaryMultipartBody(entries) {
  const boundary = `----EvaPocketBinBoundary${Date.now()}${Math.random().toString(16).slice(2, 10)}`;
  const parts = [];
  for (const entry of entries) {
    if (!entry || !entry.key) continue;
    const safeKey = String(entry.key).replace(/["\r\n]/g, '_');
    if (entry.type === 'string') {
      parts.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${safeKey}"\r\n\r\n`,
          'utf8'
        )
      );
      parts.push(Buffer.from(String(entry.value ?? ''), 'utf8'));
      parts.push(Buffer.from('\r\n', 'utf8'));
    } else if (entry.type === 'base64File') {
      const safeFileName = String(entry.fileName || 'upload.bin').replace(/["\r\n]/g, '_');
      const mime = String(entry.contentType || 'application/octet-stream').replace(/[\r\n]/g, '');
      parts.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${safeKey}"; filename="${safeFileName}"\r\nContent-Type: ${mime}\r\n\r\n`,
          'utf8'
        )
      );
      parts.push(Buffer.from(String(entry.value || ''), 'base64'));
      parts.push(Buffer.from('\r\n', 'utf8'));
    }
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/**
 * Ejecuta una petición HTTP siguiendo manualmente hasta 8 redirecciones mientras
 * conserva las cookies en memoria para el perfil indicado.
 */
async function moodleWebRequest({
  sessionKey,
  url,
  method = 'GET',
  headers = {},
  body,
  multipart,
  maxRedirects = 8,
  fetchImpl = fetch,
}) {
  if (!sessionKey || typeof sessionKey !== 'string') {
    throw new Error('sessionKey requerido');
  }
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('URL no válida para sesión web de Moodle');
  }

  const jar = getJar(sessionKey);
  let currentUrl = url;
  let currentMethod = String(method || 'GET').toUpperCase();
  let currentBody = body;
  let currentMultipart = Array.isArray(multipart) && multipart.length > 0 ? multipart : undefined;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const reqHeaders = {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 EvaPocket/1.0',
      ...headers,
    };
    let effectiveBody = currentBody;
    if (currentMethod === 'GET' || currentMethod === 'HEAD') {
      for (const k of Object.keys(reqHeaders)) {
        if (k.toLowerCase() === 'content-type') {
          delete reqHeaders[k];
        }
      }
      effectiveBody = undefined;
    } else if (currentMultipart) {
      const built = buildBinaryMultipartBody(currentMultipart);
      for (const k of Object.keys(reqHeaders)) {
        if (k.toLowerCase() === 'content-type') {
          delete reqHeaders[k];
        }
      }
      reqHeaders['Content-Type'] = built.contentType;
      effectiveBody = built.body;
    }
    const cookieHeader = buildCookieHeader(jar);
    if (cookieHeader) {
      reqHeaders.Cookie = cookieHeader;
    }

    const res = await fetchImpl(currentUrl, {
      method: currentMethod,
      headers: reqHeaders,
      body: effectiveBody,
      redirect: 'manual',
    });

    absorbSetCookies(jar, res.headers);

    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location && hop < maxRedirects) {
      currentUrl = new URL(location, currentUrl).toString();
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        currentMethod = 'GET';
        currentBody = undefined;
        currentMultipart = undefined;
      }
      continue;
    }

    const text = await res.text();
    return {
      status: res.status,
      url: currentUrl,
      body: text,
      redirected: hop > 0,
    };
  }

  throw new Error('Demasiadas redirecciones en la sesión web de Moodle');
}

module.exports = {
  moodleWebRequest,
  clearMoodleWebSession,
  buildBinaryMultipartBody,
};
