import { setSceneMotionPaused } from '../scene/picker';
import './desk.css';

type Note = { id: string; text: string; start: number; end: number; scroll: number };
type Result = 'idle' | 'writing' | 'done' | 'left' | 'interrupted';
type Desk = { notes: Note[]; current: string; open: boolean; still: boolean; result: Result };

const key = 'nagi.writing.v1';
const messages: Record<Result, string> = {
  idle: '只保存在此浏览器',
  writing: '闭门中',
  done: '本轮完成，可以继续写',
  left: '本轮提前结束',
  interrupted: '上轮意外中断'
};
const node = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#writing-${id}`)!;
const desk = node('desk');
const header = node('header');
const center = node<HTMLButtonElement>('center');
const toggle = node<HTMLButtonElement>('toggle');
const editor = node<HTMLTextAreaElement>('text');
const library = node('library');
const list = node('list');
const notes = node<HTMLButtonElement>('notes');
const plan = node<HTMLFormElement>('plan');
const startButton = node<HTMLButtonElement>('start');
const finishButton = node<HTMLButtonElement>('finish');
const submit = plan.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const still = node<HTMLButtonElement>('still');
const status = node('status');
const warning = node('warning');
const recovery = node('recovery');
const saveStatus = node('save-status');
const exportDrafts = node<HTMLButtonElement>('export-drafts');
const durations = [5, 15, 30];
const compactDesk = window.matchMedia('(max-width: 32rem), (max-height: 36rem)');

const position = { x: 0, y: 0 };
let drag: { pointer: number; anchorX: number; anchorY: number } | undefined;

function moveDesk(x: number, y: number) {
  if (desk.hidden) return;
  const { clientWidth, clientHeight } = document.documentElement;
  const { left, top, bottom } = getComputedStyle(desk);
  const edge = parseFloat(left);
  const clampOffset = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
  position.x = clampOffset(x, edge - desk.offsetLeft, clientWidth - edge - desk.offsetLeft - desk.offsetWidth);
  position.y = clampOffset(y, Math.min(edge, parseFloat(top)) - desk.offsetTop,
    clientHeight - parseFloat(bottom) - desk.offsetTop - desk.offsetHeight);
  desk.style.translate = `${position.x}px ${position.y}px`;
}

const fitDesk = () => moveDesk(position.x, position.y);

header.addEventListener('pointerdown', event => {
  if (drag || !event.isPrimary || event.button !== 0
    || !(event.target instanceof Element) || event.target.closest('button')) return;
  event.preventDefault();
  drag = { pointer: event.pointerId, anchorX: event.clientX - position.x, anchorY: event.clientY - position.y };
  header.setPointerCapture(event.pointerId);
  desk.setAttribute('data-dragging', '');
});
header.addEventListener('pointermove', event => {
  if (drag?.pointer === event.pointerId) moveDesk(event.clientX - drag.anchorX, event.clientY - drag.anchorY);
});
const finishDrag = (event: PointerEvent) => {
  if (drag?.pointer !== event.pointerId) return;
  drag = undefined;
  desk.removeAttribute('data-dragging');
};
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  header.addEventListener(event, finishDrag);
}
center.addEventListener('click', () => moveDesk(0, 0));
center.addEventListener('keydown', event => {
  const x = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
  const y = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
  if (!x && !y) return;
  event.preventDefault();
  moveDesk(position.x + x * 24, position.y + y * 24);
});
window.addEventListener('resize', fitDesk);
const layout = new ResizeObserver(fitDesk);
layout.observe(desk);
layout.observe(document.querySelector('.scene-entry')!);

const newNote = (): Note => ({
  id: crypto.getRandomValues(new Uint32Array(2)).join('-'), text: '', start: 0, end: 0, scroll: 0
});

function isNote(value: unknown): value is Note {
  return typeof value === 'object' && value !== null
    && 'id' in value && typeof value.id === 'string'
    && 'text' in value && typeof value.text === 'string'
    && 'start' in value && typeof value.start === 'number' && Number.isInteger(value.start) && value.start >= 0
    && 'end' in value && typeof value.end === 'number' && Number.isInteger(value.end) && value.end >= value.start
    && 'scroll' in value && typeof value.scroll === 'number' && Number.isFinite(value.scroll) && value.scroll >= 0;
}

