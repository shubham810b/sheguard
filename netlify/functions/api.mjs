import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { app } = require('../../server.js');

/**
 * Adapts a Netlify Functions Web Request into an Express-compatible
 * Node IncomingMessage / ServerResponse pair without extra dependencies.
 */
export default async function handler(req) {
  const url = new URL(req.url);
  const bodyBuf =
    req.method === 'GET' || req.method === 'HEAD'
      ? Buffer.alloc(0)
      : Buffer.from(await req.arrayBuffer());

  const headers = {};
  req.headers.forEach((val, key) => {
    headers[key.toLowerCase()] = val;
  });

  return new Promise((resolve) => {
    const reqStream = new EventEmitter();
    reqStream.method = req.method;
    reqStream.url = `${url.pathname}${url.search}`;
    reqStream.originalUrl = reqStream.url;
    reqStream.headers = headers;
    reqStream.ip = headers['x-nf-client-connection-ip'] || '127.0.0.1';
    reqStream.socket = { remoteAddress: reqStream.ip };
    reqStream.connection = reqStream.socket;
    reqStream.httpVersion = '1.1';
    reqStream.readable = true;
    reqStream.pipe = () => reqStream;
    reqStream.unpipe = () => reqStream;
    reqStream.pause = () => reqStream;
    reqStream.resume = () => reqStream;

    const resHeaders = new Headers();
    const chunks = [];
    const resObj = new EventEmitter();
    resObj.statusCode = 200;
    resObj.locals = {};
    resObj.setHeader = (k, v) => resHeaders.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    resObj.getHeader = (k) => resHeaders.get(k);
    resObj.getHeaders = () => Object.fromEntries(resHeaders.entries());
    resObj.hasHeader = (k) => resHeaders.has(k);
    resObj.removeHeader = (k) => resHeaders.delete(k);
    resObj.writeHead = (code, hdrs = {}) => {
      resObj.statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) resObj.setHeader(k, v);
      return resObj;
    };
    resObj.write = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    resObj.end = (chunk) => {
      if (chunk) resObj.write(chunk);
      resObj.emit('finish');
      resolve(
        new Response(Buffer.concat(chunks), {
          status: resObj.statusCode,
          headers: resHeaders,
        })
      );
    };

    app(reqStream, resObj);

    queueMicrotask(() => {
      if (bodyBuf.length > 0) {
        reqStream.emit('data', bodyBuf);
      }
      reqStream.emit('end');
    });
  });
}
