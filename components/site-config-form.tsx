"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QueryState } from "@/components/query-state";
import { ApiError } from "@/lib/api/client";
import { useSiteConfig, useUpdateSiteConfig } from "@/lib/api/queries";
import type { SiteConfigUpdate, SiteConfigView } from "@/lib/api/schemas";
import {
  CIDR_ERROR_MESSAGE,
  MAX_KNOWN_DEVICES,
  normalizeCidr,
  validateNewCidr,
} from "@/lib/cidr";
import {
  EMAIL_ERROR_MESSAGE,
  MAX_ALERT_EMAIL_RECIPIENTS,
  normalizeEmail,
  validateNewEmail,
} from "@/lib/email";
import {
  ALERT_THRESHOLD,
  BLOCK_THRESHOLD,
  QUARANTINE_SECONDS,
  parseThreshold,
} from "@/lib/domain";
import { formatThreshold } from "@/lib/format";
import { cn } from "@/lib/utils";

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  description,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  description?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium" id={`seg-${label}`}>
        {label}
      </span>
      <div role="group" aria-labelledby={`seg-${label}`} className="flex gap-2">
        {options.map((o) => (
          <Button
            key={o.value}
            type="button"
            size="sm"
            variant={o.value === value ? "default" : "outline"}
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </Button>
        ))}
      </div>
      {description && (
        <p className="text-xs text-muted-foreground">{description}</p>
      )}
    </div>
  );
}

function thresholdToText(v: number | null): string {
  return v === null ? "" : String(v).replace(".", ",");
}

