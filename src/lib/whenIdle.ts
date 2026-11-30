/** Runs `task` when the browser is idle (or after `timeoutMs` at the latest). */
export const whenIdle = (task: () => void, timeoutMs = 2000) => {
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (idle) {
    const handle = idle(task, { timeout: timeoutMs });
    return () => (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(handle);
  }
  const timer = window.setTimeout(task, 200);
  return () => window.clearTimeout(timer);
};
