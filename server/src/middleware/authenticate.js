import { jwtVerify } from "jose";

const JWT_ISSUER = "flowforge";
const JWT_AUDIENCE = "flowforge-api";

function createAuthError() {
  const error = new Error("Authentication required");
  error.statusCode = 401;
  error.code = "UNAUTHORIZED";
  return error;
}

export async function authenticate(req, res, next) {
  const authorization = req.headers.authorization;

  if (!authorization || !authorization.startsWith("Bearer ")) {
    return next(createAuthError());
  }

  const token = authorization.slice(7).trim();

  if (!token) {
    return next(createAuthError());
  }

  const secret = process.env.JWT_SECRET;

  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    return next(new Error("JWT_SECRET must contain at least 32 bytes"));
  }

  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(secret),
      {
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        algorithms: ["HS256"],
      },
    );

    if (
      typeof payload.sub !== "string" ||
      !/^[1-9]\d*$/.test(payload.sub) ||
      typeof payload.email !== "string"
    ) {
      return next(createAuthError());
    }

    req.user = {
      id: payload.sub,
      email: payload.email,
    };

    return next();
  } catch {
    return next(createAuthError());
  }
}
