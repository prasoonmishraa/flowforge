import { SignJWT } from "jose";

export async function createTestAccessToken({
  userId = "1",
  email = "test@example.com",
} = {}) {
  const secret = process.env.JWT_SECRET;

  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("A valid JWT_SECRET is required for integration tests");
  }

  return new SignJWT({ email })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer("flowforge")
    .setAudience("flowforge-api")
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(new TextEncoder().encode(secret));
}
