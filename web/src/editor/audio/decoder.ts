/** AudioContext management and audio decoding for the SFX Studio Editor. */

let ctx: AudioContext | null = null;
const deviceListeners = new Set<() => void>();
let deviceWatcherInstalled = false;

function notifyDeviceChange(): void {
  resetEditorAudioContext();
  deviceListeners.forEach((fn) => fn());
}

function ensureDeviceWatcher(): void {
  if (deviceWatcherInstalled || typeof window === "undefined") {
    return;
  }
  deviceWatcherInstalled = true;
  // Native macOS CoreAudio default-output-device change event from SoundNest.app
  window.addEventListener("ff-audio-device-changed", notifyDeviceChange);
  // Standard Web API fallback for browsers (Chrome / Safari)
  try {
    navigator.mediaDevices?.addEventListener?.("devicechange", notifyDeviceChange);
  } catch {
    // ignore if unavailable
  }
}

export function resetEditorAudioContext(): void {
  const old = ctx;
  ctx = null;
  if (old) {
    try {
      void old.close();
    } catch {
      // ignore
    }
  }
}

export function onAudioDeviceChange(listener: () => void): () => void {
  ensureDeviceWatcher();
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

export function editorAudioContext(): AudioContext {
  ensureDeviceWatcher();
  if (!ctx || ctx.state === "closed") {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    ctx = new AudioCtx();
  }
  if (ctx.state === "suspended") {
    void ctx.resume();
  }
  return ctx;
}

export function formatDuration(samples: number, sampleRate: number): string {
  const s = Math.max(0, samples / Math.max(1, sampleRate));
  const m = Math.floor(s / 60);
  const rem = (s - m * 60).toFixed(2);
  return `${m}:${rem.padStart(5, "0")}`;
}
