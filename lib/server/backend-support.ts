import "server-only"
import { getEnv } from "@/lib/server/env"

/**
 * Qué endpoints existen hoy en el backend (rama 100). Los que están en `false` usan
 * mock siempre, aunque SENTINEL_USE_MOCKS=false, hasta que se implementen
 * (ver docs/backend-pendiente.md).
 */
export const BACKEND_SUPPORT = {
  health: true,
  alerts: true,
  alertDetail: true,
  siteConfig: true,
  telemetry: true,
  revert: true,
  sites: true,
  siteSensors: true,
  mitigationEvents: true,
  quarantines: true,
  flows: true,
} as const

export type Endpoint = keyof typeof BACKEND_SUPPORT

export function shouldMock(endpoint: Endpoint): boolean {
  return getEnv().useMocks || !BACKEND_SUPPORT[endpoint]
}

/**
 * ¿La muestra de flujos (RF-06) es de ejemplo aunque el resto del panel use el
 * backend real? Pasaría con los mocks apagados y un backend sin
 * /sensors/{id}/recent-flows; desde la rama 100 el backend lo expone.
 */
export function flowsPending(useMocks: boolean, support: { flows: boolean } = BACKEND_SUPPORT): boolean {
  return !useMocks && !support.flows
}
