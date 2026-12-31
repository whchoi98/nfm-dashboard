import { SESSION_COOKIE_NAME, verifyIdToken } from './auth';

/**
 * The name of whoever is logged in: the email before its @. Null without a valid session; `local`
 * when the session gate is off (ADR-005). For routes that write in the name of a person.
 */
export async function sessionName(req: { cookies: { get(name: string): { value: string } | undefined } }): Promise<string | null> {
  if (process.env.AUTH_DISABLED === '1') return 'local';
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const user = token ? await verifyIdToken(token) : null;
  return user?.email.split('@')[0] || null;
}