function isDesk(value: unknown): value is Desk {
  return typeof value === 'object' && value !== null
    && 'current' in value && typeof value.current === 'string'
    && 'open' in value && typeof value.open === 'boolean'
    && 'still' in value && typeof value.still === 'boolean'
    && 'result' in value && typeof value.result === 'string' && Object.hasOwn(messages, value.result)
    && 'notes' in value && Array.isArray(value.notes) && value.notes.every(isNote)
    && value.notes.some(note => note.id === value.current);
}

let snapshot: string | null = null;
let saveIssue: 'unreadable' | 'conflict' | 'failed' | undefined;
let draftDownloadRequested = false;
const showWarning = (message = '') => {
  warning.textContent = message;
  warning.hidden = !message;
};

function parseDesk(serialized: string): Desk {
  const parsed: unknown = JSON.parse(serialized);
  if (!isDesk(parsed)) throw new Error('Invalid local writing data');
  return parsed;
}

function restoreDesk(): Desk {
  try {
    snapshot = localStorage.getItem(key);
    if (snapshot !== null) return parseDesk(snapshot);
  } catch {
    saveIssue = 'unreadable';
  }
  const first = newNote();
  return { notes: [first], current: first.id, open: false, still: false, result: 'idle' };
}

const data = restoreDesk();
const current = () => data.notes.find(note => note.id === data.current)!;
const noteTexts = () => new Map(data.notes.map(note => [note.id, note.text]));
let savedTexts = noteTexts();
const pendingDrafts = () => data.notes.filter(note => note.text !== (savedTexts.get(note.id) ?? ''));

function warnBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = '';
}

function showSaveStatus() {
  const pending = saveIssue !== undefined && pendingDrafts().length > 0;
  if (!pending) draftDownloadRequested = false;
  const cause = saveIssue === 'conflict' ? '另一标签页已更改随笔。'
    : saveIssue === 'unreadable' ? '无法读取本机随笔。'
    : saveIssue === 'failed' ? '本机保存失败。' : '';
  const message = pending
    ? draftDownloadRequested ? '未保存：已发起下载。确认文件后再刷新或关闭。' : `未保存：${cause}离开前请先导出。`
    : cause ? `${cause}${saveIssue === 'conflict' ? '本页暂停保存，刷新可载入新版。' : '新写的内容请先导出。'}` : '';
  recovery.hidden = !saveIssue;
  status.hidden = Boolean(saveIssue) && data.result === 'idle';
  if (saveStatus.textContent !== message) saveStatus.textContent = message;
  exportDrafts.hidden = !pending;
  syncPlanAvailability();
  if (pending) window.addEventListener('beforeunload', warnBeforeLeaving);
  else window.removeEventListener('beforeunload', warnBeforeLeaving);
}

function storageIsCurrent() {
  const latest = localStorage.getItem(key);
  if (latest === snapshot) return true;

  if (latest !== null) {
    try {
      const { notes: stored } = parseDesk(latest);
      const previous = snapshot === null ? null : parseDesk(snapshot).notes;
      // Other tabs can change the view and caret without editing the saved essays.
      const sameNotes = previous
        ? stored.length === previous.length && stored.every((note, i) => note.id === previous[i].id && note.text === previous[i].text)
        : stored.length === 1 && stored[0].text === '';
      if (sameNotes) {
        snapshot = latest;
        return true;
      }
    } catch {
      saveIssue = 'unreadable';
      return false;
    }
  }
  saveIssue = 'conflict';
  return false;
}

function checkSavedVersion() {
  if (saveIssue === 'conflict' || saveIssue === 'unreadable') return;
  try {
    if (storageIsCurrent()) return;
  } catch {
    saveIssue = 'failed';
  }
  showSaveStatus();
}

function save() {
  if (saveIssue === 'conflict' || saveIssue === 'unreadable') {
    showSaveStatus();
    return;
  }
  try {
    if (storageIsCurrent()) {
      const serialized = JSON.stringify(data);
      if (serialized === snapshot && !saveIssue) return;
      if (serialized !== snapshot) localStorage.setItem(key, serialized);
      snapshot = serialized;
      savedTexts = noteTexts();
      saveIssue = undefined;
      showWarning();
    }
  } catch {
    saveIssue = 'failed';
  }
  showSaveStatus();
}

