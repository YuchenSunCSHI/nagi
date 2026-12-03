import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const devUrl = process.argv.find(arg => arg.startsWith('--url='))?.slice(6);
const root = resolve('dist');
const prefix = '/nagi/';
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.wav': 'audio/wav', '.flac': 'audio/flac',
  '.woff2': 'font/woff2'
};
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const file = resolve(root, pathname.slice(prefix.length) || 'index.html');
  if (!pathname.startsWith(prefix) || !file.startsWith(root + sep)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
    res.end(content);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(error);
    res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});
if (!devUrl) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    Math.random = () => 0.25;
    const drawArrays = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function(...args) {
      drawArrays.apply(this, args);
      if (this.canvas.id === 'water') window.waterDrawn = true;
      if (this.canvas.id === 'mountain') {
        const pixel = new Uint8Array(4);
        this.readPixels(this.canvas.width >> 1, 1,
          1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel);
        window.mountainSkyAtBottom = pixel.slice(0, 3);
        this.readPixels(this.canvas.width >> 1, Math.floor(this.canvas.height * .88),
          1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel);
        window.mountainSkyBrightness = (pixel[0] + pixel[1] + pixel[2]) / 3;
      }
    };
    const drawElements = WebGL2RenderingContext.prototype.drawElements;
    WebGL2RenderingContext.prototype.drawElements = function(...args) {
      drawElements.apply(this, args);
      if (this.canvas.id !== 'mountain') return;
      const samples = new Uint8Array(4);
      window.mountainSamples = [0, 0.34, 0.43, 0.52, 0.60, 0.66].flatMap(y =>
        [0.16, 0.27, 0.38, 0.44, 0.5, 0.56, 0.62, 0.73, 0.84].map(x => {
          this.readPixels(Math.floor(this.canvas.width * x), Math.max(1, Math.floor(this.canvas.height * y)),
            1, 1, this.RGBA, this.UNSIGNED_BYTE, samples);
          return [...samples.slice(0, 3)];
        }));
      window.mountainError = this.getError();
    };
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(image, ...args) {
      drawImage.call(this, image, ...args);
      if (this.canvas.id !== 'rain') return;
      if (args.length === 4 && this.filter.startsWith('blur(')) {
        const history = window.rainHistory ??= [];
        if (window.rainLayer) history.push(window.rainLayer.drops);
        window.rainLayer = { wet: image, drops: [] };
      } else if (args.length === 4) {
        if (window.rainLayer && !window.rainLayer.dew) window.rainLayer.dew = image;
        else window.rainFog = image;
      } else if (args.length === 8) {
        window.rainLayer.drops.push({ x: args[4] + args[6] / 2, y: args[5] + args[7] / 2, width: args[6] });
      }
    };
    const createAudioContext = window.AudioContext;
    window.AudioContext = class extends createAudioContext {
      constructor(...args) {
        super(...args);
        window.audioContextCreated = true;
      }
    };
    const startBuffer = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) {
      startBuffer.apply(this, args);
      window.startedAudioBuffers = (window.startedAudioBuffers ?? 0) + 1;
    };
    const schedule = AudioParam.prototype.setTargetAtTime;
    window.strokeGainTargets = [];
    AudioParam.prototype.setTargetAtTime = function(target, time, decay) {
      window.strokeGainTargets.push(target);
      return schedule.call(this, target, time, decay);
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (!response.ok() && response.status() !== 304) errors.push(response.url()); });
  const url = new URL(devUrl ?? `http://127.0.0.1:${server.address().port}${prefix}`);
  url.searchParams.delete('tuning');
  if (devUrl) {
    await page.goto(url.href);
    assert.equal(await page.locator('#water-tuning').count(), 0, 'tuning is hidden by default in development');
  }
  url.searchParams.set('tuning', '1');
  const appUrl = url.href;
  let releaseTextures;
  const texturesGate = new Promise(resolve => { releaseTextures = resolve; });
  await page.route(/\/(?:dry_river_pebbles[^/]*\.jpg|fish-[^/]*\.png)$/, async route => {
    await texturesGate;
    await route.continue();
  });
  let releaseAudio;
  const audioGate = new Promise(resolve => { releaseAudio = resolve; });
  const ambientPattern = /behlersee-ambient-loop[^/]*\.flac$/;
  let ambientRequests = 0;
  await page.route(ambientPattern, async route => {
    ambientRequests++;
    await audioGate;
    await route.continue();
  });
  let releaseStroke;
  const strokeGate = new Promise(resolve => { releaseStroke = resolve; });
  await page.route(/paddle-stroke-flow[^/]*\.wav$/, async route => {
    await strokeGate;
    await route.continue();
  });
  const requestedAmbient = page.waitForRequest(ambientPattern);
  await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
  const lighting = page.locator('#lighting');
  const option = phase => lighting.locator(`input[value="${phase}"]`);
  const choose = phase => lighting.locator(`label:has(input[value="${phase}"])`).click();
  await lighting.locator('input:enabled').first().waitFor();
  const texturesReady = (expected) => {
    const canvas = document.querySelector('#water');
    const gl = canvas.getContext('webgl2');
    const program = gl?.getParameter(gl.CURRENT_PROGRAM);
    return Boolean(program) && ['uBedReady', 'uFishReady'].every(
      (name, index) => gl.getUniform(program, gl.getUniformLocation(program, name)) === expected[index]);
  };
  try {
    await page.waitForFunction(() => window.waterDrawn);
    assert.equal(await page.evaluate(texturesReady, [false, false]), true, 'water draws before textures are available');
    assert.equal(ambientRequests, 0, 'ambient prefetch waits for visual assets');
    assert.equal(await page.locator('#sound').isDisabled(), true, 'sound starts disabled before prefetch');
    await choose('night');
    assert.equal(await option('night').isChecked(), true, 'lighting works while textures are loading');
    await choose('day');
  } finally {
    releaseTextures();
  }
  await page.waitForFunction(texturesReady, [true, true]);
  await requestedAmbient;
  assert.equal(await page.evaluate(() => Boolean(window.audioContextCreated)), false, 'prefetch does not create an audio context');
  assert.equal(await option('day').isChecked(), true);
  for (const [phase, name] of [['day', '白天'], ['sunset', '傍晚'], ['night', '月光']]) {
    assert.equal(await lighting.getByRole('radio', { name, exact: true }).getAttribute('value'), phase);
    const label = lighting.locator(`label:has(input[value="${phase}"])`);
    assert.equal(await label.getAttribute('title'), name);
    assert.equal(await label.locator('svg').isVisible(), true);
  }
  const verifyLightingMotion = async () => {
    const sunsetLabel = lighting.locator('label').filter({ has: page.getByRole('radio', { name: '傍晚' }) });
    await sunsetLabel.hover();
    const hoverFill = await sunsetLabel.locator('span').evaluate(span => getComputedStyle(span).backgroundColor);
    assert.equal(hoverFill, 'rgba(0, 0, 0, 0)', 'hover does not fill an unselected segment');
    const indicator = () => lighting.evaluate(group => {
      const style = getComputedStyle(group, '::before');
      return { offset: new DOMMatrixReadOnly(style.transform).m41, duration: style.transitionDuration };
    });
    assert.deepEqual(await indicator(), { offset: 0, duration: '0s' }, 'reduced motion starts with a stationary selection');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await lighting.evaluate(async group => {
      getComputedStyle(group, '::before').transform;
      group.querySelector('input[value="night"]').click();
      getComputedStyle(group, '::before').transform;
      const slide = group.getAnimations({ subtree: true }).find(animation => animation.transitionProperty === 'transform');
      if (!slide) throw new Error('Expected the light selection to slide');
      await slide.finished;
    });
    const nightOffset = await lighting.evaluate(group =>
      group.querySelector('input[value="night"]').parentElement.offsetLeft -
      group.querySelector('input[value="day"]').parentElement.offsetLeft);
    assert.ok(Math.abs((await indicator()).offset - nightOffset) < 1, 'the selection slides to the target segment');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await choose('day');
    assert.deepEqual(await indicator(), { offset: 0, duration: '0s' }, 'reduced motion returns directly to the selected segment');
    await page.mouse.move(0, 0);
  };
  const hashes = {};
  const capture = () => page.evaluate(() => {
      const canvas = document.querySelector('#water');
      const gl = canvas.getContext('webgl2');
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      gl.uniform1f(gl.getUniformLocation(program, 'uTime'), 4);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const { width, height } = canvas;
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError()) throw Error('WebGL readback failed');
      const copy = document.createElement('canvas');
      copy.width = width;
      copy.height = height;
      const ctx = copy.getContext('2d');
      const image = ctx.createImageData(width, height);
      for (let y = 0; y < height; y++) {
        image.data.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4);
      }
      ctx.putImageData(image, 0, 0);
      return copy.toDataURL().split(',')[1];
    });
  const hashFrame = async () => createHash('sha256').update(Buffer.from(await capture(), 'base64')).digest('hex');
  for (const phase of ['day', 'night', 'sunset']) {
    if (phase !== 'day') await choose(phase);
    assert.equal(await option(phase).isChecked(), true);
    hashes[phase] = await hashFrame();
  }
  await choose('day');
  const tuning = page.locator('#water-tuning');
  if (devUrl) {
    await tuning.locator('summary').click();
    for (const [name, value] of [
      ['horizon', '35'], ['skyBlue', '1.3'], ['distantTransition', '1.4'], ['reflection', '0.75']
    ]) {
      await page.locator(`#water-tune-${name}`).fill(value);
      assert.notEqual(await hashFrame(), hashes.day, `${name} changes the frame without restarting animation`);
      await tuning.getByRole('button', { name: '恢复默认' }).click();
      assert.equal(await hashFrame(), hashes.day, `${name} reset returns to the original frame`);
    }
    const sparkle = page.locator('#water-tune-daySparkle');
    assert.equal(await sparkle.inputValue(), '2', 'daylight starts at 200%');
    await sparkle.fill('0');
    assert.equal(await hashFrame(), 'f9a76070862c03535cd2931fc5f86c591163e4f88dd497b8e5072752b4527e89',
      'zero sparkle boost preserves the repositioned base daylight reflection');
    await sparkle.fill('2');
    assert.equal(await hashFrame(), hashes.day, '200% matches the initial daylight');
    await sparkle.fill('0');
    for (const phase of ['sunset', 'night']) {
      await choose(phase);
      assert.equal(await hashFrame(), hashes[phase], `day sparkle does not affect ${phase}`);
    }
    await choose('day');
    await tuning.getByRole('button', { name: '恢复默认' }).click();
    assert.equal(await sparkle.inputValue(), '2', 'reset restores the 200% slider value');
    assert.equal(await hashFrame(), hashes.day, 'reset restores the approved daylight');
    await tuning.locator('summary').click();
  } else {
    assert.equal(await tuning.count(), 0, 'tuning UI is absent in production');
  }
  await verifyLightingMotion();
  const horizonVariation = await page.locator('#water').evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    const pitch = gl.getUniform(program, gl.getUniformLocation(program, 'uCameraPitch'));
    const [, verticalScale, margin] = gl.getUniform(program, gl.getUniformLocation(program, 'uCameraShape'));
    const horizonRow = canvas.height * (1 + pitch / verticalScale) / 2;
    const bottomRow = Math.ceil(horizonRow - margin * canvas.height / (2 * verticalScale));
    const rowCount = Math.floor(horizonRow) - bottomRow;
    const lightingUniform = gl.getUniformLocation(program, 'uLighting');
    const timeUniform = gl.getUniformLocation(program, 'uTime');
    const previousLight = gl.getUniform(program, lightingUniform);
    const previousTime = gl.getUniform(program, timeUniform);
    const sample = time => {
      const pixels = new Uint8Array(canvas.width * rowCount * 4);
      gl.uniform1f(timeUniform, time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, bottomRow, canvas.width, rowCount, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    try {
      return [[0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5]].map(weights => {
        gl.uniform3fv(lightingUniform, weights);
        const first = sample(4);
        let maxDelta = 0;
        for (const time of [4.15, 4.37, 4.68]) {
          const next = sample(time);
          for (let i = 0; i < first.length; i++) maxDelta = Math.max(maxDelta, Math.abs(first[i] - next[i]));
        }
        return maxDelta;
      });
    } finally {
      gl.uniform3fv(lightingUniform, previousLight);
      gl.uniform1f(timeUniform, previousTime);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  });
  assert.ok(horizonVariation.every(delta => delta <= 1),
    `unresolved waves should not flicker next to the horizon during any lighting blend: ${horizonVariation}`);
  const phone = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, reducedMotion: 'reduce' });
  try {
    await phone.goto(appUrl);
    await phone.locator('#lighting input:enabled').first().waitFor();
    const targets = await phone.locator('.scene-lighting label, #sound').evaluateAll(elements =>
      elements.map(element => {
        const { width, height, left, right, top, bottom } = element.getBoundingClientRect();
        return { width, height, left, right, top, bottom };
      }));
    assert.ok(targets.every(({ width, height, left, right, top, bottom }) =>
      width >= 44 && height >= 44 && left >= 0 && right <= 320 && top >= 0 && bottom <= 568),
    'control targets fit a 320px touch viewport and are at least 44px in each dimension');
    await phone.locator('.scene-lighting label').filter({ has: phone.getByRole('radio', { name: '月光' }) }).tap();
    await phone.locator('#lighting input[value=night]:checked').waitFor({ state: 'attached' });
    assert.equal(await phone.locator('#water').getAttribute('aria-label'), '月光下缓缓流动的河面');
    const phoneHud = await phone.locator('.scene-controls').boundingBox();
    assert.ok(phoneHud.height < 88, 'the control bar stays on one row at 320px');
    if (devUrl) {
      await phone.locator('#water-tuning summary').tap();
      const tuningBox = await phone.locator('#water-tuning').boundingBox();
      const hudBox = await phone.locator('.scene-hud').boundingBox();
      assert.ok(tuningBox.y + tuningBox.height <= hudBox.y, 'expanded tuning does not cover mobile scene controls');
    }
  } finally {
    await phone.close();
  }
  await option('day').focus();
  assert.equal(await option('day').evaluate(input => input === document.activeElement), true);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await option('night').isChecked(), true, 'arrow keys change the selected scene');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('#sound').evaluate(button => button === document.activeElement), false,
    'sound is skipped in the tab order while it is loading');
  await page.setViewportSize({ width: 700, height: 420 });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#water');
    const gl = canvas.getContext('webgl2');
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    const resolution = gl.getUniform(program, gl.getUniformLocation(program, 'uResolution'));
    return resolution[0] === 700 && resolution[1] === 420;
  });
  await page.evaluate(() => {
    const gl = document.querySelector('#water').getContext('webgl2');
    const extension = gl.getExtension('WEBGL_lose_context');
    extension.loseContext();
    document.querySelector('#water').addEventListener('webglcontextlost',
      () => setTimeout(() => extension.restoreContext(), 100), { once: true });
  });
  await lighting.locator('input:disabled').first().waitFor();
  await lighting.locator('input:enabled').first().waitFor();
  assert.equal(await page.evaluate(() => {
    const gl = document.querySelector('#water').getContext('webgl2');
    return !gl.isContextLost() && Boolean(gl.getParameter(gl.CURRENT_PROGRAM));
  }), true, 'WebGL renderer recreates its program after context restore');
  await page.setViewportSize({ width: 640, height: 400 });
  const hud = page.locator('.scene-controls');
  const initialHud = await hud.boundingBox();
  const soundOpacity = selector => page.locator(`#sound ${selector}`).evaluate(icon => getComputedStyle(icon).opacity);
  const sound = page.locator('#sound');
  try {
    assert.equal(await sound.isDisabled(), true, 'in-flight background download keeps sound disabled');
    assert.equal(await sound.getAttribute('aria-busy'), 'true');
    assert.equal(await soundOpacity('.sound-wait'), '1', 'slow audio shows the wait icon even with reduced motion');
    assert.equal(await soundOpacity('.sound-icon'), '0', 'the wait icon replaces the speaker in place');
  } finally {
    releaseAudio();
  }
  await page.locator('#sound[aria-pressed=false]:enabled').waitFor();
  await option('day').focus();
  await page.keyboard.press('Tab');
  assert.equal(await sound.evaluate(button => button === document.activeElement), true,
    'sound is keyboard reachable once the background audio is ready');
  assert.equal(await page.evaluate(() => Boolean(window.audioContextCreated)), false, 'ready sound does not play automatically');
  assert.equal(await soundOpacity('.sound-wait'), '0', 'the wait icon clears when sound is ready');
  assert.deepEqual(await hud.boundingBox(), initialHud, 'sound loading does not move or resize the control bar');
  try {
    await sound.click();
    await page.locator('#sound[aria-pressed=true]:enabled').waitFor();
    await sound.click();
    await page.locator('#sound[aria-pressed=false]:enabled').waitFor();
    assert.equal(await page.evaluate(() => window.startedAudioBuffers), 1, 'sound can be muted while the stroke download is pending');
  } finally {
    releaseStroke();
  }
  await sound.click();
  await page.locator('#sound[aria-pressed=true]:enabled').waitFor();
  assert.equal(ambientRequests, 1, 'click reuses the downloaded background audio');
  assert.equal(await soundOpacity('.sound-wave'), '1');
  assert.equal(await soundOpacity('.sound-mute'), '0');
  assert.deepEqual(await hud.boundingBox(), initialHud, 'enabling sound keeps the control bar in place');
  assert.equal(await page.locator('#sound-error').isHidden(), true);
  await page.waitForFunction(() => window.startedAudioBuffers === 2);
  const sendPointer = (kind, x, y) => page.locator('#water').dispatchEvent(`pointer${kind}`, {
    pointerType: 'mouse', clientX: x, clientY: y
  });
  await page.locator('#water').evaluate(canvas => {
    const send = (kind, clientX) => canvas.dispatchEvent(new PointerEvent(`pointer${kind}`, {
      pointerType: 'mouse', clientX, clientY: 270
    }));
    window.strokeGainTargets.length = 0;
    send('enter', 200);
    send('move', 210);
  });
  assert.deepEqual(await page.evaluate(() => window.strokeGainTargets), [], 'entry grace period suppresses audio');
  await page.waitForTimeout(190);
  await sendPointer('move', 212, 270);
  assert.deepEqual(await page.evaluate(() => window.strokeGainTargets), [], '2px is too short to start audio');
  await sendPointer('move', 215, 270);
  await page.waitForFunction(() => window.strokeGainTargets.length >= 2);
  assert.deepEqual(await page.evaluate(() => window.strokeGainTargets), [0.65, 0], 'short motion fades in and idle fades out');
  await sendPointer('move', 220, 270);
  await sendPointer('move', 225, 35);
  assert.deepEqual(await page.evaluate(() => window.strokeGainTargets.slice(-2)), [0.65, 0], 'sky stops audio');
  await page.locator('#sound').click();
  await page.locator('#sound[aria-pressed=false]:enabled').waitFor();
  assert.equal(await soundOpacity('.sound-wave'), '0');
  assert.equal(await soundOpacity('.sound-mute'), '1');
  assert.deepEqual(await hud.boundingBox(), initialHud, 'disabling sound keeps the control bar in place');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.mouse.move(200, 35);
  await page.mouse.move(315, 35);
  await page.waitForTimeout(280);
  const counts = () => page.evaluate(() => {
    const gl = document.querySelector('#water').getContext('webgl2');
    const p = gl.getParameter(gl.CURRENT_PROGRAM);
    return ['uDropCount', 'uRippleCount'].map(n => gl.getUniform(p, gl.getUniformLocation(p, n)));
  });
  assert.deepEqual(await counts(), [0, 0], 'sky does not create ripples');
  await page.mouse.move(300, 270);
  await page.mouse.move(305, 270);
  await page.waitForTimeout(300);
  assert.deepEqual(await counts(), [1, 0], 'short stroke creates one drop');
  await page.mouse.move(460, 275, { steps: 8 });
  await page.waitForFunction(() => {
    const gl = document.querySelector('#water').getContext('webgl2');
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    return gl.getUniform(program, gl.getUniformLocation(program, 'uRippleCount')) > 0;
  });
  if (devUrl) {
    const result = await page.evaluate(async () => {
      const { createFishSchool } = await import('/src/scene/fish.ts');
      const calm = createFishSchool();
      const startled = createFishSchool();
      // Startle at a deep fish near the back of the school, with others outside the radius.
      const initial = calm.update(0);
      const hit = { x: initial[0] * 0.96, z: initial[1] * 0.96 };
      startled.update(0);
      startled.startle(hit, hit, 0.6, 0);
      const displacements = t => {
        const a = calm.update(t);
        const b = startled.update(t);
        return Array.from({ length: 6 }, (_, i) => Math.hypot(a[4 * i] - b[4 * i], a[4 * i + 1] - b[4 * i + 1]));
      };
      return [displacements(0.3), displacements(8)];
    });
    assert.ok(result[0][0] > 0.05, 'nearby fish reacts immediately');
    assert.equal(result[0][5], 0, 'far fish is unaffected');
    assert.ok(result[1][0] > result[0][0], 'affected fish does not return to its old path');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 568 });
  const lake = page.locator('#water');
  const mountain = page.locator('#mountain');
  const sceneToggle = page.getByRole('button', { name: '切换场景' });
  const mountainModule = /\/(?:src\/render\/mountain\.ts|assets\/mountain-[^/]+\.js)(?:\?.*)?$/;
  const rainModule = /\/(?:src\/(?:render|audio)\/rain\.ts|assets\/rain-[^/]+\.js)(?:\?.*)?$/;
  const rainStone = /\/assets\/rain-stone(?:-[^/]+)?\.webp(?:\?.*)?$/;
  assert.deepEqual((await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name)))
    .filter(url => mountainModule.test(url) || rainModule.test(url) || rainStone.test(url)),
  [], 'default lake does not load other scenes or their materials');
  await choose('sunset');
  let releaseMountain;
  const mountainGate = new Promise(resolve => { releaseMountain = resolve; });
  await page.route(mountainModule, async route => {
    await mountainGate;
    await route.continue();
  });
  await sceneToggle.click();
  try {
    await page.getByRole('button', { name: '日照金山' }).click();
    await page.locator('#scene-status').waitFor();
    assert.equal(await lake.isVisible(), true, 'lake remains visible while the mountain loads');
  } finally {
    releaseMountain();
  }
  await mountain.waitFor();
  assert.equal(await lake.isVisible(), false);
  assert.equal(await sound.isVisible(), false, 'mountain has no lake audio control');
  assert.equal(await option('day').isChecked(), true, 'mountain starts in morning light');
  const terrainSamples = async () => {
    await page.waitForFunction(() => window.mountainSamples?.length);
    const { mountainSamples, mountainError } = await page.evaluate(() => ({
      mountainSamples: window.mountainSamples,
      mountainError: window.mountainError
    }));
    assert.equal(mountainError, 0, 'terrain draws without a WebGL error');
    return mountainSamples;
  };
  const dayPixels = await terrainSamples();
  const skyAtBottom = await page.evaluate(() => [...window.mountainSkyAtBottom]);
  const daySkyBrightness = await page.evaluate(() => window.mountainSkyBrightness);
  assert.notDeepEqual(dayPixels[4], skyAtBottom, 'portrait terrain covers the foreground to the bottom');
  assert.ok(dayPixels.some(([r, , b]) => r > b + 20), 'morning lights part of the mountain gold');
  assert.ok(dayPixels.some(([r, , b]) => b > r + 20), 'morning leaves part of the scene cool');
  await choose('sunset');
  const sunsetPixels = await terrainSamples();
  assert.notDeepEqual(sunsetPixels, dayPixels);
  await choose('night');
  const nightPixels = await terrainSamples();
  assert.notDeepEqual(nightPixels, sunsetPixels);
  const nightSkyBrightness = await page.evaluate(() => window.mountainSkyBrightness);
  assert.ok(nightSkyBrightness < daySkyBrightness - 25, 'night sky is noticeably dimmer than sunrise');

  let releaseStone;
  const stoneGate = new Promise(resolve => { releaseStone = resolve; });
  await page.route(rainStone, async route => {
    await stoneGate;
    await route.continue();
  });
  try {
    await sceneToggle.click();
    const stoneRequest = page.waitForRequest(rainStone);
    await page.getByRole('button', { name: '雨窗', exact: true }).click();
    await stoneRequest;
    assert.equal(await mountain.isVisible(), true, 'mountain stays visible while the rain paving material loads');
    assert.equal(await page.locator('#scene-status').isVisible(), true, 'loading status covers the paving download');
  } finally {
    releaseStone();
  }
  const rain = page.locator('#rain');
  await rain.waitFor();
  assert.equal(await mountain.isVisible(), false);
  assert.equal(await page.locator('#rain-tuning').count(), 0, 'rain tuning is not mounted, even with ?tuning=1');
  assert.equal(await tuning.isVisible(), false, 'lake tuning is hidden over rain');
  assert.equal(await page.locator('#lighting').isVisible(), false, 'rain stays at one light level');
  assert.equal(await sceneToggle.evaluate(button => button === document.activeElement), true, 'selection restores picker focus');
  const { lamp, sky } = await rain.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const sample = (x, y) => [...ctx.getImageData(canvas.width * x, canvas.height * y, 1, 1).data];
    return { lamp: sample(.64, .36), sky: sample(.42, .25) };
  });
  assert.ok(lamp[0] > sky[0] + 85 && lamp[0] > lamp[2] + 30, 'warm lamp reads against the dark street');
  assert.ok(sky[2] > sky[0] + 16, 'street backdrop stays cool');
  const rainFrame = () => rain.evaluate(canvas => canvas.toDataURL());
  const stillFrame = await rainFrame();
  await page.waitForTimeout(200);
  assert.equal(await rainFrame(), stillFrame, 'reduced motion freezes raindrops');
  const startingDrops = await page.evaluate(() => {
    const { wet, dew, drops } = window.rainLayer;
    const mask = wet.getContext('2d').getImageData(0, 0, wet.width, wet.height).data;
    window.firstTrails = [];
    for (let i = 3; i < mask.length; i += 4) if (mask[i] > 170) window.firstTrails.push(i);
    window.firstDew = dew.getContext('2d').getImageData(0, 0, dew.width, dew.height).data;
    return [...drops].sort((a, b) => a.width - b.width);
  });
  assert.ok(startingDrops.at(-1).width - startingDrops[0].width >= 5, 'initial raindrops vary in size');
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  const rainMotion = async reducedMotion => {
    await page.evaluate(() => {
      const query = matchMedia('(prefers-reduced-motion: reduce)');
      window.rainMotionChanged = new Promise(resolve => query.addEventListener('change', () => resolve(), { once: true }));
    });
    await page.emulateMedia({ reducedMotion });
    await page.evaluate(() => window.rainMotionChanged);
  };
  await rainMotion('no-preference');
  await page.clock.runFor(450);
  const { drops: after, dewMoved, trailCount } = await page.evaluate(() => {
    const { dew, drops } = window.rainLayer;
    const pixels = dew.getContext('2d').getImageData(0, 0, dew.width, dew.height).data;
    let dewMoved = 0;
    for (let i = 3; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - window.firstDew[i]) > 50) dewMoved++;
    }
    return { drops, dewMoved, trailCount: window.firstTrails.length };
  });
  assert.ok(trailCount > 25, 'wet trails open through the fog');
  assert.ok(dewMoved > 150, 'the scattered small drops move too');
  const traveled = start => after.reduce((nearest, drop) =>
    Math.abs(drop.x - start.x) < Math.abs(nearest.x - start.x) ? drop : nearest).y - start.y;
  const lightTravel = traveled(startingDrops[0]);
  const heavyTravel = traveled(startingDrops.at(-1));
  assert.ok(lightTravel > 1 && heavyTravel > lightTravel * 1.6, `drop speed contrast: small ${lightTravel}, large ${heavyTravel}`);
  await page.clock.runFor(6350);
  await rainMotion('reduce');
  const { fogged, merged } = await page.evaluate(() => {
    const { wet } = window.rainLayer;
    const mask = wet.getContext('2d').getImageData(0, 0, wet.width, wet.height).data;
    const fogged = window.firstTrails.filter(i => mask[i] < 30).length / window.firstTrails.length;
    const merged = window.rainHistory.some((frame, i, history) => frame.some(drop => {
      const next = history[i + 1]?.filter(other => Math.abs(other.x - drop.x) < 6
        && other.y >= drop.y - 1 && other.y < drop.y + 13)
        .sort((a, b) => Math.hypot(a.x - drop.x, a.y - drop.y) - Math.hypot(b.x - drop.x, b.y - drop.y))[0];
      return next?.width >= drop.width + 2;
    }));
    return { fogged, merged };
  });
  assert.ok(fogged > .90, `the clear trails fog over after the drops pass (${fogged})`);
  assert.ok(merged, 'existing drops grow when they merge');

  const wipeSample = (y, x = 205) => rain.evaluate((canvas, { x, y }) => {
    const { wet, dew } = window.rainLayer;
    const patch = layer => layer.getContext('2d').getImageData(85, y - 10, 155, 20).data;
    const countAlpha = (data, threshold) => {
      let count = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > threshold) count++;
      return count;
    };
    return {
      clarity: countAlpha(patch(wet), 225),
      drops: countAlpha(patch(dew), 45),
      red: canvas.getContext('2d').getImageData(x, y, 1, 1).data[0]
    };
  }, { x, y });
  const beforeWipe = await wipeSample(204);
  const beforeHover = await rainFrame();
  await page.mouse.move(65, 204);
  await page.mouse.move(254, 204);
  assert.equal(await rainFrame(), beforeHover, 'hovering does not wipe the glass');
  await page.mouse.down();
  await page.mouse.move(65, 204);
  await page.mouse.up();
  const wiped = await wipeSample(204);
  assert.ok(wiped.clarity > 2900 && wiped.red > beforeWipe.red + 30, 'dragging reveals the lamp along the full stroke');
  assert.ok(beforeWipe.drops > 20 && wiped.drops < beforeWipe.drops * .1, 'wiping clears water beads from the same stroke');
  const { globes, frame } = await rain.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const green = (x, y) => ctx.getImageData(x, y, 1, 1).data[1];
    return { globes: [green(205, 204), green(191, 212), green(218, 212)], frame: green(205, 222) };
  });
  assert.ok(globes.every(light => light > 200 && light > frame + 100),
    `wiping reveals three lit glass globes above the dark metal frame (${globes.join(', ')} vs ${frame})`);
  const afterWipe = await rainFrame();
  await page.mouse.move(65, 328);
  assert.equal(await rainFrame(), afterWipe, 'releasing stops wiping and reduced motion keeps the wipe still');
  await rainMotion('no-preference');
  await page.clock.runFor(9500);
  await rainMotion('reduce');
  const refogged = await wipeSample(204);
  assert.ok(refogged.clarity < wiped.clarity * .15, `a wiped patch slowly fogs over (${refogged.clarity} of ${wiped.clarity})`);

  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 65, y: 328 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 254, y: 328 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.ok((await wipeSample(328)).clarity > 2900, 'a single-finger swipe wipes the glass');
    const { revealed, fogged } = await rain.evaluate(canvas => {
      const facadeEdges = layer => {
        const { data, width } = layer.getContext('2d').getImageData(68, 318, 44, 20);
        let edges = 0;
        for (let i = 4; i < data.length; i += 4) {
          if (i % (4 * width) !== 0 && Math.abs(data[i + 1] - data[i - 3]) > 8) edges++;
        }
        return edges;
      };
      return { revealed: facadeEdges(canvas), fogged: facadeEdges(window.rainFog) };
    });
    assert.ok(revealed > 45 && revealed > fogged * 3, `wiping reveals sharp facade details beyond the lamp (${revealed} vs ${fogged})`);
    const bookshop = await rain.evaluate(canvas => {
      const patch = layer => {
        const { data, width } = layer.getContext('2d').getImageData(228, 318, 11, 20);
        let warmth = 0;
        let edges = 0;
        for (let i = 0; i < data.length; i += 4) {
          warmth += data[i] - data[i + 2];
          if (i % (4 * width) !== 0 && Math.abs(data[i + 1] - data[i - 3]) > 12) edges++;
        }
        return { warmth: warmth / (data.length / 4), edges };
      };
      return { clear: patch(canvas), fog: patch(window.rainFog) };
    });
    assert.ok(bookshop.clear.warmth > bookshop.fog.warmth + 20
      && bookshop.clear.edges > Math.max(50, bookshop.fog.edges * 3),
    `wiping reveals the bookshop's warm, detailed display (${JSON.stringify(bookshop)})`);
  } finally {
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await touch.detach();
  }

  const streetWarmth = () => rain.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const warmth = x => {
      const { data } = ctx.getImageData(x, 491, 24, 14);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] - data[i + 2];
      return sum / (data.length / 4);
    };
    return { reflection: warmth(193), paving: warmth(133) };
  });
  const foggedRoad = await streetWarmth();
  await page.mouse.move(80, 498);
  await page.mouse.down();
  await page.mouse.move(254, 498);
  await page.mouse.up();
  const wipedRoad = await streetWarmth();
  assert.ok(wipedRoad.reflection > foggedRoad.reflection + 12 && wipedRoad.reflection > wipedRoad.paving + 35,
    `wiping reveals amber lamp light confined to a puddle (${JSON.stringify({ foggedRoad, wipedRoad })})`);

  await page.mouse.move(151, 420);
  await page.mouse.down();
  await page.mouse.move(254, 420);
  await page.mouse.up();
  const { gutter, paving } = await rain.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const warmth = x => {
      const { data } = ctx.getImageData(x, 414, 7, 13);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] - data[i + 2];
      return sum / (data.length / 4);
    };
    return { gutter: warmth(233), paving: warmth(155) };
  });
  assert.ok(gutter > 12 && gutter > paving + 30,
    `the bookshop reflection stays in the curbside puddle (${gutter} vs ${paving})`);

  await page.mouse.move(145, 354);
  await page.mouse.down();
  await page.mouse.move(191, 354);
  await page.mouse.up();
  await page.mouse.move(125, 458);
  await page.mouse.down();
  await page.mouse.move(215, 458);
  await page.mouse.up();
  const pavingDetail = (x, y, w, h) => rain.evaluate((canvas, { x, y, w, h }) => {
    const { data } = canvas.getContext('2d').getImageData(x, y, w, h);
    const green = (col, row) => data[(row * w + col) * 4 + 1];
    let rows = 0, across = 0, grain = 0;
    const tones = [];
    for (let row = 1; row < h - 1; row++) {
      for (let col = 1; col < w - 1; col++) {
        const tone = green(col, row);
        const deltas = [green(col - 1, row), green(col, row - 1), green(col + 1, row), green(col, row + 1)]
          .map(neighbor => tone - neighbor);
        tones.push(tone);
        if (Math.abs(deltas[0]) >= 5) across++;
        if (Math.abs(deltas[1]) >= 5) rows++;
        if (deltas.every(delta => Math.abs(delta) < 8) && Math.abs(deltas.reduce((a, b) => a + b)) >= 7) grain++;
      }
    }
    tones.sort((a, b) => a - b);
    const contrast = tones[Math.floor(tones.length * .84)] - tones[Math.floor(tones.length * .12)];
    return { rows, across, grain, contrast };
  }, { x, y, w, h });
  const distant = await pavingDetail(155, 345, 24, 17);
  const near = await pavingDetail(152, 447, 39, 23);
  assert.ok(distant.rows > 35 && distant.across > 15 && near.contrast > distant.contrast * 2,
    `distant paving stays visible but softer than foreground stone (${JSON.stringify({ distant, near })})`);
  assert.ok(near.contrast > 19 && near.grain > 45,
    `wiping reveals dark recessed joints and small variations away from hard edges (${JSON.stringify(near)})`);

  const audioBeforeRain = await page.evaluate(() => window.startedAudioBuffers);
  assert.equal(await sound.getAttribute('aria-pressed'), 'false', 'entering rain does not start audio');
  await sound.click();
  await page.locator('#sound[aria-pressed=true]:enabled').waitFor();
  assert.equal(await page.evaluate(() => window.startedAudioBuffers), audioBeforeRain + 1, 'rain plays a separate audio loop');

  await sceneToggle.click();
  await page.getByRole('button', { name: '宁静湖面' }).click();
  await lake.waitFor();
  if (devUrl) assert.equal(await tuning.isVisible(), true, 'lake tuning remains available on returning to the lake');
  assert.equal(await option('sunset').isChecked(), true, 'returning restores the previous lake light');
  await page.locator('#sound[aria-pressed=true]:enabled').waitFor();
  assert.equal(await page.evaluate(() => window.startedAudioBuffers), audioBeforeRain + 1, 'switching back reuses the lake audio');
  await sound.click();
  await page.locator('#sound[aria-pressed=false]:enabled').waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(hashes, JSON.parse(await readFile('tests/baseline/sha256.json', 'utf8')), 'same-browser reference frames');
  await page.close();

  const writingContext = await browser.newContext({ viewport: { width: 960, height: 820 }, hasTouch: true, reducedMotion: 'reduce' });
  const writing = await writingContext.newPage();
  const writingErrors = [];
  writing.on('pageerror', error => writingErrors.push(error.message));
  await writing.goto(appUrl);
  const desk = writing.locator('#writing-desk');
  const editor = writing.getByRole('textbox', { name: '随笔正文' });
  assert.equal(await desk.isVisible(), false, 'a first visit still starts in scenery');
  await writing.getByRole('button', { name: '随笔', exact: true }).click();
  const first = '雨停之前\n想到哪里，就写一点。';
  await editor.fill(first);
  const writingFonts = await editor.evaluate(async field => {
    const font = getComputedStyle(field);
    const faces = await document.fonts.load(`${font.fontSize} ${font.fontFamily}`, field.value);
    return faces.map(face => face.family.replace(/["']/g, ''));
  });
  assert.ok(writingFonts.includes('LXGW WenKai Screen'), 'the editor loads the self-hosted Chinese writing font');
  await editor.press('Home');
  const caret = await editor.evaluate(input => input.selectionStart);
  await writing.reload();
  await editor.waitFor();
  assert.equal(await editor.inputValue(), first, 'reload restores the active essay');
  assert.equal(await editor.evaluate(input => input.selectionStart), caret, 'reload restores the caret');

  const centerDesk = writing.getByRole('button', { name: '随笔窗居中' });
  const collapseDesk = writing.getByRole('button', { name: '收起随笔' });
  const heading = desk.getByRole('heading', { name: '随笔', exact: true });
  const original = await desk.boundingBox();
  const grip = await heading.boundingBox();
  await writing.mouse.move(grip.x + 10, grip.y + 10);
  await writing.mouse.down();
  await writing.mouse.move(grip.x + 110, grip.y - 35, { steps: 4 });
  await writing.mouse.up();
  const moved = await desk.boundingBox();
  assert.ok(moved.x > original.x + 98 && moved.y < original.y - 43, 'dragging the header moves the desk');
  const textBox = await editor.boundingBox();
  await writing.mouse.move(textBox.x + 3, textBox.y + 48);
  await writing.mouse.down();
  await writing.mouse.move(textBox.x + 90, textBox.y + 48, { steps: 4 });
  await writing.mouse.up();
  assert.ok(await editor.evaluate(input => input.selectionEnd > input.selectionStart), 'dragging the text still selects it');
  assert.deepEqual(await desk.boundingBox(), moved, 'editing does not move the desk');
  await centerDesk.press('ArrowLeft');
  assert.equal((await desk.boundingBox()).x, moved.x - 24, 'the desk can also be moved with the keyboard');
  await centerDesk.press('Enter');
  assert.deepEqual(await desk.boundingBox(), original, 'the center button restores the default layout');

  const checkDeskBounds = () => writing.waitForFunction(() => {
    const box = document.getElementById('writing-desk').getBoundingClientRect();
    const sceneEntry = document.querySelector('.scene-entry');
    const bottom = sceneEntry.getClientRects().length ? sceneEntry.getBoundingClientRect().top : innerHeight;
    return box.width > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= bottom;
  }, undefined, { timeout: 2000 });
  await writing.setViewportSize({ width: 390, height: 844 });
  const touchPosition = await heading.boundingBox();
  const portrait = await desk.boundingBox();
  const deskTouch = await writing.context().newCDPSession(writing);
  await deskTouch.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: touchPosition.x + 12, y: touchPosition.y + 12 }],
  });
  await deskTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 2, y: 2 }] });
  await deskTouch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.ok((await desk.boundingBox()).y < portrait.y - 40, 'a one-finger drag moves the desk');
  await checkDeskBounds();
  await writing.setViewportSize({ width: 320, height: 430 });
  await checkDeskBounds();
  await editor.press('Home');
  const beforeCollapse = await editor.evaluate(input => input.selectionStart);
  await collapseDesk.tap();
  assert.equal(await desk.isVisible(), false, 'the title bar can collapse the desk on a narrow phone');
  const reopenDesk = writing.getByRole('button', { name: '随笔', exact: true });
  assert.equal(await reopenDesk.evaluate(button => button === document.activeElement), true, 'focus returns to the reopen button');
  await reopenDesk.press('Enter');
  assert.equal(await editor.inputValue(), first, 'collapsing does not discard the current essay');
  assert.equal(await editor.evaluate(input => input.selectionStart), beforeCollapse, 'reopening restores the caret');
  await writing.setViewportSize({ width: 390, height: 844 });
  await centerDesk.tap();

  await writing.getByRole('button', { name: '新建' }).click();
  assert.equal(await editor.inputValue(), '', 'new essay does not replace the first');
  await editor.fill('另一篇\n仍有两行。');
  await writing.getByRole('button', { name: '篇目' }).click();
  await writing.getByRole('button', { name: '雨停之前' }).click();
  assert.equal(await editor.inputValue(), first);
  const download = writing.waitForEvent('download');
  await writing.getByRole('button', { name: '导出' }).click();
  const file = await download;
  assert.equal(await readFile(await file.path(), 'utf8'), first, 'export downloads the complete current essay');

  await writing.setViewportSize({ width: 320, height: 480 });
  const narrowPlan = writing.getByRole('button', { name: '闭门' });
  await narrowPlan.tap();
  const startFullscreen = writing.getByRole('button', { name: '开始全屏' });
  assert.equal(await startFullscreen.isVisible(), true);
  const compactLayout = await desk.evaluate(panel => {
    const text = panel.querySelector('textarea');
    const css = getComputedStyle(text);
    const remaining = text.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
    const footer = panel.querySelector('footer');
    return {
      lines: remaining / parseFloat(css.lineHeight),
      footerInside: footer.getBoundingClientRect().bottom <= panel.getBoundingClientRect().bottom,
    };
  });
  assert.ok(compactLayout.lines >= 2 && compactLayout.footerInside,
    'duration settings at 320×480 leave two lines of writing and the footer visible');
  await startFullscreen.press('Escape');
  await writing.setViewportSize({ width: 390, height: 844 });

  const begin = async () => {
    await writing.getByRole('button', { name: '闭门' }).click();
    await writing.getByLabel('这一轮写多久').selectOption('5');
    await writing.getByRole('button', { name: '开始全屏' }).click();
    await writing.getByRole('button', { name: '结束本轮' }).waitFor();
  };
  await begin();
  assert.equal(await collapseDesk.isVisible(), false, 'fullscreen retains the explicit end-round control instead of collapse');
  for (let i = 0; i < 10; i++) await centerDesk.press('ArrowDown');
  await checkDeskBounds();
  await writing.evaluate(() => window.dispatchEvent(new Event('blur')));
  await writing.waitForFunction(() => !document.fullscreenElement);
  await checkDeskBounds();
  assert.match(await writing.locator('#writing-status').textContent(), /提前结束/);
  assert.equal(await editor.inputValue(), first, 'switching away ends the round, not the essay');

  await writing.clock.install();
  await begin();
  await writing.clock.fastForward(5 * 60_000 + 100);
  await writing.getByRole('button', { name: '退出全屏' }).waitFor();
  assert.equal(await writing.evaluate(() => Boolean(document.fullscreenElement)), true, 'completion does not exit fullscreen');
  await writing.getByRole('button', { name: '退出全屏' }).click();
  await writing.waitForFunction(() => !document.fullscreenElement);
  assert.match(await writing.locator('#writing-status').textContent(), /本轮完成/);
  await writing.getByRole('button', { name: '观景', exact: true }).click();
  assert.equal(await desk.isVisible(), false, 'returning to scenery restores the standalone scene');

  await writing.emulateMedia({ reducedMotion: 'no-preference' });
  const sampleTransition = id => desk.evaluate((panel, buttonId) => {
    document.getElementById(buttonId).click();
    const animations = panel.getAnimations();
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = Number(animation.effect.getTiming().duration) / 2;
    }
    const { display, opacity, transform } = getComputedStyle(panel);
    for (const animation of animations) animation.finish();
    return {
      midVisible: display !== 'none' && Number(opacity) > 0 && Number(opacity) < 1,
      midScale: new DOMMatrixReadOnly(transform).a,
      inert: panel.inert,
      endDisplay: getComputedStyle(panel).display,
    };
  }, id);
  const opening = await sampleTransition('writing-toggle');
  assert.ok(opening.midVisible && opening.midScale < 1 && opening.endDisplay !== 'none' && !opening.inert,
    'opening expands the partially visible desk and leaves it usable');
  const closing = await sampleTransition('writing-collapse');
  assert.ok(closing.midVisible && closing.midScale < 1 && closing.endDisplay === 'none' && closing.inert,
    'closing shrinks the still-visible desk without leaving its controls interactive');

  assert.deepEqual(writingErrors, []);
  await writingContext.close();

  const recoveryContext = await browser.newContext({
    viewport: { width: 320, height: 480 }, hasTouch: true, reducedMotion: 'reduce',
  });
  const draftTab = await recoveryContext.newPage();
  draftTab.on('pageerror', error => writingErrors.push(error.message));
  await draftTab.goto(appUrl);
  const draftEditor = draftTab.getByRole('textbox', { name: '随笔正文' });
  await draftTab.getByRole('button', { name: '随笔', exact: true }).tap();
  await draftEditor.fill('不需要导出的原稿\n仍有两行。');
  await draftTab.getByRole('button', { name: '新建' }).tap();
  const savedDraft = '原稿第二篇';
  await draftEditor.fill(savedDraft);
  const planToggle = draftTab.getByRole('button', { name: '闭门' });
  const duration = draftTab.getByLabel('这一轮写多久');
  await planToggle.tap();
  await duration.selectOption('30');

  const otherTab = await recoveryContext.newPage();
  otherTab.on('pageerror', error => writingErrors.push(error.message));
  await otherTab.goto(appUrl);
  await otherTab.getByRole('button', { name: '静景' }).click();
  const saveStatus = draftTab.locator('#writing-save-status');
  const regularStatus = draftTab.locator('#writing-status');
  const activeRecovery = draftTab.locator('#writing-recovery');
  assert.equal(await activeRecovery.isVisible(), false, 'the other tab can change view settings without a save conflict');
  const storedInOtherTab = '另一标签页已保存的版本';
  await otherTab.getByRole('textbox', { name: '随笔正文' }).fill(storedInOtherTab);
  await saveStatus.filter({ hasText: '本页暂停保存' }).waitFor();
  assert.equal(await draftEditor.inputValue(), savedDraft, 'the warning appears before typing and leaves the current document intact');
  assert.equal(await regularStatus.isVisible(), false, 'the normal save caption is replaced by the recovery state');
  assert.equal(await planToggle.getAttribute('aria-expanded'), 'false', 'recovery closes the compact timer setup');
  assert.equal(await planToggle.getAttribute('aria-disabled'), 'true');
  await planToggle.press('Enter');
  assert.equal(await duration.isVisible(), false, 'the compact timer cannot crowd out active recovery');
  await draftTab.setViewportSize({ width: 960, height: 820 });
  await draftTab.locator('#writing-start:not([aria-disabled])').waitFor();
  await planToggle.click();
  assert.equal(await duration.inputValue(), '30', 'temporarily closing the timer keeps the selected duration');
  await draftTab.setViewportSize({ width: 320, height: 480 });
  await duration.waitFor({ state: 'hidden' });

  const changedDraft = '未保存的改动\n保留这段内容。\n';
  await draftEditor.fill(changedDraft);
  assert.match(await saveStatus.textContent(), /未保存：另一标签页/);
  await draftTab.getByRole('button', { name: '新建' }).tap();
  const addedDraft = '未保存的新篇\n这是另一段内容。';
  await draftEditor.fill(addedDraft);
  const exportRecovery = draftTab.getByRole('button', { name: '导出未保存稿' });
  for (const height of [480, 430]) {
    await draftTab.setViewportSize({ width: 320, height });
    const layout = await draftTab.locator('#writing-desk').evaluate(panel => {
      const text = panel.querySelector('textarea');
      const css = getComputedStyle(text);
      const remaining = text.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
      const action = panel.querySelector('#writing-export-drafts').getBoundingClientRect();
      const frame = panel.getBoundingClientRect();
      return {
        lines: remaining / parseFloat(css.lineHeight),
        exportInside: action.width >= 44 && action.height >= 44
          && action.left >= frame.left && action.right <= frame.right && action.top >= frame.top && action.bottom <= frame.bottom,
        footerInside: panel.querySelector('footer').getBoundingClientRect().bottom <= frame.bottom,
        scrollTop: panel.scrollTop,
      };
    });
    assert.ok(layout.lines >= 2 && layout.exportInside && layout.footerInside && layout.scrollTop === 0,
      `recovery at 320×${height} keeps two lines, the export and the footer visible without scrolling (${JSON.stringify(layout)})`);
  }
  const draftDownload = draftTab.waitForEvent('download');
  await exportRecovery.tap();
  const backup = await readFile(await (await draftDownload).path(), 'utf8');
  assert.ok(backup.includes(changedDraft) && backup.includes(addedDraft), 'one download includes both unsaved drafts verbatim');
  assert.ok(!backup.includes('仍有两行。') && !backup.includes(storedInOtherTab), 'the backup excludes unchanged or other-tab text');
  assert.match(await saveStatus.textContent(), /已发起下载。确认文件后再刷新或关闭/);
  const leavePrevented = await draftTab.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.ok(leavePrevented, 'the tab requests a leave warning while it still has unsaved text');
  await draftEditor.fill(`${addedDraft}\n导出后新增的内容。`);
  assert.match(await saveStatus.textContent(), /离开前请先导出/, 'typing after export restores the unsaved warning');
  await otherTab.reload();
  assert.equal(await otherTab.getByRole('textbox', { name: '随笔正文' }).inputValue(), storedInOtherTab,
    'the stale tab never overwrites the saved version');
  await recoveryContext.close();

  assert.deepEqual(writingErrors, []);
  console.log('Lake references, scene interactions, audio, and writing persistence, drag, motion, export and fullscreen passed.');
} finally {
  await browser?.close();
  server.close();
}
