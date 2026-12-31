import { useEffect, useState } from "react";

export function useDebounced<T>(value: T, delay = 250) {
  const [settled, setSettled] = useState<T>(() => value);
  useEffect(() => {
    const pending = window.setTimeout(() => setSettled(() => value), delay);
    return () => window.clearTimeout(pending);
  }, [delay, value]);
  return settled;
}
