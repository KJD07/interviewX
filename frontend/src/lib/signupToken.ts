/**
 * The sign-up token the backend returns with a verification code (from
 * register, or from signing in to an unverified account). A code works only
 * together with this token, so it is kept in this browser, per address,
 * until the email is verified.
 */
const key = (email: string) => `ix_signup:${email.trim().toLowerCase()}`;

export const signupToken = {
  get(email: string): string {
    if (typeof window === "undefined" || !email.trim()) return "";
    try {
      return localStorage.getItem(key(email)) || "";
    } catch {
      return "";
    }
  },
  set(email: string, token: string | undefined) {
    if (typeof window === "undefined" || !token) return;
    try {
      localStorage.setItem(key(email), token);
    } catch {
      // Private mode etc.: the verify page then asks to sign in again.
    }
  },
  clear(email: string) {
    if (typeof window === "undefined") return;
    try {
      localStorage.removeItem(key(email));
    } catch {
      /* ignore */
    }
  },
};
