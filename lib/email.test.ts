import { describe, expect, it } from "vitest"
import { MAX_ALERT_EMAIL_RECIPIENTS, normalizeEmail, validateNewEmail } from "@/lib/email"

describe("normalizeEmail", () => {
  it("recorta y pasa a minúsculas", () => {
    expect(normalizeEmail("  AuFredes@UADE.edu.ar ")).toBe("aufredes@uade.edu.ar")
  })
  it("rechaza lo que no tiene forma de correo", () => {
    for (const bad of ["", "sin-arroba", "a@b", "a b@c.com", "@uade.edu.ar"]) expect(normalizeEmail(bad)).toBeNull()
  })
})

describe("validateNewEmail", () => {
  it("detecta duplicados sin importar mayúsculas", () => {
    expect(validateNewEmail("A@B.com", ["a@b.com"])).toBe("duplicate")
  })
  it("respeta el máximo", () => {
    const full = Array.from({ length: MAX_ALERT_EMAIL_RECIPIENTS }, (_, i) => `u${i}@x.com`)
    expect(validateNewEmail("otro@x.com", full)).toBe("full")
  })
  it("acepta uno válido", () => {
    expect(validateNewEmail("seguridad@empresa.com", [])).toBeNull()
  })
})
