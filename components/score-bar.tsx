import { cn } from "@/lib/utils"
import { ALERT_THRESHOLD, criticalThreshold } from "@/lib/domain"
import { formatMse, formatThreshold } from "@/lib/format"

/** La escala va de 1/5 del umbral de alerta a 3 veces el de bloqueo. */
const LOW_FACTOR = 5
const HIGH_FACTOR = 3

/**
 * Barra fina con el MSE de un flujo frente a los umbrales del sitio, en escala
 * logarítmica: el umbral de bloqueo (τb, P99,9) es unas 35 veces el de alerta
 * (τa, P90), y en escala lineal la marca de alerta quedaría pegada al borde.
 * Satura en los extremos. Van marcados el umbral de alerta y el de bloqueo
 * (max(τb, 3·umbral del sitio), desde donde una alerta es critical).
 */
export function ScoreBar({
  score,
  threshold = ALERT_THRESHOLD,
  className,
}: {
  score: number
  threshold?: number
  className?: string
}) {
  const critical = criticalThreshold(threshold)
  const min = threshold / LOW_FACTOR
  const max = critical * HIGH_FACTOR
  const position = (v: number) => {
    const p = (Math.log(v / min) / Math.log(max / min)) * 100
    return Math.min(Math.max(p, 0), 100)
  }
  const pct = score > 0 ? position(score) : 0
  const thresholdPct = position(threshold)
  const criticalPct = position(critical)
  const above = score > threshold

  return (
    <div
      className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
      role="img"
      aria-label={`MSE ${formatMse(score)}, umbral de alerta ${formatThreshold(threshold)}, umbral de bloqueo ${formatThreshold(critical)}, ${
        score >= critical ? "sobre el umbral de bloqueo" : above ? "sobre el umbral de alerta" : "por debajo del umbral de alerta"
      }`}
    >
      <div
        className={cn("h-full rounded-full", score >= critical ? "bg-critical" : above ? "bg-high" : "bg-low")}
        style={{ width: `${pct}%` }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-y-0 w-px bg-foreground/55"
        style={{ left: `${thresholdPct}%` }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-y-0 w-px bg-foreground/55"
        style={{ left: `${criticalPct}%` }}
      />
    </div>
  )
}
