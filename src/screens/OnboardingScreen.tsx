// Primera entrada de una cuenta nueva: el quiz que calcula las calorías de
// mantenimiento y propone kcal y macros. Hasta tener un objetivo no se ve la app.

import { GoalQuiz } from "../features/GoalQuiz";

export function OnboardingScreen() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col px-5 pt-[max(env(safe-area-inset-top),1.25rem)] pb-[max(env(safe-area-inset-bottom),1rem)]">
      <GoalQuiz variant="page" />
    </main>
  );
}
