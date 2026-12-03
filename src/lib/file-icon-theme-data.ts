import manifest from "material-icon-theme/dist/material-icons.json";

const files = import.meta.glob<string>("/node_modules/material-icon-theme/icons/*.svg", {
  eager: true,
  query: "?no-inline",
  import: "default",
});

export const materialIconManifest = manifest;

export const materialIconUrls: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -4), url]),
);
