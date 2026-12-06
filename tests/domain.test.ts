import { describe, expect, it } from "vitest"
import {
  HEARTBEAT_TIMEOUT_MS,
  ALERT_STATE_LABEL,
  QUARANTINE_MATCH_WINDOW_MS,
  ALERT_THRESHOLD,
  BLOCK_THRESHOLD,
  alertReason,
  criticalThreshold,
  deriveAlertState,
  findActiveQuarantine,
  findCoveringApply,
  findOwnApply,
  hasActiveQuarantine,
  latestSensorActivity,
  parseThreshold,
  reasonLabel,
  sensorStatus,
} from "@/lib/domain"
import type { AdminQuarantineView, AlertView, MitigationEvent } from "@/lib/api/schemas"

const T0 = "2026-10-19T17:10:32.000Z"

const alert = (over: Partial<AlertView> = {}): AlertView => ({
  id: 1,
  site_id: 1,
  sensor_id: 7,
  source_ip: "203.0.113.45",
  destination_ip: "192.168.1.10",
  destination_port: 3389,
  mse_score: 0.0184,
  severity: "critical",
  anomaly: true,
  unrecognized_device: false,
  link_degraded: false,
  informative_only_mode: false,
  mitigation_applied: true,
  occurred_at: T0,
  ...over,
})

const ev = (over: Partial<MitigationEvent>): MitigationEvent => ({
  id: 1,
  site_id: 1,
  sensor_id: 7,
  event_type: "APPLY",
  original_event_id: null,
  source_ip: "203.0.113.45",
  destination_ip: "192.168.1.10",
  destination_port: 3389,
  mse_score: 0.0184,
  reason: null,
  occurred_at: "2026-10-19T17:10:33.000Z",
  ...over,
})

const quarantine = (over: Partial<AdminQuarantineView> = {}): AdminQuarantineView => ({
  site_id: 1,
  source_ip: "203.0.113.45",
  destination_ip: "192.168.1.10",
  destination_port: 3389,
  mse_score: 0.0184,
  quarantined_at: "2026-10-19T17:10:33.000Z",
  expires_at: new Date(Date.now() + 30_000).toISOString(),
  ...over,
})

describe("findActiveQuarantine", () => {
  const T = Date.parse(T0)
  const at = (offsetMs: number) => new Date(T + offsetMs).toISOString()

  it("empareja la alerta con su cuarentena dentro de ±2 s", () => {
    for (const offset of [-QUARANTINE_MATCH_WINDOW_MS, 0, 1_000, QUARANTINE_MATCH_WINDOW_MS]) {
      const q = quarantine({ quarantined_at: at(offset) })
      expect(findActiveQuarantine(alert(), [q])).toBe(q)
    }
  })

  it("fuera de la ventana de 2 s no es la cuarentena de esa alerta", () => {
    for (const offset of [-(QUARANTINE_MATCH_WINDOW_MS + 1), QUARANTINE_MATCH_WINDOW_MS + 1, 10_000, 60_000]) {
      expect(hasActiveQuarantine(alert(), [quarantine({ quarantined_at: at(offset) })])).toBe(false)
    }
  })

  it("una alerta vieja de una IP hoy en cuarentena no tiene cuarentena activa", () => {
    const old = alert({ id: 7, occurred_at: "2026-10-18T09:00:00.000Z" })
    const current = quarantine()
    expect(hasActiveQuarantine(old, [current])).toBe(false)
    expect(deriveAlertState(old, [current], [])).not.toBe("quarantine_active")
    expect(deriveAlertState(alert(), [current], [])).toBe("quarantine_active")
  })

  it("exige mismo sitio e IP de origen", () => {
    expect(hasActiveQuarantine(alert(), [quarantine({ site_id: 2 })])).toBe(false)
    expect(hasActiveQuarantine(alert(), [quarantine({ source_ip: "198.51.100.7" })])).toBe(false)
  })

  it("no cuenta si ya venció", () => {
    const expired = quarantine({ expires_at: new Date(Date.now() - 1).toISOString() })
    expect(findActiveQuarantine(alert(), [expired])).toBeUndefined()
  })

  it("elige la cuarentena correcta entre varias de la misma IP", () => {
    const other = quarantine({ quarantined_at: at(30_000) })
    const mine = quarantine({ quarantined_at: at(500) })
    expect(findActiveQuarantine(alert(), [other, mine])).toBe(mine)
  })
})

