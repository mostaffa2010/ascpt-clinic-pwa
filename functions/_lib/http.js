// ========================================================
// ASCPT - Cloudflare Pages Functions HTTP helpers
// Adapts a Pages Function context to the req/res shape the
// original Vercel handlers were written against, so the route
// logic stays line-for-line identical.
// ========================================================

export class ResponseAdapter {
  constructor() {
    this.statusCode = 200;
    this.headers = new Headers();
    this.body = undefined;
  }

  setHeader(name, value) {
    this.headers.set(name, value);
  }

  status(code) {
    this.statusCode = code;
    return this;
  }

  json(payload) {
    if (!this.headers.has('Content-Type')) {
      this.headers.set('Content-Type', 'application/json; charset=utf-8');
    }
    this.body = JSON.stringify(payload);
    return this.toResponse();
  }

  end() {
    return this.toResponse();
  }

  toResponse() {
    return new Response(this.body === undefined ? null : this.body, {
      status: this.statusCode,
      headers: this.headers
    });
  }
}

export function jsonResponse(status, payload, extraHeaders) {
  const headers = new Headers(extraHeaders || {});
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json; charset=utf-8');
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function headerObject(request) {
  const headers = {};
  for (const [key, value] of request.headers) {
    headers[key.toLowerCase()] = value;
  }
  return headers;
}

// Builds the req object the handlers expect. Body parsing is silent:
// an unparsable body leaves req.body undefined, exactly like a missing body.
export async function buildRequest(context) {
  const request = context.request;
  const url = new URL(request.url);
  const query = {};
  url.searchParams.forEach((value, key) => {
    query[key] = value;
  });

  const headers = headerObject(request);
  let body;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    let text = '';
    try {
      text = await request.text();
    } catch (_) {
      text = '';
    }
    if (text) {
      try {
        body = JSON.parse(text);
      } catch (_) {
        body = undefined;
      }
    }
  }

  return {
    method: request.method,
    headers,
    query,
    body,
    url: request.url
  };
}

// Runs a req/res style handler inside a Pages Function.
export async function runHandler(context, handler) {
  const req = await buildRequest(context);
  const res = new ResponseAdapter();
  const result = await handler(req, res, context);
  return result instanceof Response ? result : res.toResponse();
}
