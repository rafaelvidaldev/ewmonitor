import { createAuthClient } from "@neon/auth";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { neonEnv } from "./env.js";

export const authBaseUrl = neonEnv.auth.baseUrl;
export const authJwksUrl = neonEnv.auth.jwksUrl;
export const authIssuer = new URL(authBaseUrl).origin;

export const authClient = createAuthClient(authBaseUrl);

const jwks = createRemoteJWKSet(new URL(authJwksUrl));

export async function verifyBearerToken(token: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, jwks, {
    issuer: authIssuer,
  });
  return payload;
}
