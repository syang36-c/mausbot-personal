import { useEffect, useState } from "react";
import { api } from "@/state/api";
import type { TerminalModel } from "../../shared/external-agents";

/** What an AI's program on a machine can run on, as it lists it there; undefined until it answers, empty when it cannot be asked. */
export function useTerminalModels(machine: string, program: string): readonly TerminalModel[] | undefined {
  const [models, setModels] = useState<{ of: string; list: TerminalModel[] }>();
  const of = String(new URLSearchParams({ machine, program: program === "antigravity" ? "agy" : program }));
  useEffect(() => {
    let left = false;
    void api<{ models?: TerminalModel[] } | null>(`/api/external-agents/models?${of}`, { background: true })
      .then((answer) => answer?.models ?? [], () => [])
      .then((list) => { if (!left) setModels({ of, list }); });
    return () => { left = true; };
  }, [of]);
  return models?.of === of ? models.list : undefined;
}
