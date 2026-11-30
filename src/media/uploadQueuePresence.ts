import { useSyncExternalStore } from 'react';
import { loadStoredJobs } from './uploadQueueStore';

// Whether the upload queue is in play this session, without loading it: the
// queue (uploadQueue.ts, compression, R2…) stays out of the main chunk until
// something is uploading. It is in play once any screen creates it
// (getUploadQueue) or when uploads were saved before the app was closed.

let active = false;
const listeners = new Set<() => void>();

export const markUploadQueueActive = () => {
  if (active) return;
  active = true;
  listeners.forEach(listener => listener());
};

let storedChecked = false;
const checkStored = () => {
  if (storedChecked) return;
  storedChecked = true;
  void loadStoredJobs()
    .then(jobs => {
      if (jobs.length > 0) markUploadQueueActive();
    })
    .catch(() => undefined);
};

const subscribe = (listener: () => void) => {
  checkStored();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getSnapshot = () => active;

export const useUploadQueueActive = () => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
