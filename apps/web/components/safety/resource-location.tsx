"use client";

import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownUp, LocateFixed } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ResourceCoordinates } from "@/lib/safety-plan";

export function readResourceCoordinates(
  form: HTMLFormElement,
): ResourceCoordinates | undefined {
  const latitude = form.elements.namedItem("latitude") as HTMLInputElement;
  const longitude = form.elements.namedItem("longitude") as HTMLInputElement;
  if (!latitude.value && !longitude.value) return undefined;
  return {
    latitude: latitude.valueAsNumber,
    longitude: longitude.valueAsNumber,
  };
}

export function ResourceCoordinateFields({
  initial,
  required = false,
}: {
  initial?: ResourceCoordinates;
  required?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [values, setValues] = useState({
    latitude: initial?.latitude.toString() ?? "",
    longitude: initial?.longitude.toString() ?? "",
  });
  const [gps, setGps] = useState<
    "idle" | "locating" | "captured" | "denied" | "unavailable"
  >("idle");
  const request = useRef(0);

  function locate() {
    if (!navigator.geolocation) {
      setGps("unavailable");
      return;
    }
    const current = ++request.current;
    setGps("locating");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (request.current !== current) return;
        setValues({
          latitude: String(coords.latitude),
          longitude: String(coords.longitude),
        });
        setGps("captured");
      },
      (error) => {
        if (request.current === current)
          setGps(error.code === 1 ? "denied" : "unavailable");
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  }

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-medium">
        {t(
          required
            ? "resource_location.starting_point"
            : "resource_location.optional_pin",
        )}
      </legend>
      <div className="form-two-columns">
        {(["latitude", "longitude"] as const).map((axis) => {
          const isLatitude = axis === "latitude";
          const limit = isLatitude ? 90 : 180;
          return (
            <div key={axis} className="form-field min-w-0">
              <Label htmlFor={id + axis}>
                {t("resource_location." + axis)}
              </Label>
              <Input
                id={id + axis}
                name={axis}
                dir="ltr"
                type="number"
                autoComplete="off"
                min={-limit}
                max={limit}
                step="any"
                required={
                  required ||
                  values[isLatitude ? "longitude" : "latitude"] !== "" ||
                  gps === "locating"
                }
                value={values[axis]}
                onChange={(event) => {
                  // A late GPS fix must not overwrite coordinates typed in the meantime.
                  request.current++;
                  setGps("idle");
                  setValues({ ...values, [axis]: event.target.value });
                }}
              />
            </div>
          );
        })}
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={locate}
        disabled={gps === "locating"}
      >
        <LocateFixed aria-hidden="true" />
        {t(gps === "locating" ? "field_workspace.locating" : "map.locate_me")}
      </Button>
      {gps === "captured" && (
        <p role="status" className="subtle-note">
          {t("resource_location.captured")}
        </p>
      )}
      {(gps === "denied" || gps === "unavailable") && (
        <p role="alert" className="form-error">
          {t("resource_location." + gps)}
        </p>
      )}
    </fieldset>
  );
}

export function ResourceDistanceControl({
  origin,
  onChange,
}: {
  origin: ResourceCoordinates | null;
  onChange: (value: ResourceCoordinates | null) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  function apply(value: ResourceCoordinates | null) {
    onChange(value);
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={origin ? "secondary" : "outline"}
          size="sm"
        >
          <ArrowDownUp aria-hidden="true" />
          {t(
            origin
              ? "resource_location.change_start"
              : "resource_location.nearest_first",
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="safety-dialog resource-editor">
        <DialogHeader>
          <DialogTitle>{t("resource_location.nearest_first")}</DialogTitle>
          <DialogDescription>
            {t("resource_location.sort_help")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="response-form"
          onSubmit={(event) => {
            event.preventDefault();
            const coordinates = readResourceCoordinates(event.currentTarget);
            if (coordinates) apply(coordinates);
          }}
        >
          <ResourceCoordinateFields initial={origin ?? undefined} required />
          <div className="flex flex-wrap justify-end gap-2">
            {origin && (
              <Button
                type="button"
                variant="outline"
                onClick={() => apply(null)}
              >
                {t("resource_location.saved_order")}
              </Button>
            )}
            <Button type="submit">{t("resource_location.apply")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
