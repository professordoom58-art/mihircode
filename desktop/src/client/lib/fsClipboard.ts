export interface FsClipboardItem {
  path: string;
  mode: 'copy' | 'cut';
}

let current: FsClipboardItem | null = null;

export function getFsClipboard(): FsClipboardItem | null {
  return current;
}

export function setFsClipboard(next: FsClipboardItem | null): void {
  current = next;
}
