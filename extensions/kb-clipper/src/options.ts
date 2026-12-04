import { pairedToken, pairRequest } from "./send.ts";

declare const chrome: any;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $("status");

chrome.storage.local.get(["server"]).then(({ server }: { server?: string }) => {
  $<HTMLInputElement>("server").value = server ?? "http://127.0.0.1:8799";
});

$("pair").addEventListener("click", async () => {
  try {
    const server = $<HTMLInputElement>("server").value.trim();
    const { url, init } = pairRequest(server, $<HTMLInputElement>("code").value.trim());
    const response = await fetch(url, init);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // Checked before it is kept: a code that cannot clip must not replace a pairing that can.
    await chrome.storage.local.set({ server, token: pairedToken(await response.json()) });
    $<HTMLInputElement>("code").value = "";
    status.textContent = "Paired.";
  } catch (error) {
    status.textContent = `Pairing failed: ${(error as Error).message}`;
  }
});
