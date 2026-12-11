// Cargar una medida corporal (cintura y, plegadas, las demás). Una por fecha y tipo.

import { Trash } from "lucide-react";
import { useEffect, useState } from "react";
import type { MeasurementDTO } from "../../shared/api";
import { type ISODate, isISODate } from "../../shared/dates";
import { type MeasureType, MEASURE_TYPES } from "../../shared/progress";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { Button, Chip, Field } from "../components/ui";
import { errorMessage } from "../lib/api";
import { fmtCm, fmtRelativeDay, parseDecimal, toInputValue } from "../lib/format";
import { tr } from "../lib/i18n";
import { useDeleteMeasurement, useSaveMeasurement } from "../lib/queries";

export function measureLabel(type: MeasureType): string {
  switch (type) {
    case "waist":
      return tr("Cintura", "Waist");
    case "chest":
      return tr("Pecho", "Chest");
    case "arm":
      return tr("Brazo", "Arm");
    case "thigh":
      return tr("Muslo", "Thigh");
    case "hips":
      return tr("Cadera", "Hips");
    case "neck":
      return tr("Cuello", "Neck");
  }
}

const NOTE_HINTS = (): string[] => [tr("a la altura del ombligo", "at navel level"), tr("relajado", "relaxed")];

export function MeasureSheet({
  open,
  onClose,
  today,
  measurements,
  initialType = "waist",
  initialDate,
}: {
  open: boolean;
  onClose: () => void;
  today: ISODate;
  measurements: MeasurementDTO[];
  initialType?: MeasureType;
  initialDate?: ISODate;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={tr("Registrar medida", "Log measurement")}>
      {open && <MeasureForm today={today} measurements={measurements} initialType={initialType} initialDate={initialDate ?? today} onDone={onClose} />}
    </Sheet>
  );
}

function MeasureForm({
  today,
  measurements,
  initialType,
  initialDate,
  onDone,
}: {
  today: ISODate;
  measurements: MeasurementDTO[];
  initialType: MeasureType;
  initialDate: ISODate;
  onDone: () => void;
}) {
  const toast = useToast();
  const save = useSaveMeasurement();
  const del = useDeleteMeasurement();
  const [type, setType] = useState<MeasureType>(initialType);
  const [date, setDate] = useState(initialDate);
  const existing = measurements.find((m) => m.date === date && m.type === type) ?? null;
  const last = [...measurements].filter((m) => m.type === type && m.date < date).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  const [text, setText] = useState(toInputValue(existing?.valueCm));
  const [note, setNote] = useState(existing?.note ?? "");

  useEffect(() => {
    const e = measurements.find((m) => m.date === date && m.type === type);
    setText(toInputValue(e?.valueCm));
    setNote(e?.note ?? "");
    // Solo al cambiar de fecha o de tipo: no pisa lo que se está escribiendo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, type]);

  const cm = parseDecimal(text);
  const valid = cm != null && cm >= 10 && cm <= 300;
  const diff = valid && last ? cm - last.valueCm : null;

  return (
    <form
      className="space-y-4 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        save.mutate(
          { date, type, valueCm: cm, note: note.trim() || null },
          {
            onSuccess: () => {
              toast({ message: tr(`${measureLabel(type)}: ${fmtCm(cm)} cm`, `${measureLabel(type)}: ${fmtCm(cm)} cm`) });
              onDone();
            },
            onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
          },
        );
      }}
    >
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4" role="radiogroup" aria-label={tr("Medida", "Measurement")}>
        {MEASURE_TYPES.map((t) => (
          <Chip key={t} active={type === t} onClick={() => setType(t)}>
            {measureLabel(t)}
          </Chip>
        ))}
      </div>
      <Field
        label={tr("Fecha", "Date")}
        type="date"
        value={date}
        max={today}
        onChange={(e) => isISODate(e.target.value) && setDate(e.target.value)}
        hint={fmtRelativeDay(date, today)}
      />
      <Field
        label={`${measureLabel(type)} (cm)`}
        inputMode="decimal"
        data-autofocus
        large
        suffix="cm"
        placeholder={last ? toInputValue(last.valueCm) : "85,0"}
        value={text}
        onChange={(e) => setText(e.target.value)}
        error={text && !valid ? tr("Medida inválida", "Invalid measurement") : null}
        hint={diff != null ? `${diff > 0 ? "+" : ""}${fmtCm(diff)} cm vs ${fmtRelativeDay(last!.date, today).toLowerCase()}` : undefined}
      />
      <div>
        <Field label={tr("Nota (opcional)", "Note (optional)")} value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
        {type === "waist" && (
          <div className="no-scrollbar -mx-4 mt-2.5 flex gap-2 overflow-x-auto px-4">
            {NOTE_HINTS().map((n) => (
              <Chip key={n} active={note === n} onClick={() => setNote(note === n ? "" : n)}>
                {n}
              </Chip>
            ))}
          </div>
        )}
      </div>
      <div className="flex gap-2">
        {existing && (
          <Button
            variant="secondary"
            aria-label={tr("Borrar medida", "Delete measurement")}
            className="px-4"
            onClick={() => {
              del.mutate({ date, type });
              toast({
                message: tr("Medida borrada", "Measurement deleted"),
                action: { label: tr("Deshacer", "Undo"), onClick: () => save.mutate({ date, type, valueCm: existing.valueCm, note: existing.note }) },
              });
              onDone();
            }}
          >
            <Trash size={20} />
          </Button>
        )}
        <Button type="submit" className="flex-1" disabled={!valid} loading={save.isPending}>
          {existing ? tr("Guardar cambios", "Save changes") : tr("Guardar", "Save")}
        </Button>
      </div>
    </form>
  );
}
