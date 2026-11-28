/**
 * Minimal ambient typings for `tree-kill` (the package ships no .d.ts and
 * there is no @types/tree-kill on the registry).
 */
declare module 'tree-kill' {
  /**
   * Kill a process and all of its children.
   *
   * On Windows this is implemented with `taskkill /pid <pid> /T /F`.
   * The `signal` argument is ignored on Windows.
   */
  function treeKill(
    pid: number,
    signal?: string | number,
    callback?: (error?: Error) => void,
  ): void;

  export = treeKill;
}