describe("deriveAlertState", () => {
  it("cuarentena activa gana sobre todo", () => {
    expect(deriveAlertState(alert(), [quarantine()], [])).toBe("quarantine_active")
  })

  it("ignora cuarentenas vencidas o de otro sitio", () => {
    const old = quarantine({ expires_at: new Date(Date.now() - 1000).toISOString() })
    expect(hasActiveQuarantine(alert(), [old])).toBe(false)
    expect(hasActiveQuarantine(alert(), [quarantine({ site_id: 2 })])).toBe(false)
  })

  it("modo informativo", () => {
    expect(deriveAlertState(alert({ informative_only_mode: true, mitigation_applied: false }), [], [])).toBe("informative")
  })

  it("suspendida por enlace degradado", () => {
    expect(deriveAlertState(alert({ link_degraded: true, mitigation_applied: false }), [], [])).toBe("suspended_link")
  })

  it("revertida por temporizador y manual", () => {
    const apply = ev({ id: 10 })
    const timer = ev({ id: 11, event_type: "REVERSION", original_event_id: 10 })
    const manual = ev({ id: 11, event_type: "MANUAL_REVERSION", original_event_id: 10 })
    expect(deriveAlertState(alert(), [], [apply, timer])).toBe("reverted_timer")
    expect(deriveAlertState(alert(), [], [apply, manual])).toBe("reverted_manual")
  })

  it("detectada sin más", () => {
    expect(deriveAlertState(alert({ mitigation_applied: false }), [], [])).toBe("detected")
  })
})

describe("parseThreshold", () => {
  it("acepta coma o punto, vacío = τ global", () => {
    expect(parseThreshold("0,0004")).toBe(0.0004)
    expect(parseThreshold("0.0004")).toBe(0.0004)
    expect(parseThreshold("  ")).toBeNull()
  })

  it("rechaza cero, negativos y texto", () => {
    for (const bad of ["0", "-1", "abc", "1,2,3", "NaN"]) expect(parseThreshold(bad), bad).toBeUndefined()
  })
})

describe("sensorStatus", () => {
  const NOW = Date.parse("2026-10-23T17:00:00Z")
  const ago = (ms: number) => new Date(NOW - ms).toISOString()
  const sensor = (over: Partial<Parameters<typeof sensorStatus>[0]> = {}) => ({
    is_active: true,
    last_heartbeat_at: null as string | null,
    last_ingest_at: null as string | null,
    last_link_degraded: false,
    ...over,
  })

  it("usa la fecha más reciente entre latido e ingest", () => {
    expect(latestSensorActivity({ last_heartbeat_at: ago(500_000), last_ingest_at: ago(10_000) })).toBe(ago(10_000))
    expect(latestSensorActivity({ last_heartbeat_at: ago(10_000), last_ingest_at: ago(500_000) })).toBe(ago(10_000))
    expect(latestSensorActivity({ last_heartbeat_at: null, last_ingest_at: null })).toBeNull()
  })

  it("ingest reciente con heartbeat viejo → en línea", () => {
    const s = sensor({ last_heartbeat_at: ago(HEARTBEAT_TIMEOUT_MS * 10), last_ingest_at: ago(5_000) })
    expect(sensorStatus(s, NOW)).toBe("online")
  })

  it("heartbeat reciente sin ingest → en línea", () => {
    expect(sensorStatus(sensor({ last_heartbeat_at: ago(5_000) }), NOW)).toBe("online")
  })

  it("solo ingest (sensor Edge, sin heartbeat) → en línea", () => {
    expect(sensorStatus(sensor({ last_ingest_at: ago(5_000) }), NOW)).toBe("online")
  })

  it("sin ninguna fecha → sin conexión", () => {
    expect(sensorStatus(sensor(), NOW)).toBe("offline")
  })

  it("ambas fechas vencidas → sin conexión", () => {
    const s = sensor({ last_heartbeat_at: ago(HEARTBEAT_TIMEOUT_MS + 1), last_ingest_at: ago(HEARTBEAT_TIMEOUT_MS + 5_000) })
    expect(sensorStatus(s, NOW)).toBe("offline")
  })

  it("justo en el límite sigue en línea", () => {
    expect(sensorStatus(sensor({ last_ingest_at: ago(HEARTBEAT_TIMEOUT_MS) }), NOW)).toBe("online")
  })

  it("sensor inactivo → sin conexión aunque tenga actividad reciente", () => {
    expect(sensorStatus(sensor({ is_active: false, last_ingest_at: ago(1_000) }), NOW)).toBe("offline")
  })

  it("enlace degradado prevalece sobre en línea, no sobre sin conexión", () => {
    expect(sensorStatus(sensor({ last_ingest_at: ago(1_000), last_link_degraded: true }), NOW)).toBe("link_degraded")
    expect(sensorStatus(sensor({ last_link_degraded: true }), NOW)).toBe("offline")
  })
})

