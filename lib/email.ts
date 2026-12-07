import { MAX_ALERT_EMAIL_RECIPIENTS } from "@/lib/api/schemas";

export { MAX_ALERT_EMAIL_RECIPIENTS };

// Validación de forma, no de entrega: una parte local, una @ y un dominio con punto.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(input: string): string | null {
  const s = input.trim().toLowerCase();
  return s.length <= 254 && EMAIL_RE.test(s) ? s : null;
}

export type EmailError = "invalid" | "duplicate" | "full";

export const EMAIL_ERROR_MESSAGE: Record<EmailError, string> = {
  invalid: "No es una dirección de correo válida.",
  duplicate: "Ese correo ya está en la lista.",
  full: `La lista admite hasta ${MAX_ALERT_EMAIL_RECIPIENTS} destinatarios.`,
};

export function validateNewEmail(
  input: string,
  current: string[],
): EmailError | null {
  const email = normalizeEmail(input);
  if (!email) return "invalid";
  if (current.includes(email)) return "duplicate";
  if (current.length >= MAX_ALERT_EMAIL_RECIPIENTS) return "full";
  return null;
}
