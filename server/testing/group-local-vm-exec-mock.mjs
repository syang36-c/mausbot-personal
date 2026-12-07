import { readFileSync, writeFileSync } from 'node:fs';
export * from '../container-exec.ts?actual';

export async function containerExec(target, command) {
  const file = process.env.OMB_TEST_VM_STATE;
  writeFileSync(file + '.exec', JSON.stringify({ target, command }));
  const state = JSON.parse(readFileSync(file, 'utf8'));
  return state.execResult ?? { exitCode: 0, stdout: 'fixture command completed', stderr: '', timedOut: false };
}
