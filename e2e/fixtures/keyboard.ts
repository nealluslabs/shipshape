export function platformShortcut(key: string): string {
  return process.platform === 'darwin' ? `Meta+${key}` : `Control+${key}`;
}
