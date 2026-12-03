import { setSoundScene } from '../audio/sound';
import { setLakeMotionPaused, setLakeVisible } from '../water';
import { createLighting } from './lighting';

type Scene = 'lake' | 'mountain' | 'rain';

const picker = document.querySelector<HTMLElement>('.scene-picker')!;
const toggle = document.querySelector<HTMLButtonElement>('#scene-toggle')!;
const options = document.querySelector<HTMLElement>('#scene-options')!;
const status = document.querySelector<HTMLElement>('#scene-status')!;
const mountainCanvas = document.querySelector<HTMLCanvasElement>('#mountain')!;
const rainCanvas = document.querySelector<HTMLCanvasElement>('#rain')!;
const lightingControls = document.querySelector<HTMLFieldSetElement>('#lighting')!;
const radios = [...lightingControls.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const light = createLighting();
const labels: Record<string, string> = { day: '金色晨光下的雪山', sunset: '夕阳下的雪山', night: '月光下的雪山' };
const sceneNames = { mountain: '日照金山', rain: '雨窗' };
let mountain: ReturnType<typeof import('../render/mountain').createMountain> | undefined;
let rain: ReturnType<typeof import('../render/rain').createRain> | undefined;
let lakePhase = 'day';
let mountainPhase = 'day';
let animation = 0;
let motionPaused = false;
const staticScene = () => motionPaused || motion.matches;
const loading = new Set<Exclude<Scene, 'lake'>>();
let requested: Scene = 'lake';
let active: Scene = 'lake';

function open(expanded: boolean) {
  options.hidden = !expanded;
  toggle.setAttribute('aria-expanded', String(expanded));
}

function report(text = '') {
  status.textContent = text;
  status.hidden = !text;
}

function selectScene(scene: Scene) {
  if (scene === active) return;
  if (active === 'lake') lakePhase = radios.find(radio => radio.checked)?.value ?? 'day';
  cancelAnimationFrame(animation);
  rain?.pause();
  active = scene;
  mountainCanvas.hidden = scene !== 'mountain';
  rainCanvas.hidden = scene !== 'rain';
  lightingControls.hidden = scene === 'rain';
  for (const radio of radios) radio.checked = radio.value === (scene === 'mountain' ? mountainPhase : lakePhase);
  setLakeVisible(scene === 'lake');
  setSoundScene(scene);
  if (scene === 'mountain') lightingControls.disabled = false;
  for (const option of options.querySelectorAll<HTMLButtonElement>('[data-scenery]')) {
    option.setAttribute('aria-pressed', String(option.dataset.scenery === scene));
  }
  drawActive();
}

function drawActive() {
  if (document.hidden) return;
  if (active === 'mountain') mountain?.draw(light.weights(performance.now(), staticScene()));
  if (active === 'rain') rain?.show(!staticScene());
}

export function setSceneMotionPaused(paused: boolean) {
  if (motionPaused === paused) return;
  motionPaused = paused;
  setLakeMotionPaused(paused);
  if (paused) {
    light.snap();
    cancelAnimationFrame(animation);
  }
  drawActive();
}

async function chooseScene(scene: Scene) {
  requested = scene;
  if (scene === 'lake' || (scene === 'mountain' ? mountain : rain)) {
    selectScene(scene);
    report();
    return;
  }
  const name = sceneNames[scene];
  report(`正在加载${name}…`);
  if (loading.has(scene)) return;
  loading.add(scene);
  try {
    if (scene === 'mountain') {
      const { createMountain } = await import('../render/mountain');
      if (requested !== scene) return;
      mountain = createMountain(mountainCanvas);
    } else {
      const { createRain, loadRainPaving } = await import('../render/rain');
      if (requested !== scene) return;
      const paving = await loadRainPaving();
      if (requested !== scene) return;
      rain = createRain(rainCanvas, paving);
    }
    if (requested === scene) {
      selectScene(scene);
      report();
    }
  } catch (error) {
    console.error(`Unable to load the ${scene} scene`, error);
    if (requested === scene) report(`${name}未能加载，请重新选择以重试。`);
  } finally {
    loading.delete(scene);
  }
}

toggle.addEventListener('click', () => open(options.hidden));
options.addEventListener('click', event => {
  if (!(event.target instanceof HTMLButtonElement)) return;
  const scene = event.target.dataset.scenery;
  if (scene !== 'lake' && scene !== 'mountain' && scene !== 'rain') return;
  open(false);
  toggle.focus();
  void chooseScene(scene);
});
picker.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !options.hidden) {
    open(false);
    toggle.focus();
  }
});
document.addEventListener('pointerdown', event => {
  if (event.target instanceof Node && !picker.contains(event.target)) open(false);
});

lightingControls.addEventListener('change', event => {
  const radio = event.target;
  if (active !== 'mountain' || !(radio instanceof HTMLInputElement) || !radio.checked) return;
  mountainPhase = radio.value;
  mountainCanvas.setAttribute('aria-label', labels[mountainPhase]);
  const start = performance.now();
  light.select(mountainPhase, start, staticScene());
  cancelAnimationFrame(animation);
  const draw = (now: number) => {
    mountain?.draw(light.weights(now, staticScene()));
    if (!staticScene() && now - start < 1800) animation = requestAnimationFrame(draw);
  };
  draw(start);
});
window.addEventListener('resize', drawActive);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(animation);
    rain?.pause();
  } else {
    drawActive();
  }
});
motion.addEventListener('change', () => {
  if (motion.matches) {
    light.snap();
    cancelAnimationFrame(animation);
  }
  drawActive();
});
mountainCanvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  mountain = undefined;
  if (active === 'mountain') {
    if (requested === 'mountain') {
      requested = 'lake';
      report('雪山渲染中断，请重新选择日照金山。');
    }
    selectScene('lake');
  }
});
rainCanvas.addEventListener('contextlost', () => {
  rain?.pause();
  if (active === 'rain' && requested === 'rain') report('雨窗渲染暂时中断，正在等待浏览器恢复。');
});
rainCanvas.addEventListener('contextrestored', () => {
  rain?.reset();
  if (active === 'rain') {
    drawActive();
    if (requested === 'rain') report();
  }
});