describe("umbrales por defecto", () => {
  it("τa es el P90 y τb el P99,9 del error benigno, como en el backend (rama 90)", () => {
    expect(ALERT_THRESHOLD).toBe(4.122895188629627e-5)
    expect(BLOCK_THRESHOLD).toBe(0.0014348300639540836)
  })
})

describe("criticalThreshold", () => {
  it("sin umbral propio es τb", () => {
    expect(criticalThreshold(null)).toBe(BLOCK_THRESHOLD)
    expect(criticalThreshold(undefined)).toBe(BLOCK_THRESHOLD)
  })

  it("con umbral propio cuyo triple supera τb, es 3 veces ese umbral", () => {
    expect(criticalThreshold(0.001)).toBeCloseTo(0.003, 12)
  })

  it("con umbral propio cuyo triple no llega a τb, manda τb", () => {
    expect(criticalThreshold(0.0004)).toBe(BLOCK_THRESHOLD)
    expect(criticalThreshold(ALERT_THRESHOLD)).toBe(BLOCK_THRESHOLD)
  })
})

describe("alertReason", () => {
  it("critical y high", () => {
    expect(alertReason(alert({ severity: "critical" }))).toBe("MSE ≥ umbral de bloqueo (τb o 3 × umbral del sitio)")
    expect(alertReason(alert({ severity: "high" }))).toBe("MSE sobre el umbral del sitio")
  })

  it("warning por dispositivo no reconocido", () => {
    const a = alert({ severity: "warning", anomaly: false, unrecognized_device: true, link_degraded: false })
    expect(alertReason(a)).toBe("MSE bajo el umbral; alerta por dispositivo no reconocido")
  })

  it("warning por enlace degradado", () => {
    const a = alert({ severity: "warning", anomaly: false, unrecognized_device: false, link_degraded: true })
    expect(alertReason(a)).toBe("MSE bajo el umbral; alerta por enlace degradado")
  })

  it("warning por ambos flags", () => {
    const a = alert({ severity: "warning", anomaly: false, unrecognized_device: true, link_degraded: true })
    expect(alertReason(a)).toBe("MSE bajo el umbral; alerta por dispositivo no reconocido y enlace degradado")
  })

  it("una warning nunca dice que el MSE superó el umbral", () => {
    const a = alert({ severity: "warning", anomaly: false, unrecognized_device: true })
    expect(alertReason(a)).not.toMatch(/≥|sobre el umbral/)
  })
})

describe("deriveAlertState sin anomalía", () => {
  it("una advertencia por enlace degradado no es 'suspendida'", () => {
    const w = alert({ severity: "warning", anomaly: false, link_degraded: true, mitigation_applied: false })
    expect(deriveAlertState(w, [], [])).toBe("detected")
  })

  it("una advertencia en modo informativo no es 'informativa'", () => {
    const w = alert({ severity: "warning", anomaly: false, unrecognized_device: true, informative_only_mode: true, mitigation_applied: false })
    expect(deriveAlertState(w, [], [])).toBe("detected")
  })

  it("una anomalía sigue siendo informativa / suspendida", () => {
    expect(deriveAlertState(alert({ informative_only_mode: true, mitigation_applied: false }), [], [])).toBe("informative")
    expect(deriveAlertState(alert({ link_degraded: true, mitigation_applied: false }), [], [])).toBe("suspended_link")
  })
})

