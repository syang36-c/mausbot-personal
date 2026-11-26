import { ToolDirectory, type CatalogTool, type DirectoryContext } from "./mcp-directory.ts";

export const TOOL_BYTES_ENV = "OMB_TOOL_BYTES";
export const TOOL_BYTES_HEADER = "x-omb-tool-bytes";

export function parseToolBytes(value: unknown): number | undefined {
  return typeof value === "string" && /^\d{1,7}$/.test(value) ? Number(value) : undefined;
}

export function toolBytesFromEnv(env: NodeJS.ProcessEnv = process.env): number | undefined {
  return parseToolBytes(env[TOOL_BYTES_ENV]);
}

const encoder = new TextEncoder();
const bytesOf = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

export function toolListBytes(tools: readonly unknown[]): number {
  return bytesOf(tools);
}

export function toolsWithinBytes<T extends CatalogTool>(
  tools: readonly T[],
  bytes: number | undefined,
  context: DirectoryContext,
  most?: number,
): { listed: Array<T | CatalogTool>; directory?: ToolDirectory } {
  if ((bytes === undefined || toolListBytes(tools) <= bytes) && (most === undefined || tools.length <= most)) return { listed: [...tools] };
  const directory = most !== undefined && most < 3 ? undefined : new ToolDirectory(tools);
  const tail = (directory?.listed(context) ?? []) as CatalogTool[];
  let used = toolListBytes(tail);
  let kept = 0;
  for (const tool of tools) {
    used += bytesOf(tool) + 1;
    if ((bytes !== undefined && used > bytes) || (most !== undefined && kept + tail.length >= most)) break;
    kept += 1;
  }
  return directory ? { listed: [...tools.slice(0, kept), ...tail], directory } : { listed: tools.slice(0, kept) };
}

export const TOOL_BYTE_WANTS: Readonly<Record<string, number>> = { agents: 14_000, browser: 12_000, computer: 12_000 };
const OTHER_BYTE_WANT = 4_000;

const wantedBytes = (name: string) => TOOL_BYTE_WANTS[name] ?? OTHER_BYTE_WANT;

export function shareToolBytes(
  servers: ReadonlyArray<{ name: string; bytes?: number; own?: boolean }>,
  budget: number,
  wanted: (name: string) => number = wantedBytes,
): Map<string, number> {
  const shares = new Map<string, number>();
  let left = budget;
  const fixed = servers.filter((server) => server.bytes !== undefined);
  for (const server of fixed) {
    const take = Math.min(server.bytes!, left);
    shares.set(server.name, take);
    left -= take;
  }
  for (const group of [servers.filter((server) => server.bytes === undefined && server.own), servers.filter((server) => server.bytes === undefined && !server.own)]) {
    const total = group.reduce((sum, server) => sum + wanted(server.name), 0);
    let used = 0;
    for (const server of group) {
      const take = total > left ? Math.floor((wanted(server.name) * left) / total) : wanted(server.name);
      shares.set(server.name, take);
      used += take;
    }
    left -= used;
  }
  return shares;
}
