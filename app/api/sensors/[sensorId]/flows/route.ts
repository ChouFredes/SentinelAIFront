import type { NextRequest } from "next/server"
import { mockFlows } from "@/lib/api/mocks/store"
import { recentFlowsViewSchema, type FlowSample, type RecentFlowsView } from "@/lib/api/schemas"
import { shouldMock } from "@/lib/server/backend-support"
import { BackendError, handle } from "@/lib/server/errors"
import { intParam, pathInt } from "@/lib/server/params"
import { sentinelFetch } from "@/lib/server/sentinel"

export const dynamic = "force-dynamic"

/** Del formato del backend al del panel: solo las características numéricas, sin nada más. */
export function toFlowSamples(view: RecentFlowsView): FlowSample[] {
  return view.flows.map((f) => ({
    timestamp: f.timestamp ?? null,
    source_ip: f.source_ip ?? null,
    destination_ip: f.destination_ip ?? null,
    destination_port: f.destination_port ?? null,
    mse_score: f.mse_score ?? null,
    severity: f.severity ?? null,
    features: Object.fromEntries(
      Object.entries(f.features).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])),
    ),
  }))
}

// RF-06: últimos flujos del sensor, desde el log de tráfico del backend (GET /sensors/{id}/recent-flows).
export function GET(req: NextRequest, ctx: RouteContext<"/api/sensors/[sensorId]/flows">) {
  return handle(async () => {
    const id = pathInt((await ctx.params).sensorId, "sensorId")
    const limit = intParam(req.nextUrl.searchParams, "limit") ?? 20
    if (limit < 1 || limit > 100) throw new BackendError(422, "limit debe estar entre 1 y 100")
    if (shouldMock("flows")) return mockFlows(id, limit)
    return toFlowSamples(await sentinelFetch(`/sensors/${id}/recent-flows`, recentFlowsViewSchema, { query: { limit } }))
  })
}