describe("alerta repetida dentro de una cuarentena previa", () => {
  const apply = ev({ id: 10, occurred_at: "2026-10-19T17:10:33.000Z" })
  const reversionAt = (iso: string, type: MitigationEvent["event_type"] = "REVERSION") =>
    ev({ id: 11, event_type: type, original_event_id: 10, occurred_at: iso })
  const repeated = (iso: string, over: Partial<AlertView> = {}) => alert({ id: 2, occurred_at: iso, ...over })

  it("sin APPLY propio y dentro de la cuarentena → 'Bloqueada (cuarentena previa)'", () => {
    const a = repeated("2026-10-19T17:10:38.000Z")
    expect(deriveAlertState(a, [], [apply])).toBe("blocked_prior_quarantine")
    expect(deriveAlertState(a, [], [apply, reversionAt("2026-10-19T17:11:33.000Z")])).toBe("blocked_prior_quarantine")
  })

  it("una alerta cuyo APPLY es el suyo no se confunde con una repetición", () => {
    const own = alert()
    expect(findOwnApply(own, [apply])?.id).toBe(10)
    expect(deriveAlertState(own, [], [apply, reversionAt("2026-10-19T17:11:33.000Z")])).toBe("reverted_timer")
  })

  it("después de la reversión ya no está bloqueada", () => {
    const a = repeated("2026-10-19T17:11:40.000Z")
    expect(findCoveringApply(a, [apply, reversionAt("2026-10-19T17:11:33.000Z")])).toBeUndefined()
    expect(deriveAlertState(a, [], [apply, reversionAt("2026-10-19T17:11:33.000Z")])).toBe("detected")
  })

  it("una reversión manual también corta la cuarentena previa", () => {
    const a = repeated("2026-10-19T17:10:50.000Z")
    expect(deriveAlertState(a, [], [apply, reversionAt("2026-10-19T17:10:45.000Z", "MANUAL_REVERSION")])).toBe("detected")
    expect(deriveAlertState(a, [], [apply, reversionAt("2026-10-19T17:10:55.000Z", "MANUAL_REVERSION")])).toBe("blocked_prior_quarantine")
  })

  it("sin APPLY previo, o de otra IP, no está bloqueada", () => {
    const a = repeated("2026-10-19T17:10:38.000Z")
    expect(deriveAlertState(a, [], [])).toBe("detected")
    expect(deriveAlertState(a, [], [ev({ id: 10, source_ip: "198.51.100.7", occurred_at: apply.occurred_at })])).toBe("detected")
    expect(deriveAlertState(a, [], [ev({ id: 10, site_id: 2, source_ip: "198.51.100.7", occurred_at: apply.occurred_at })])).toBe("detected")
  })

  it("un APPLY posterior a la alerta no la cubre", () => {
    const a = repeated("2026-10-19T17:09:00.000Z")
    expect(findCoveringApply(a, [apply])).toBeUndefined()
  })

  it("sin mitigation_applied no se considera bloqueada", () => {
    const a = repeated("2026-10-19T17:10:38.000Z", { mitigation_applied: false })
    expect(deriveAlertState(a, [], [apply])).toBe("detected")
  })

  it("no tiene cuarentena activa propia aunque la IP esté en cuarentena (sin botón Revertir)", () => {
    const a = repeated("2026-10-19T17:10:38.000Z")
    const q = quarantine({ quarantined_at: apply.occurred_at })
    expect(hasActiveQuarantine(a, [q])).toBe(false)
    expect(deriveAlertState(a, [q], [apply])).toBe("blocked_prior_quarantine")
  })
})

