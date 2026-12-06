import type {
  AdminQuarantineView,
  AlertView,
  MitigationEvent,
  Severity,
} from "@/lib/api/schemas"
import { parseIso } from "@/lib/format"

/**
 * τa: umbral de alerta global, P90 del error benigno de calibración (lunes de
 * CIC-IDS2017). Una alerta es anomalía cuando MSE > umbral del sitio (o τa).
 */
export const ALERT_THRESHOLD = 4.122895188629627e-5
/**
 * τb: umbral de bloqueo global, P99,9 del error benigno. Desde acá la alerta es
 * critical y, si el sitio tiene respuesta activa, dispara la cuarentena.
 */
export const BLOCK_THRESHOLD = 0.0014348300639540836
/** Duración de la cuarentena por defecto, en segundos (solo lectura en la UI). */
export const QUARANTINE_SECONDS = 60
/** Con umbral propio del sitio, el corte crítico nunca queda a menos de 3 veces ese umbral. */
export const CRITICAL_FACTOR = 3
/**
 * Una alerta y la cuarentena (o el APPLY) que disparó se registran casi en el
 * mismo instante; fuera de esta ventana son hechos distintos de la misma IP.
 */
export const QUARANTINE_MATCH_WINDOW_MS = 2_000

export function effectiveThreshold(customMseThreshold: number | null | undefined): number {
  return customMseThreshold ?? ALERT_THRESHOLD
}

/**
 * Umbral desde el que una alerta es critical (y se bloquea), como en el backend:
 * max(τb, 3 · umbral del sitio). Con el umbral por defecto manda τb.
 */
export function criticalThreshold(customMseThreshold: number | null | undefined): number {
  return Math.max(BLOCK_THRESHOLD, CRITICAL_FACTOR * effectiveThreshold(customMseThreshold))
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  warning: "Advertencia",
  high: "Alta",
  critical: "Crítica",
}

export const SEVERITY_ORDER: Severity[] = ["critical", "high", "warning"]

export function severityRank(s: Severity): number {
  return SEVERITY_ORDER.length - SEVERITY_ORDER.indexOf(s)
}

export type AlertState =
  | "quarantine_active"
  | "reverted_manual"
  | "reverted_timer"
  | "blocked_prior_quarantine"
  | "blocked_other_site"
  | "suspended_link"
  | "informative"
  | "detected"

export const ALERT_STATE_LABEL: Record<AlertState, string> = {
  quarantine_active: "Cuarentena activa",
  reverted_manual: "Revertida (manual)",
  reverted_timer: "Revertida (vencimiento)",
  blocked_prior_quarantine: "Bloqueada (cuarentena previa)",
  blocked_other_site: "Bloqueada (cuarentena de otro sitio)",
  suspended_link: "Suspendida: enlace degradado",
  informative: "Informativa",
  detected: "Detectada",
}

/**
 * Estado que muestra la tabla de alertas (wf1). Se deriva de los flags de la
 * alerta, las cuarentenas activas y el historial de mitigación; el backend no
 * expone un campo "estado".
 */
export function deriveAlertState(
  alert: AlertView,
  activeQuarantines: AdminQuarantineView[],
  events: MitigationEvent[],
): AlertState {
  if (hasActiveQuarantine(alert, activeQuarantines)) return "quarantine_active"
  // Informativo / suspendida solo tienen sentido para una anomalía: una advertencia
  // (sin anomalía) no tenía ninguna respuesta que bloquear ni suspender.
  if (alert.anomaly && alert.informative_only_mode) return "informative"
  // Solo una crítica se habría bloqueado: una alta con enlace degradado no tenía nada que suspender.
  if (alert.severity === "critical" && alert.link_degraded && !alert.mitigation_applied) return "suspended_link"
  if (alert.mitigation_applied) {
    const own = findOwnApply(alert, events)
    if (own) {
      const reversion = events.find((e) => e.original_event_id === own.id)
      if (reversion?.event_type === "MANUAL_REVERSION") return "reverted_manual"
      if (reversion) return "reverted_timer"
    } else {
      // El backend deja mitigation_applied=true sin APPLY nuevo cuando la regla ya existía.
      const covering = findCoveringApply(alert, events)
      if (covering) {
        return covering.site_id === alert.site_id ? "blocked_prior_quarantine" : "blocked_other_site"
      }
    }
  }
  return "detected"
}