function remember() {
  if (desk.hidden) return;
  const note = current();
  const { value, selectionStart, selectionEnd, scrollTop } = editor;
  if (note.text === value && note.start === selectionStart && note.end === selectionEnd && note.scroll === scrollTop) return;
  if (note.text !== value) draftDownloadRequested = false;
  Object.assign(note, { text: value, start: selectionStart, end: selectionEnd, scroll: Math.max(0, scrollTop) });
  save();
}

function restoreNote(focus: boolean) {
  const { text, start, end, scroll } = current();
  editor.value = text;
  if (focus) editor.focus({ preventScroll: true });
  editor.setSelectionRange(start, end);
  editor.scrollTop = scroll;
}

function setPlan(open: boolean) {
  plan.hidden = !open;
  startButton.setAttribute('aria-expanded', String(open));
}

function syncPlanAvailability() {
  const paused = Boolean(saveIssue) && compactDesk.matches;
  if (paused) {
    startButton.setAttribute('aria-disabled', 'true');
    startButton.setAttribute('aria-describedby', saveStatus.id);
    if (!plan.hidden) {
      const hadFocus = plan.contains(document.activeElement);
      setPlan(false);
      if (hadFocus) startButton.focus({ preventScroll: true });
    }
  } else {
    startButton.removeAttribute('aria-disabled');
    startButton.removeAttribute('aria-describedby');
  }
}

function setLibrary(open: boolean) {
  library.hidden = !open;
  notes.setAttribute('aria-expanded', String(open));
  if (!open) return;
  list.replaceChildren(...data.notes.map(note => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.note = note.id;
    button.textContent = noteTitle(note);
    if (note.id === data.current) button.setAttribute('aria-current', 'true');
    item.append(button);
    return item;
  }));
}

function noteTitle(note: Note) {
  return note.text.trim().split('\n', 1)[0].slice(0, 60).trim() || '未命名随笔';
}

function selectNote(note: Note) {
  data.current = note.id;
  setLibrary(false);
  setPlan(false);
  restoreNote(true);
  save();
}

function showDesk(open: boolean, focus = false) {
  remember();
  data.open = open;
  document.body.toggleAttribute('data-writing', open);
  desk.hidden = !open;
  desk.inert = !open;
  toggle.setAttribute('aria-expanded', String(open));
  toggle.querySelector('span')!.textContent = open ? '观景' : '随笔';
  setSceneMotionPaused(open && data.still);
  setLibrary(false);
  setPlan(false);
  if (open) {
    fitDesk();
    restoreNote(focus);
  }
}

function setDeskOpen(open: boolean) {
  desk.setAttribute('data-motion', '');
  showDesk(open, open);
  save();
  if (!open) toggle.focus({ preventScroll: true });
}

toggle.addEventListener('click', () => setDeskOpen(desk.hidden));
node('collapse').addEventListener('click', () => setDeskOpen(false));
notes.addEventListener('click', () => {
  setPlan(false);
  setLibrary(library.hidden);
});
list.addEventListener('click', event => {
  const { target } = event;
  if (!(target instanceof HTMLButtonElement)) return;
  const note = data.notes.find(note => note.id === target.dataset.note);
  if (note) {
    remember();
    selectNote(note);
  }
});
node('new').addEventListener('click', () => {
  remember();
  const blank = data.notes.find(note => !note.text);
  const note = blank ?? newNote();
  if (!blank) data.notes.unshift(note);
  selectNote(note);
});
still.addEventListener('click', () => {
  data.still = !data.still;
  still.setAttribute('aria-pressed', String(data.still));
  setSceneMotionPaused(data.still);
  save();
});
function downloadText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

node('export').addEventListener('click', () => {
  remember();
  const note = current();
  const filename = noteTitle(note).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '') || '随笔';
  downloadText(note.text, `${filename}.txt`);
});
exportDrafts.addEventListener('click', () => {
  remember();
  const drafts = pendingDrafts();
  if (!drafts.length) return;
  downloadText(drafts.map((note, i) => `第 ${i + 1} 篇：${noteTitle(note)}\n\n${note.text}`).join('\n\n---\n\n'),
    '未保存的随笔.txt');
  draftDownloadRequested = true;
  showSaveStatus();
});
for (const event of ['input', 'select', 'selectionchange', 'scroll', 'blur']) {
  editor.addEventListener(event, remember);
}