describe("alerta bloqueada por la cuarentena de otro sitio (la regla de iptables es global)", () => {
  // La alerta es del sitio 1; el APPLY previo de la misma IP es del sitio 2.
  const otherApply = ev({ id: 20, site_id: 2, occurred_at: "2026-10-19T17:10:33.000Z" })
  const otherReversion = (iso: string, type: MitigationEvent["event_type"] = "REVERSION") =>
    ev({ id: 21, site_id: 2, event_type: type, original_event_id: 20, occurred_at: iso })
  const a = alert({ id: 5, site_id: 1, occurred_at: "2026-10-19T17:10:40.000Z" })

  it("sin APPLY del mismo sitio, un APPLY de la misma IP en otro sitio la bloquea", () => {
    expect(findCoveringApply(a, [otherApply])?.id).toBe(20)
    expect(deriveAlertState(a, [], [otherApply])).toBe("blocked_other_site")
    expect(ALERT_STATE_LABEL.blocked_other_site).toBe("Bloqueada (cuarentena de otro sitio)")
  })

  it("misma condición temporal: tiene que ser anterior y sin reversión todavía", () => {
    expect(deriveAlertState(a, [], [otherApply, otherReversion("2026-10-19T17:11:33.000Z")])).toBe("blocked_other_site")
    expect(deriveAlertState(a, [], [otherApply, otherReversion("2026-10-19T17:10:39.000Z")])).toBe("detected")
    expect(deriveAlertState(a, [], [otherApply, otherReversion("2026-10-19T17:10:45.000Z", "MANUAL_REVERSION")])).toBe("blocked_other_site")
    const early = alert({ id: 5, site_id: 1, occurred_at: "2026-10-19T17:09:00.000Z" })
    expect(deriveAlertState(early, [], [otherApply])).toBe("detected")
  })

  it("otra IP en otro sitio no la bloquea", () => {
    const unrelated = ev({ id: 20, site_id: 2, source_ip: "198.51.100.7", occurred_at: otherApply.occurred_at })
    expect(deriveAlertState(a, [], [unrelated])).toBe("detected")
  })

  it("el APPLY del mismo sitio tiene prioridad sobre el de otro sitio", () => {
    const sameSite = ev({ id: 30, site_id: 1, occurred_at: "2026-10-19T17:10:34.000Z" })
    expect(findCoveringApply(a, [otherApply, sameSite])?.id).toBe(30)
    expect(deriveAlertState(a, [], [otherApply, sameSite])).toBe("blocked_prior_quarantine")
  })

  it("si el del mismo sitio ya se revirtió pero el de otro sitio sigue, queda bloqueada por el otro sitio", () => {
    const sameSite = ev({ id: 30, site_id: 1, occurred_at: "2026-10-19T17:10:34.000Z" })
    const sameSiteReversion = ev({ id: 31, site_id: 1, event_type: "REVERSION", original_event_id: 30, occurred_at: "2026-10-19T17:10:36.000Z" })
    expect(deriveAlertState(a, [], [otherApply, sameSite, sameSiteReversion])).toBe("blocked_other_site")
  })

  it("no tiene botón Revertir: la cuarentena es de otro sitio", () => {
    // Aunque el APPLY del otro sitio coincidiera a ±2 s con la alerta, la cuarentena activa es del otro sitio.
    const q = quarantine({ site_id: 2, quarantined_at: "2026-10-19T17:10:40.500Z" })
    expect(hasActiveQuarantine(a, [q])).toBe(false)
    expect(deriveAlertState(a, [q], [otherApply])).toBe("blocked_other_site")
  })

  it("sin mitigation_applied no se considera bloqueada", () => {
    expect(deriveAlertState({ ...a, mitigation_applied: false }, [], [otherApply])).toBe("detected")
  })

  it("una alerta con APPLY propio no se confunde con una de otro sitio", () => {
    const own = ev({ id: 40, site_id: 1, occurred_at: "2026-10-19T17:10:41.000Z" })
    expect(deriveAlertState(a, [], [otherApply, own, ev({ id: 41, site_id: 1, event_type: "REVERSION", original_event_id: 40, occurred_at: "2026-10-19T17:11:41.000Z" })])).toBe("reverted_timer")
  })
})

describe("reasonLabel", () => {
  it("etiqueta los motivos conocidos", () => {
    expect(reasonLabel("quarantine_timer_elapsed")).toBe("vencimiento del plazo")
    expect(reasonLabel("administrator_manual_reversion")).toBe("reversión manual del administrador")
    expect(reasonLabel("legacy_quarantine_import")).toBe("importación de cuarentena previa")
  })

  it("muestra el texto tal cual si no lo conoce", () => {
    expect(reasonLabel("firewall_rule_missing")).toBe("firewall_rule_missing")
    expect(reasonLabel("Reversión por soporte")).toBe("Reversión por soporte")
  })

  it("devuelve — sin motivo", () => {
    expect(reasonLabel(null)).toBe("—")
    expect(reasonLabel(undefined)).toBe("—")
    expect(reasonLabel("")).toBe("—")
  })

  it("no confunde claves del prototipo de Object con motivos", () => {
    expect(reasonLabel("toString")).toBe("toString")
  })
})

describe("eventos con campos nulos", () => {
  const nullish = (over: Partial<MitigationEvent>) =>
    ev({ destination_ip: null, destination_port: null, mse_score: null, sensor_id: null, reason: "legacy_quarantine_import", ...over })

  it("deriveAlertState empareja APPLY y reversión aunque falten destino y MSE", () => {
    const apply = nullish({ id: 10 })
    const reversion = nullish({ id: 11, event_type: "REVERSION", original_event_id: 10, reason: "quarantine_timer_elapsed", occurred_at: "2026-10-19T17:11:33.000Z" })
    expect(deriveAlertState(alert(), [], [apply, reversion])).toBe("reverted_timer")
    expect(deriveAlertState(alert({ occurred_at: "2026-10-19T17:10:40.000Z" }), [], [apply])).toBe("blocked_prior_quarantine")
  })

  it("una reversión con motivo desconocido sigue siendo una reversión por temporizador", () => {
    const apply = nullish({ id: 10 })
    const reversion = nullish({ id: 11, event_type: "REVERSION", original_event_id: 10, reason: "motivo_nuevo", occurred_at: "2026-10-19T17:11:33.000Z" })
    expect(deriveAlertState(alert(), [], [apply, reversion])).toBe("reverted_timer")
  })
})
