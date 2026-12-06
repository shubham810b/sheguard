/**
 * Lightweight sliding-window rate limiter middleware for Express APIs.
 */
function createRateLimiter({ windowMs = 60_000, max = 120, message = 'Too many requests. Please slow down.' } = {}) {
  const hits = new Map();

  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.ip || 'local'}:${req.baseUrl || ''}`;
    let entry = hits.get(key);

    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
    }

    entry.count += 1;
    hits.set(key, entry);

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

    if (entry.count > max) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({ error: message, retryAfterSeconds: retrySec });
    }

    return next();
  };
}

module.exports = { createRateLimiter };
