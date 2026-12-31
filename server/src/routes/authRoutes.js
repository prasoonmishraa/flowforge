import { Router } from "express";

import {
  registerUser,
  loginUser,
  createAccessToken,
  AuthServiceError,
} from "../services/authService.js";

import {
  createSession,
  getSessionUser,
  revokeSession,
  SESSION_TTL_SECONDS,
} from "../services/authSessionService.js";

import { createCorsOptions } from "../middleware/corsOptions.js";
import { registerSchema, loginSchema } from "../validators/authValidator.js";

const router = Router();

const secureCookie = process.env.NODE_ENV === "production";

const COOKIE_NAME = secureCookie
  ? "__Host-flowforge_refresh"
  : "flowforge_refresh";

const cookieOptions = {
  httpOnly: true,
  secure: secureCookie,
  sameSite: "strict",
  path: "/",
};

const { origin: validateOrigin } = createCorsOptions();

router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

function handleAuthError(error, next) {
  if (error instanceof AuthServiceError) {
    const httpError = new Error(error.message);
    httpError.statusCode = error.statusCode;
    httpError.code = error.code;

    return next(httpError);
  }

  return next(error);
}

function wantsBrowserSession(req) {
  return req.get("X-FlowForge-Session") === "1";
}

function rejectSessionRequest(res) {
  return res.status(403).json({
    error: {
      code: "INVALID_SESSION_REQUEST",
      message: "Invalid browser session request",
    },
  });
}

function requireSessionRequest(req, res, next) {
  if (!wantsBrowserSession(req)) {
    return rejectSessionRequest(res);
  }

  validateOrigin(req.get("Origin"), (error, allowed) => {
    if (error) {
      return next(error);
    }

    if (!allowed) {
      return rejectSessionRequest(res);
    }

    return next();
  });
}

function validateOptionalSessionRequest(req, res, next) {
  if (!wantsBrowserSession(req)) {
    return next();
  }

  return requireSessionRequest(req, res, next);
}

function getRefreshToken(req) {
  const cookies = (req.headers.cookie ?? "")
    .split(";")
    .map((cookie) => cookie.trim());

  const matchingCookies = cookies.filter((cookie) =>
    cookie.startsWith(`${COOKIE_NAME}=`),
  );

  if (matchingCookies.length !== 1) {
    return null;
  }

  return matchingCookies[0].slice(COOKIE_NAME.length + 1);
}

async function establishSession(req, res, userId) {
  if (!wantsBrowserSession(req)) {
    return;
  }

  const previousToken = getRefreshToken(req);

  if (previousToken) {
    await revokeSession(previousToken);
  }

  const refreshToken = await createSession(userId);

  res.cookie(COOKIE_NAME, refreshToken, {
    ...cookieOptions,
    maxAge: SESSION_TTL_SECONDS * 1000,
  });
}

function validateCredentials(schema, body, res) {
  const validation = schema.safeParse(body);

  if (!validation.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid authentication data",
        details: validation.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
    });

    return null;
  }

  return validation.data;
}

router.post(
  "/register",
  validateOptionalSessionRequest,
  async (req, res, next) => {
    try {
      const credentials = validateCredentials(registerSchema, req.body, res);

      if (!credentials) {
        return;
      }

      const result = await registerUser(credentials);

      await establishSession(req, res, result.user.id);

      return res.status(201).json(result);
    } catch (error) {
      return handleAuthError(error, next);
    }
  },
);

router.post(
  "/login",
  validateOptionalSessionRequest,
  async (req, res, next) => {
    try {
      const credentials = validateCredentials(loginSchema, req.body, res);

      if (!credentials) {
        return;
      }

      const result = await loginUser(credentials);

      await establishSession(req, res, result.user.id);

      return res.status(200).json(result);
    } catch (error) {
      return handleAuthError(error, next);
    }
  },
);

router.post("/refresh", requireSessionRequest, async (req, res, next) => {
  try {
    const refreshToken = getRefreshToken(req);
    const user = await getSessionUser(refreshToken);

    if (!user) {
      res.clearCookie(COOKIE_NAME, cookieOptions);

      return res.status(401).json({
        error: {
          code: "SESSION_EXPIRED",
          message: "Your session has expired. Please sign in again.",
        },
      });
    }

    const accessToken = await createAccessToken(user);

    return res.status(200).json({
      user,
      accessToken,
    });
  } catch (error) {
    return handleAuthError(error, next);
  }
});

router.post("/logout", requireSessionRequest, async (req, res, next) => {
  try {
    const refreshToken = getRefreshToken(req);

    await revokeSession(refreshToken);

    res.clearCookie(COOKIE_NAME, cookieOptions);

    return res.status(204).end();
  } catch (error) {
    return handleAuthError(error, next);
  }
});

export default router;
