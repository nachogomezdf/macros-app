// Progreso: peso (con cintura), fuerza y fotos en una sola pestaña. La vista se guarda
// en la dirección (?vista=fuerza | fotos) para que se pueda volver a ella.

import { useSearchParams } from "wouter";
import { Segmented } from "../components/ui";
import { PhotosView } from "../features/PhotosView";
import { StrengthView } from "../features/StrengthView";
import { tr } from "../lib/i18n";
import { WeightView } from "./WeightScreen";

type View = "weight" | "strength" | "photos";

export function ProgressScreen() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("vista");
  const view: View = raw === "fuerza" ? "strength" : raw === "fotos" ? "photos" : "weight";

  const tabs = (
    <Segmented
      label={tr("Qué ver", "View")}
      value={view}
      onChange={(next: View) => setParams(next === "weight" ? {} : { vista: next === "strength" ? "fuerza" : "fotos" }, { replace: true })}
      options={[
        { value: "weight", label: tr("Peso", "Weight") },
        { value: "strength", label: tr("Fuerza", "Strength") },
        { value: "photos", label: tr("Fotos", "Photos") },
      ]}
    />
  );

  if (view === "strength") return <StrengthView tabs={tabs} />;
  if (view === "photos") return <PhotosView tabs={tabs} />;
  return <WeightView tabs={tabs} />;
}