let timeout = 0;
let deadline: number | undefined;
let ownedFullscreen = false;

function updateResult(result: Result) {
  data.result = result;
  status.textContent = messages[result];
  status.hidden = Boolean(saveIssue) && result === 'idle';
  finishButton.textContent = result === 'writing' ? '结束本轮' : '退出全屏';
  save();
}

function endRound(result: Exclude<Result, 'writing' | 'idle'>) {
  if (deadline === undefined) return;
  const completed = result !== 'interrupted' && performance.now() >= deadline;
  deadline = undefined;
  window.clearTimeout(timeout);
  remember();
  updateResult(completed ? 'done' : result);
}

function fullscreenUi(active: boolean) {
  document.body.toggleAttribute('data-writing-fullscreen', active);
  finishButton.hidden = !active;
  fitDesk();
}

async function leaveFullscreen() {
  if (!ownedFullscreen || document.fullscreenElement !== document.documentElement) return;
  try {
    await document.exitFullscreen();
  } catch {
    showWarning('浏览器未能退出全屏，可按 Esc 退出。');
  }
}

startButton.addEventListener('click', () => {
  if (startButton.getAttribute('aria-disabled') === 'true') return;
  setLibrary(false);
  setPlan(plan.hidden);
  if (!plan.hidden) node('duration').focus();
});

desk.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || ownedFullscreen) return;
  if (!plan.hidden) {
    setPlan(false);
    startButton.focus();
  } else if (!library.hidden) {
    setLibrary(false);
    notes.focus();
  }
});

plan.addEventListener('submit', async event => {
  event.preventDefault();
  if (plan.hidden || submit.disabled || ownedFullscreen) return;
  const minutes = Number(node<HTMLSelectElement>('duration').value);
  if (!durations.includes(minutes)) {
    showWarning('请选择一个有效的闭门时长。');
    return;
  }
  if (!document.fullscreenEnabled || !document.documentElement.requestFullscreen) {
    showWarning('当前浏览器不支持网页全屏，可以继续普通写作。');
    return;
  }
  submit.disabled = true;
  try {
    await document.documentElement.requestFullscreen();
  } catch {
    showWarning('浏览器未允许进入全屏。可以重试，或继续普通写作。');
    return;
  } finally {
    submit.disabled = false;
  }
  if (document.fullscreenElement !== document.documentElement) {
    showWarning('未进入全屏，本轮没有开始。');
    return;
  }
  ownedFullscreen = true;
  if (desk.hidden || document.hidden) {
    void leaveFullscreen();
    return;
  }
  deadline = performance.now() + minutes * 60_000;
  setPlan(false);
  fullscreenUi(true);
  updateResult('writing');
  editor.focus({ preventScroll: true });
  timeout = window.setTimeout(() => endRound('done'), minutes * 60_000);
});

finishButton.addEventListener('click', () => {
  endRound('left');
  void leaveFullscreen();
});
document.addEventListener('fullscreenchange', () => {
  if (!ownedFullscreen || document.fullscreenElement === document.documentElement) return;
  ownedFullscreen = false;
  endRound('left');
  fullscreenUi(false);
  if (document.hasFocus() && document.activeElement === document.body) editor.focus({ preventScroll: true });
});
const switchedAway = () => {
  if (deadline === undefined) return;
  endRound('left');
  void leaveFullscreen();
};
window.addEventListener('blur', switchedAway);
window.addEventListener('storage', event => {
  if ((event.key === key || event.key === null) && event.storageArea === localStorage) checkSavedVersion();
});
window.addEventListener('focus', checkSavedVersion);
window.addEventListener('pageshow', checkSavedVersion);
compactDesk.addEventListener('change', syncPlanAvailability);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) switchedAway();
  else checkSavedVersion();
});
window.addEventListener('pagehide', () => {
  remember();
  endRound('interrupted');
});

still.setAttribute('aria-pressed', String(data.still));
if (data.result === 'writing') updateResult('interrupted');
else status.textContent = messages[data.result];
showDesk(data.open);
showSaveStatus();