function ConfigFields({
  config,
  siteId,
}: {
  config: SiteConfigView;
  siteId: number;
}) {
  const update = useUpdateSiteConfig(siteId);
  const [informative, setInformative] = React.useState(
    config.informative_only_mode,
  );
  const [active, setActive] = React.useState(config.active_response_enabled);
  const [thresholdText, setThresholdText] = React.useState(
    thresholdToText(config.custom_mse_threshold),
  );
  const [devices, setDevices] = React.useState(config.known_devices);
  const [newCidr, setNewCidr] = React.useState("");
  const [cidrError, setCidrError] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  // Avisos por correo: solo si el backend expone los campos (rama 100-email).
  const emailSupported =
    config.alert_email_recipients !== undefined &&
    config.email_alerts_enabled !== undefined;
  const [emailEnabled, setEmailEnabled] = React.useState(
    config.email_alerts_enabled ?? true,
  );
  const [recipients, setRecipients] = React.useState(
    config.alert_email_recipients ?? [],
  );
  const [newEmail, setNewEmail] = React.useState("");
  const [emailError, setEmailError] = React.useState<string | null>(null);

  const threshold = parseThreshold(thresholdText);
  const thresholdInvalid = threshold === undefined;

  const diff: SiteConfigUpdate = {};
  if (informative !== config.informative_only_mode)
    diff.informative_only_mode = informative;
  if (active !== config.active_response_enabled)
    diff.active_response_enabled = active;
  if (threshold !== undefined && threshold !== config.custom_mse_threshold)
    diff.custom_mse_threshold = threshold;
  if (devices.join("\n") !== config.known_devices.join("\n"))
    diff.known_devices = devices;
  if (emailSupported) {
    if (emailEnabled !== config.email_alerts_enabled)
      diff.email_alerts_enabled = emailEnabled;
    if (
      recipients.join("\n") !== (config.alert_email_recipients ?? []).join("\n")
    )
      diff.alert_email_recipients = recipients;
  }
  const dirty = Object.keys(diff).length > 0;

  function addCidr() {
    const err = validateNewCidr(newCidr, devices);
    if (err) return setCidrError(CIDR_ERROR_MESSAGE[err]);
    setDevices([...devices, normalizeCidr(newCidr)!]);
    setNewCidr("");
    setCidrError(null);
  }

  function addEmail() {
    const err = validateNewEmail(newEmail, recipients);
    if (err) return setEmailError(EMAIL_ERROR_MESSAGE[err]);
    setRecipients([...recipients, normalizeEmail(newEmail)!]);
    setNewEmail("");
    setEmailError(null);
  }

  function reset() {
    setInformative(config.informative_only_mode);
    setActive(config.active_response_enabled);
    setThresholdText(thresholdToText(config.custom_mse_threshold));
    setDevices(config.known_devices);
    setNewCidr("");
    setCidrError(null);
    setEmailEnabled(config.email_alerts_enabled ?? true);
    setRecipients(config.alert_email_recipients ?? []);
    setNewEmail("");
    setEmailError(null);
    setSaveError(null);
  }

  function save() {
    setSaveError(null);
    update.mutate(diff, {
      onSuccess: () => toast.success("Configuración guardada."),
      onError: (e) => {
        const msg =
          e instanceof ApiError
            ? e.detail
            : "No se pudo guardar la configuración.";
        setSaveError(msg);
      },
    });
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Operación</CardTitle>
            <CardDescription>
              Cómo reacciona el motor ante una anomalía en este sitio
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <Segmented
              label="Modo de operación"
              value={informative ? "informative" : "active"}
              onChange={(v) => setInformative(v === "informative")}
              options={[
                { value: "informative", label: "Informativo" },
                { value: "active", label: "Activo" },
              ]}
              description="En modo informativo el motor detecta y registra, pero no bloquea nada."
            />
            <Segmented
              label="Respuesta activa"
              value={active ? "on" : "off"}
              onChange={(v) => setActive(v === "on")}
              options={[
                { value: "on", label: "Habilitada" },
                { value: "off", label: "Deshabilitada" },
              ]}
              description={
                active && informative
                  ? "Habilitada, pero el modo informativo impide bloquear: pasá a modo Activo para aplicar cuarentenas."
                  : "Cuando está habilitada y el modo es Activo, las alertas críticas (MSE desde el umbral de bloqueo) disparan una cuarentena de 60 s con iptables."
              }
            />

            <div className="flex flex-col gap-2">
              <Label htmlFor="threshold">Umbral de alerta (MSE)</Label>
              <Input
                id="threshold"
                inputMode="decimal"
                value={thresholdText}
                onChange={(e) => setThresholdText(e.target.value)}
                placeholder={`${formatThreshold(ALERT_THRESHOLD)} (τa global)`}
                aria-invalid={thresholdInvalid || undefined}
                aria-describedby="threshold-help"
                className="max-w-xs font-mono"
              />
              <p
                id="threshold-help"
                className={cn(
                  "text-xs",
                  thresholdInvalid
                    ? "text-critical-foreground"
                    : "text-muted-foreground",
                )}
              >
                {thresholdInvalid
                  ? "Tiene que ser un número mayor que 0."
                  : `Vacío usa τa global (P90 del error benigno). Un valor más alto alerta menos; uno más bajo, más. El bloqueo arranca en τb = ${formatThreshold(BLOCK_THRESHOLD)} (P99,9) o en 3 veces este umbral, si es mayor.`}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="quarantine">Duración de la cuarentena</Label>
              <Input
                id="quarantine"
                value={`${QUARANTINE_SECONDS} s`}
                readOnly
                disabled
                className="max-w-24 font-mono"
              />
              <p className="text-xs text-muted-foreground">
                Fija en el backend; solo lectura.
              </p>
            </div>

            <div className="flex flex-col gap-1">
              <Label>Enlace degradado</Label>
              <p className="text-xs text-muted-foreground">
                Si el sensor informa el enlace degradado, el bloqueo se suspende
                y la detección sigue: se evita cortar tráfico legítimo por un
                problema de conectividad.
              </p>
            </div>
          </CardContent>
        </Card>

        {emailSupported && (
          <Card>
            <CardHeader>
              <CardTitle>Avisos por correo</CardTitle>
              <CardDescription>
                Correos que reciben los avisos de este sitio: cuarentenas
                aplicadas y liberadas. La cuenta emisora se configura en el
                backend.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Segmented
                label="Envío por correo"
                value={emailEnabled ? "on" : "off"}
                onChange={(v) => setEmailEnabled(v === "on")}
                options={[
                  { value: "on", label: "Habilitado" },
                  { value: "off", label: "Deshabilitado" },
                ]}
              />
              <form
                className="flex items-start gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  addEmail();
                }}
              >
                <div className="flex flex-1 flex-col gap-1">
                  <Input
                    type="text"
                  inputMode="email"
                  autoComplete="off"
                    value={newEmail}
                    onChange={(e) => {
                      setNewEmail(e.target.value);
                      setEmailError(null);
                    }}
                    placeholder="seguridad@empresa.com"
                    aria-label="Nuevo destinatario"
                    aria-invalid={emailError ? true : undefined}
                    className="font-mono"
                  />
                  {emailError && (
                    <p
                      role="alert"
                      className="text-xs text-critical-foreground"
                    >
                      {emailError}
                    </p>
                  )}
                </div>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={newEmail.trim() === ""}
                >
                  <Plus data-icon="inline-start" />
                  Agregar
                </Button>
              </form>
              {recipients.length === 0 ? (
                <p className="rounded-md border border-dashed border-border py-6 text-center text-sm text-muted-foreground">
                  {emailEnabled
                    ? "No hay destinatarios: no se envía ningún correo."
                    : "No hay destinatarios cargados."}
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                  {recipients.map((email) => (
                    <li
                      key={email}
                      className="flex items-center justify-between gap-2 px-3 py-1.5"
                    >
                      <span
                        className={cn(
                          "font-mono text-sm",
                          !emailEnabled && "text-muted-foreground",
                        )}
                      >
                        {email}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Quitar ${email}`}
                        onClick={() =>
                          setRecipients(recipients.filter((r) => r !== email))
                        }
                      >
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">
                {recipients.length} de {MAX_ALERT_EMAIL_RECIPIENTS}{" "}
                destinatarios
                {!emailEnabled && recipients.length > 0
                  ? " · envío deshabilitado"
                  : ""}
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Inventario de dispositivos</CardTitle>
            <CardDescription>
              Direcciones y subredes conocidas (CIDR). Un origen privado fuera
              de estos rangos genera una alerta de dispositivo no reconocido.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <form
              className="flex items-start gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                addCidr();
              }}
            >
              <div className="flex flex-1 flex-col gap-1">
                <Input
                  value={newCidr}
                  onChange={(e) => {
                    setNewCidr(e.target.value);
                    setCidrError(null);
                  }}
                  placeholder="192.168.2.0/27"
                  aria-label="Nuevo rango CIDR"
                  aria-invalid={cidrError ? true : undefined}
                  className="font-mono"
                />
                {cidrError && (
                  <p role="alert" className="text-xs text-critical-foreground">
                    {cidrError}
                  </p>
                )}
              </div>
              <Button
                type="submit"
                variant="outline"
                disabled={newCidr.trim() === ""}
              >
                <Plus data-icon="inline-start" />
                Agregar
              </Button>
            </form>

            {devices.length === 0 ? (
              <p className="rounded-md border border-dashed border-border py-6 text-center text-sm text-muted-foreground">
                El inventario está vacío: todo origen privado se va a marcar
                como no reconocido.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                {devices.map((cidr) => (
                  <li
                    key={cidr}
                    className="flex items-center justify-between gap-2 px-3 py-1.5"
                  >
                    <span className="font-mono text-sm">{cidr}</span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Quitar ${cidr}`}
                      onClick={() =>
                        setDevices(devices.filter((d) => d !== cidr))
                      }
                    >
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">
              {devices.length} de {MAX_KNOWN_DEVICES} rangos
            </p>
          </CardContent>
          <CardFooter className="flex flex-col items-stretch gap-3">
            {saveError && (
              <p
                role="alert"
                className="rounded-md border border-critical/30 bg-critical/8 p-2 text-sm text-critical-foreground"
              >
                {saveError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={reset}
                disabled={!dirty || update.isPending}
              >
                Cancelar
              </Button>
              <Button
                onClick={save}
                disabled={!dirty || thresholdInvalid || update.isPending}
              >
                {update.isPending ? "Guardando…" : "Guardar"}
              </Button>
            </div>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}

export function SiteConfigForm({ siteId }: { siteId: number }) {
  const query = useSiteConfig(siteId);
  return (
    <QueryState query={query}>
      {/* `key` reinicia el borrador cuando la config del servidor cambia (después de guardar). */}
      {query.data && (
        <ConfigFields
          key={JSON.stringify(query.data)}
          config={query.data}
          siteId={siteId}
        />
      )}
    </QueryState>
  );
}
