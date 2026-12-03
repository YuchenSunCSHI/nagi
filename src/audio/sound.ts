import type { PointerConsumer } from '../input/pointer';

type SoundScene = 'lake' | 'rain' | 'mountain';
type AudibleScene = Exclude<SoundScene, 'mountain'>;

const soundButton = document.querySelector<HTMLButtonElement>('#sound')!;
const soundError = document.querySelector<HTMLElement>('#sound-error')!;
let audioContext: AudioContext | undefined;
const outputs: Partial<Record<AudibleScene, GainNode>> = {};
const sources: Partial<Record<AudibleScene, AudioBufferSourceNode>> = {};
const trackLoading: Partial<Record<AudibleScene, Promise<void>>> = {};
const errors: Partial<Record<AudibleScene, string>> = {};
let scene: SoundScene = 'lake';
let lakePrefetching = true;
let toggling = false;
let strokeSource: AudioBufferSourceNode | undefined;
let strokeGain: GainNode | undefined;
let strokeTimer: number | undefined;
let lastPointer: { x: number; y: number } | undefined;
let entryTime = 0;
let stroking = false;
let playing = false;
let strokeLoading: Promise<void> | undefined;

export function setSoundScene(next: SoundScene) {
  scene = next;
  if (scene !== 'lake') stopStroke(true);
  syncSound();
  activateScene();
}

function audioDownload(url: URL) {
  let pending: Promise<ArrayBuffer> | undefined;
  return {
    load(priority: RequestPriority = 'auto') {
      return pending ??= fetch(url, { priority }).then(response => {
        if (!response.ok) throw new Error(`Audio request failed (${url.pathname}): ${response.status}`);
        return response.arrayBuffer();
      }).catch(error => {
        pending = undefined;
        throw error;
      });
    },
    release() { pending = undefined; }
  };
}

const ambient = audioDownload(new URL('../../assets/behlersee-ambient-loop.flac', import.meta.url));
const stroke = audioDownload(new URL('../../assets/paddle-stroke-flow.wav', import.meta.url));

function syncSound() {
  if (audioContext) {
    for (const kind of ['lake', 'rain'] as const) {
      outputs[kind]?.gain.setValueAtTime(Number(playing && kind === scene), audioContext.currentTime);
    }
  }
  soundButton.hidden = scene === 'mountain';
  const busy = toggling || (scene !== 'mountain' && (Boolean(trackLoading[scene]) || (scene === 'lake' && lakePrefetching)));
  soundButton.disabled = busy;
  if (busy) soundButton.setAttribute('aria-busy', 'true');
  else soundButton.removeAttribute('aria-busy');
  soundButton.setAttribute('aria-pressed', String(scene !== 'mountain' && playing && Boolean(sources[scene])));
  const error = scene === 'mountain' ? '' : errors[scene] ?? '';
  soundError.textContent = error;
  soundError.hidden = !error;
}

export function prefetchSound() {
  void ambient.load('low').catch(error => {
    console.warn('Unable to prefetch ambient audio', error);
    errors.lake = '背景音未能加载，请点「声音」重试。';
  }).finally(() => {
    lakePrefetching = false;
    syncSound();
  });
  if (!strokeSource) void stroke.load('low').catch(error => console.warn('Unable to prefetch stroke audio', error));
}

function loadTrack(kind: AudibleScene, context: AudioContext) {
  if (sources[kind]) return Promise.resolve();
  return trackLoading[kind] ??= (async () => {
    const buffer = kind === 'lake'
      ? await context.decodeAudioData(await ambient.load()).finally(ambient.release)
      : (await import('./rain')).makeRainLoop(context);
    const output = context.createGain();
    output.gain.value = Number(playing && kind === scene);
    output.connect(context.destination);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(output);
    source.start();
    outputs[kind] = output;
    sources[kind] = source;
    delete errors[kind];
  })().finally(() => {
    delete trackLoading[kind];
    syncSound();
  });
}

