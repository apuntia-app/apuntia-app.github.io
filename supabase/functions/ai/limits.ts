// Apuntia Studio · límites de cada plan. Para cambiarlos, edita los números y vuelve a subir la función.
// La web lee estos mismos límites del servidor: no hay que tocar nada más.

export type Plan = "gratis" | "pro";
// Nombre que ve el estudiante de cada tipo de uso.
export const KINDS = {
  pizarra: "Pizarras nuevas",
  pregunta: "Preguntas en la pizarra",
  chat: "Mensajes con Tinta",
  leccion: "Temas de La Travesía",
  estudio: "Tarjetas, exámenes, resúmenes, mapas y dosieres",
  repaso: "Pódcast, lección y corrector",
  ejercicio: "Ejercicios resueltos con foto",
  foto: "Apuntes pasados a texto",
  extra: "Otras ayudas",
} as const;
export type Kind = keyof typeof KINDS;

export type PlanDef = {
  model: string; // modelo normal del plan
  cheap: string; // modelo al que baja si llega a `soft`
  day: Record<Kind, number>; // usos al día
  good: { model: string; day: Partial<Record<Kind, number>> } | null; // los primeros usos del día van con un modelo mejor (en «ejercicio», solo si llevan foto)
  earn: Partial<Record<Kind, number>>; // usos extra que se pueden ganar al día terminando lecciones
  more: number; // al día: peticiones que forman parte de un uso ya contado (corregir un examen, seguir un dosier…)
  points: number; // puntos al día (tokens de entrada + 5 × tokens de salida)
  soft: number; // $ al mes con el modelo bueno; después sigue con el barato
  hard: number; // $ al mes: tope total por persona
};

export const PLANS: Record<Plan, PlanDef> = {
  gratis: {
    model: "claude-haiku-5-5", cheap: "claude-haiku-5-5",
    day: { pizarra: 1, pregunta: 5, chat: 30, leccion: 2, estudio: 3, repaso: 2, ejercicio: 2, foto: 5, extra: 5 },
    good: { model: "claude-sonnet-5-6", day: { ejercicio: 1 } },
    earn: { pizarra: 2 },
    more: 25, points: 800_000, soft: 0.5, hard: 1,
  },
  pro: {
    model: "claude-sonnet-5-6", cheap: "claude-haiku-5-5",
    day: { pizarra: 15, pregunta: 80, chat: 150, leccion: 15, estudio: 40, repaso: 25, ejercicio: 30, foto: 60, extra: 50 },
    good: null, earn: {},
    more: 300, points: 3_000_000, soft: 2.5, hard: 3.5,
  },
};

// $ por millón de puntos (= precio de entrada; en estos modelos la salida cuesta justo 5 veces más).
export function costOf(model: string, points: number, inputTokens: number): number {
  const haiku = /haiku-5/.test(model);
  const rate = haiku ? (inputTokens > 100_000 ? 0.5 : 0.1) : /sonnet-5/.test(model) ? 2 : 5;
  return (points / 1e6) * rate;
}