type AlertKey = Pick<AlertView, "site_id" | "source_ip" | "occurred_at">

/** El APPLY que disparó esta alerta: mismo sitio e IP, registrado dentro de la ventana de ±2 s. */
export function findOwnApply(alert: AlertKey, events: MitigationEvent[]): MitigationEvent | undefined {
  const t = parseIso(alert.occurred_at).getTime()
  return events.find(
    (e) =>
      e.event_type === "APPLY" &&
      e.site_id === alert.site_id &&
      e.source_ip === alert.source_ip &&
      Math.abs(parseIso(e.occurred_at).getTime() - t) <= QUARANTINE_MATCH_WINDOW_MS,
  )
}

/**
 * Un APPLY anterior de esta IP cuya cuarentena seguía en pie cuando ocurrió la
 * alerta: aplicado antes (o a la vez) y sin reversión todavía. La regla de
 * iptables es global (por IP, no por sitio), así que si no hay uno del mismo
 * sitio se busca en cualquier otro; el del mismo sitio tiene prioridad. El
 * llamador distingue los casos con `apply.site_id !== alert.site_id`.
 */
export function findCoveringApply(alert: AlertKey, events: MitigationEvent[]): MitigationEvent | undefined {
  const t = parseIso(alert.occurred_at).getTime()
  const covers = (apply: MitigationEvent) => {
    if (apply.event_type !== "APPLY" || apply.source_ip !== alert.source_ip) return false
    if (parseIso(apply.occurred_at).getTime() > t) return false
    const reversion = events.find((e) => e.original_event_id === apply.id)
    return !reversion || t < parseIso(reversion.occurred_at).getTime()
  }
  return (
    events.find((e) => e.site_id === alert.site_id && covers(e)) ?? events.find((e) => e.site_id !== alert.site_id && covers(e))
  )
}

/**
 * La cuarentena vigente que originó esta alerta: mismo sitio e IP de origen,
 * registrada dentro de la ventana de la alerta y todavía sin vencer. Una alerta
 * anterior de una IP que hoy está en cuarentena no cuenta.
 */
export function findActiveQuarantine(
  alert: Pick<AlertView, "site_id" | "source_ip" | "occurred_at">,
  activeQuarantines: AdminQuarantineView[],
  now = Date.now(),
): AdminQuarantineView | undefined {
  const t = parseIso(alert.occurred_at).getTime()
  return activeQuarantines.find(
    (q) =>
      q.site_id === alert.site_id &&
      q.source_ip === alert.source_ip &&
      Math.abs(parseIso(q.quarantined_at).getTime() - t) <= QUARANTINE_MATCH_WINDOW_MS &&
      parseIso(q.expires_at).getTime() > now,
  )
}

export function hasActiveQuarantine(
  alert: Pick<AlertView, "site_id" | "source_ip" | "occurred_at">,
  activeQuarantines: AdminQuarantineView[],
  now = Date.now(),
): boolean {
  return findActiveQuarantine(alert, activeQuarantines, now) !== undefined
}

/**
 * Por qué existe la alerta, según /ingest: critical (mse ≥ umbral de bloqueo), high
 * (anomalía: mse > umbral del sitio) o warning (sin anomalía, la alerta existe
 * solo por dispositivo no reconocido y/o enlace degradado).
 */
