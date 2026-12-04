import { pairRequest } from "./send.ts";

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
    await chrome.storage.local.set({ server, token: (await response.json()).token });
    $<HTMLInputElement>("code").value = "";
    status.textContent = "Paired.";
  } catch (error) {
    status.textContent = `Pairing failed: ${(error as Error).message}`;
  }
});
