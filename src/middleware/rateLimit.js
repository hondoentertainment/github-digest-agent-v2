const CLEANUP_INTERVAL = 5 * 60 * 1000;

/** Each limiter counts on its own, so ordinary use never eats into the login allowance. */
export function rateLimit({ windowMs = 15 * 60 * 1000, max = 10 } = {}) {
  const attempts = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, record] of attempts) {
      if (now > record.resetAt) attempts.delete(key);
    }
  }, CLEANUP_INTERVAL).unref();

  return (req, res, next) => {
    const key = req.ip || req.connection?.remoteAddress || "unknown";
    const now = Date.now();
    let record = attempts.get(key);

    if (!record || now > record.resetAt) {
      record = { count: 0, resetAt: now + windowMs };
    }

    record.count++;
    attempts.set(key, record);

    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - record.count)));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(record.resetAt / 1000)));

    if (record.count > max) {
      const retryAfter = Math.ceil((record.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        status: "error",
        message: `Too many attempts. Try again in ${retryAfter} seconds.`,
      });
    }

    next();
  };
}
