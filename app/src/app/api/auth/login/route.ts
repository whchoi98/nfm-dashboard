import { NextResponse, type NextRequest } from 'next/server';
import {
  buildAuthUrls,
  clearTransientCookie,
  pkceChallenge,
  randomUrlToken,
  transientCookie,
  NEXT_COOKIE_NAME,
  NONCE_COOKIE_NAME,
  PKCE_COOKIE_NAME,
  STATE_COOKIE_NAME,
} from '@/lib/auth';
import { returnPath } from '@/lib/return-path';

export async function GET(req: NextRequest) {
  // Fresh per-login secrets: PKCE verifier, CSRF state, OIDC replay nonce.
  const verifier = randomUrlToken();
  const state = randomUrlToken();
  const nonce = randomUrlToken();
  const codeChallenge = await pkceChallenge(verifier);

  const { authorize } = buildAuthUrls(undefined, { state, codeChallenge, nonce });
  const res = NextResponse.redirect(authorize, 302);
  // Bound to this browser via HttpOnly transient cookies; checked in the callback.
  res.headers.append('Set-Cookie', transientCookie(PKCE_COOKIE_NAME, verifier));
  res.headers.append('Set-Cookie', transientCookie(STATE_COOKIE_NAME, state));
  res.headers.append('Set-Cookie', transientCookie(NONCE_COOKIE_NAME, nonce));
  // Cognito knows one callback address only, so the browser keeps the target. Without one, that of an
  // earlier login that nobody finished must not be used.
  const next = returnPath(req.nextUrl.searchParams.get('next'));
  res.headers.append('Set-Cookie', next === '/' ? clearTransientCookie(NEXT_COOKIE_NAME) : transientCookie(NEXT_COOKIE_NAME, encodeURIComponent(next)));
  return res;
}
