export function shuffleArray<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export interface ShuffledQuestion<T = string> {
  options: T[];
  correctIndex: number;
}

export function shuffleOptionsWithCorrect<T>(
  options: readonly T[],
  correctIndex: number
): ShuffledQuestion<T> {
  const tagged = options.map((opt, idx) => ({ opt, isCorrect: idx === correctIndex }));
  const mixed = shuffleArray(tagged);
  return {
    options: mixed.map((item) => item.opt),
    correctIndex: mixed.findIndex((item) => item.isCorrect),
  };
}
