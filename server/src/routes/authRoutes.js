import { Router } from "express";

import {
  registerUser,
  loginUser,
  AuthServiceError,
} from "../services/authService.js";

const router = Router();

function handleAuthError(error, next) {
  if (error instanceof AuthServiceError) {
    const httpError = new Error(error.message);
    httpError.statusCode = error.statusCode;
    httpError.code = error.code;
    return next(httpError);
  }

  return next(error);
}

router.post("/register", async (req, res, next) => {
  try {
    const result = await registerUser(req.body);

    return res.status(201).json(result);
  } catch (error) {
    return handleAuthError(error, next);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const result = await loginUser(req.body);

    return res.status(200).json(result);
  } catch (error) {
    return handleAuthError(error, next);
  }
});

export default router;
