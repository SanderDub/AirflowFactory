import { useCallback, useEffect, useRef, useState } from "react";

/** Undo and redo over snapshots; quick successive changes form one step. */
export function useHistory(snapshot: string, restore: (snapshot: string) => void) {
  const steps = useRef([snapshot]);
  const [index, setIndex] = useState(0);
  const position = useRef(0);
  const latest = useRef(snapshot);
  latest.current = snapshot;

  const commit = useCallback(() => {
    if (latest.current === steps.current[position.current]) return;
    steps.current = [...steps.current.slice(0, position.current + 1), latest.current].slice(-100);
    position.current = steps.current.length - 1;
    setIndex(position.current);
  }, []);

  useEffect(() => {
    const timer = setTimeout(commit, 400);
    return () => clearTimeout(timer);
  }, [snapshot, commit]);

  const move = (offset: number) => {
    commit();
    const target = steps.current[position.current + offset];
    if (target === undefined) return;
    position.current += offset;
    setIndex(position.current);
    restore(target);
  };
  return {
    canUndo: index > 0 || snapshot !== steps.current[index],
    canRedo: index < steps.current.length - 1 && snapshot === steps.current[index],
    undo: () => move(-1),
    redo: () => move(1),
  };
}
