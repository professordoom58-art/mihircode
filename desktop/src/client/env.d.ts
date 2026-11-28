/// <reference types="vite/client" />

export {};

declare global {
  interface Window {
    hfcode?: {
      platform: string;
      minimize: () => void;
      maximize: () => void;
      close: () => void;
      isMaximized: () => Promise<boolean>;
      pickFolder: () => Promise<string | null>;
      pickFiles: () => Promise<string[]>;
      openPath: (target: string) => Promise<{ ok: boolean; error?: string }>;
      info: () => Promise<{ version: string; platform: string; port: number; dev: boolean }>;
      onWindowState: (
        callback: (state: { maximized: boolean; fullScreen: boolean }) => void,
      ) => () => void;
      onDaemonState: (callback: (state: { running: boolean }) => void) => () => void;
    };
  }
}
