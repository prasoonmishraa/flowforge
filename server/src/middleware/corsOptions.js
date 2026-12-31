export function createCorsOptions(env = process.env) {
  const defaultOrigins =
    env.NODE_ENV === "production"
      ? env.RENDER_EXTERNAL_URL || ""
      : "http://localhost:5173";

  const allowedOrigins = new Set(
    (env.CORS_ORIGINS ?? defaultOrigins)
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );

  return {
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }

      return callback(null, false);
    },
  };
}
