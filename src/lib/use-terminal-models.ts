import { useEffect, useState } from "react";
import { api } from "@/state/api";
import type { TerminalModels } from "../../shared/external-agents";

/** What an AI's program on a machine can run on, as it lists it there; undefined until it answers, with no models when it cannot be asked. Asks nothing without a program. */
export function useTerminalModels(machine: string, program: string | undefined): TerminalModels | undefined {
  const [models, setModels] = useState<{ of: string; read: TerminalModels }>();
  const of = String(new URLSearchParams({ machine, program: program === "antigravity" ? "agy" : program ?? "" }));
  useEffect(() => {
    if (!program) return;
    let left = false;
    void api<Partial<TerminalModels> | null>(`/api/external-agents/models?${of}`, { background: true })
      .then((answer): TerminalModels => ({ models: [], ...answer }), () => ({ models: [] }))
      .then((read) => { if (!left) setModels({ of, read }); });
    return () => { left = true; };
  }, [of, program]);
  return models?.of === of ? models.read : undefined;
}
