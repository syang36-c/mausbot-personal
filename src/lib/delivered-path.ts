export const deliveredPathKey = (path: string): string => {
  const unc = /^[\\/]{2}/.test(path);
  if (!unc && !/^[a-z]:[\\/]/i.test(path)) return path;
  return `${unc ? "\\" : ""}${path.replace(/[\\/]+/g, "\\")}`.replace(/^[a-z]:/i, (drive) => drive.toLowerCase());
};
