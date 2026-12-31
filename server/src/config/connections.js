export function createPostgresOptions(env = process.env) {
  const options = {
    host: env.DB_HOST,
    port: Number(env.DB_PORT || 5432),
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    max: Number(env.DB_POOL_MAX || 10),
  };

  if (env.DB_SSL === "true") {
    if (!env.DB_SSL_CA_BASE64) {
      throw new Error("DB_SSL_CA_BASE64 is required when DB_SSL is enabled");
    }

    options.ssl = {
      rejectUnauthorized: true,
      ca: Buffer.from(env.DB_SSL_CA_BASE64, "base64").toString("utf8"),
    };
  }

  return options;
}

export function createRedisOptions(env = process.env) {
  const options = {
    host: env.REDIS_HOST,
    port: Number(env.REDIS_PORT || 6379),
  };

  if (env.REDIS_USERNAME) {
    options.username = env.REDIS_USERNAME;
  }

  if (env.REDIS_PASSWORD) {
    options.password = env.REDIS_PASSWORD;
  }

  if (env.REDIS_TLS === "true") {
    options.tls = {
      servername: env.REDIS_HOST,
      rejectUnauthorized: true,
    };

    if (env.REDIS_CA_BASE64) {
      options.tls.ca = Buffer.from(env.REDIS_CA_BASE64, "base64").toString(
        "utf8",
      );
    }
  }

  return options;
}
