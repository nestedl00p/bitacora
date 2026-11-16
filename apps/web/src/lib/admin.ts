/** Whether this email is on the platform team (ADMIN_EMAILS, comma-separated): the only ones who open /admin. */
export const isAdmin = (email: string | null) =>
  !!email &&
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());