export function alertReason(
  alert: Pick<AlertView, "severity" | "unrecognized_device" | "link_degraded">,
): string {
  if (alert.severity === "critical") return "MSE ≥ umbral de bloqueo (τb o 3 × umbral del sitio)"
  if (alert.severity === "high") return "MSE sobre el umbral del sitio"
  const causes = [
    alert.unrecognized_device && "dispositivo no reconocido",
    alert.link_degraded && "enlace degradado",
  ].filter((c): c is string => typeof c === "string")
  return `MSE bajo el umbral; alerta por ${causes.length ? causes.join(" y ") : "dispositivo no reconocido / enlace degradado"}`
}

export type MitigationActor = "Motor" | "Temporizador" | "Administrador"

export function mitigationActor(e: MitigationEvent): MitigationActor {
  if (e.event_type === "APPLY") return "Motor"
  if (e.event_type === "MANUAL_REVERSION") return "Administrador"
  return "Temporizador"
}

export const MITIGATION_REASON_LABEL: Record<string, string> = {
  quarantine_timer_elapsed: "vencimiento del plazo",
  administrator_manual_reversion: "reversión manual del administrador",
  legacy_quarantine_import: "importación de cuarentena previa",
}

/** Etiqueta de un motivo: la conocida, el texto tal cual si no lo es, o "—" si no hay. */
export function reasonLabel(reason: string | null | undefined): string {
  if (!reason) return "—"
  return Object.hasOwn(MITIGATION_REASON_LABEL, reason) ? MITIGATION_REASON_LABEL[reason] : reason
}

export const MITIGATION_EVENT_LABEL: Record<MitigationEvent["event_type"], string> = {
  APPLY: "APPLY: regla aplicada",
  REVERSION: "REVERSION (referencia al APPLY)",
  MANUAL_REVERSION: "MANUAL_REVERSION (referencia al APPLY)",
}

/** RF-06: qué viaja del sensor al motor. */
export const TRANSMITTED_FIELDS: { label: string; sent: boolean }[] = [
  { label: "Direcciones IP origen y destino", sent: true },
  { label: "Puertos y protocolo", sent: true },
  { label: "Duración del flujo", sent: true },
  { label: "Cantidad de paquetes y bytes", sent: true },
  { label: "Tiempos entre arribos (media, desvío)", sent: true },
  { label: "Banderas TCP (conteos)", sent: true },
  { label: "Contenido de los paquetes (carga útil)", sent: false },
  { label: "URLs, credenciales, archivos", sent: false },
]

export type SensorStatus = "online" | "link_degraded" | "offline"

export const SENSOR_STATUS_LABEL: Record<SensorStatus, string> = {
  online: "En línea",
  link_degraded: "Enlace degradado",
  offline: "Sin conexión",
}

/** Sin actividad (latido o envío de flujos) en 2 minutos = sin conexión. */
export const HEARTBEAT_TIMEOUT_MS = 120_000

/**
 * Última vez que el sensor dio señales de vida: la fecha más reciente entre el
 * latido y el último envío de flujos. El sensor Edge no llama a /heartbeat,
 * así que mirar solo el latido lo daría por caído.
 */
export function latestSensorActivity(s: {
  last_heartbeat_at: string | null
  last_ingest_at: string | null
}): string | null {
  const dates = [s.last_heartbeat_at, s.last_ingest_at].filter((d): d is string => d !== null)
  if (dates.length === 0) return null
  return dates.reduce((a, b) => (parseIso(b).getTime() > parseIso(a).getTime() ? b : a))
}

export function sensorStatus(
  s: {
    is_active: boolean
    last_heartbeat_at: string | null
    last_ingest_at: string | null
    last_link_degraded: boolean
  },
  now = Date.now(),
): SensorStatus {
  const last = latestSensorActivity(s)
  if (!s.is_active || last === null) return "offline"
  if (now - parseIso(last).getTime() > HEARTBEAT_TIMEOUT_MS) return "offline"
  return s.last_link_degraded ? "link_degraded" : "online"
}

/** "0,0004" o "0.0004" → número; "" → null (usa τa global); inválido o ≤ 0 → undefined. */
export function parseThreshold(raw: string): number | null | undefined {
  const t = raw.trim().replace(",", ".")
  if (t === "") return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? n : undefined
}