function activateScene() {
  if (!playing || !audioContext || scene === 'mountain' || toggling) return;
  const kind = scene;
  const context = audioContext;
  if (sources[kind]) {
    if (kind === 'lake' && !strokeSource) strokeLoading ??= loadStroke(context);
    return;
  }
  void loadTrack(kind, context).then(() => {
    if (kind === 'lake' && scene === 'lake' && playing && !strokeSource) strokeLoading ??= loadStroke(context);
  }).catch(error => {
    console.error(error);
    errors[kind] = '背景音未能开启，请点「声音」重试。';
    syncSound();
  });
  syncSound();
}

async function loadStroke(context: AudioContext) {
  try {
    const buffer = await context.decodeAudioData(await stroke.load());
    const newSource = context.createBufferSource();
    const gain = context.createGain();
    newSource.buffer = buffer;
    newSource.loop = true;
    gain.gain.value = 0;
    newSource.connect(gain);
    gain.connect(outputs.lake!);
    newSource.start();
    strokeSource = newSource;
    strokeGain = gain;
  } catch (error) {
    console.error(error);
    if (playing) {
      errors.lake = '环境音已开启，划水声未加载。下次开启声音时会重试。';
      syncSound();
    }
  } finally {
    stroke.release();
    strokeLoading = undefined;
  }
}

function stopStroke(immediate = false, resetPointer = true) {
  clearTimeout(strokeTimer);
  if (resetPointer) lastPointer = undefined;
  stroking = false;
  if (!strokeGain || !audioContext) return;
  const now = audioContext.currentTime;
  if (immediate) {
    strokeGain.gain.cancelScheduledValues(now);
    strokeGain.gain.setValueAtTime(0, now);
  } else {
    strokeGain.gain.setTargetAtTime(0, now, 0.06);
  }
}

export const soundPointer: PointerConsumer = {
  enter(sample) {
    lastPointer = sample.water ? { x: sample.clientX, y: sample.clientY } : undefined;
    entryTime = sample.now;
  },
  move(sample) {
    if (scene !== 'lake' || !playing || !strokeGain || !audioContext || document.hidden) return;
    if (!sample.water) {
      stopStroke();
      return;
    }
    const point = { x: sample.clientX, y: sample.clientY };
    if (!lastPointer || sample.now - entryTime < 180) {
      lastPointer = point;
      return;
    }
    if (Math.hypot(point.x - lastPointer.x, point.y - lastPointer.y) < (stroking ? 1 : 3)) return;
    lastPointer = point;
    if (!stroking) {
      stroking = true;
      strokeGain.gain.setTargetAtTime(0.65, audioContext.currentTime, 0.04);
    }
    clearTimeout(strokeTimer);
    strokeTimer = setTimeout(() => stopStroke(false, false), 220);
  },
  leave: () => stopStroke()
};
window.addEventListener('blur', () => stopStroke());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopStroke();
});

soundButton.addEventListener('click', async () => {
  if (scene === 'mountain' || toggling) return;
  const kind = scene;
  const disable = playing && Boolean(sources[kind]);
  toggling = true;
  syncSound();
  try {
    if (!audioContext) {
      if (!window.AudioContext) throw new Error('Web Audio is not supported');
      audioContext = new AudioContext();
    }
    if (disable) {
      stopStroke(true);
      await audioContext.suspend();
      if (audioContext.state !== 'suspended') throw new Error('Audio did not pause');
      playing = false;
    } else {
      await audioContext.resume();
      if (audioContext.state !== 'running') throw new Error('Audio did not start');
      await loadTrack(kind, audioContext);
      playing = true;
    }
    delete errors[kind];
  } catch (error) {
    console.error(error);
    errors[kind] = disable
      ? '声音未能关闭，请再点一次「声音」。'
      : '声音未能开启，请再点一次「声音」重试。';
  } finally {
    toggling = false;
    syncSound();
    if (kind !== scene || !errors[kind]) activateScene();
  }
});
