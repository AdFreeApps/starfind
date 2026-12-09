// The hidden tune "Albireo": a small piano-like voice made with Web Audio, played once, very quietly.
// It can sound outdoors at night, so the level stays low (peaks well under a normal ringtone).
// iPhone only lets a page start sound after a touch or a key press, so prime() is called from the
// search box's input handler; the tune itself starts later, when the swan reaches the middle of the screen.
import { ALBIREO } from './albireo_data.js';

const MASTER = 0.22;          // overall level (0..1). Kept low on purpose
const LOOKAHEAD = 1.2;        // seconds of notes scheduled ahead

let ctx = null, out = null, timer = null, playing = null;

export function prime() {
  if (ctx || !(window.AudioContext || window.webkitAudioContext)) return;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    // one silent sample inside the user's key press unlocks audio on iPhone
    const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource();
    s.buffer = b; s.connect(ctx.destination); s.start(0);
    ctx.resume().then(() => { if (!playing) ctx.suspend(); }).catch(() => {});
  } catch (e) { ctx = null; }
}

const secPerUnit = 60 / ALBIREO.bpm / ALBIREO.unitsPerBeat;
const NOTES = (() => {
  const n = ALBIREO.notes, list = [];
  let t = 0;
  for (let i = 0; i < n.length; i += 4) { t += n[i]; list.push([t * secPerUnit, n[i + 1] * secPerUnit, n[i + 2], n[i + 3]]); }
  return list;
})();
export const DURATION = Math.max(...NOTES.map((x) => x[0] + x[1])) + 1.5;
export const OUTLINE = ALBIREO.outline;

function voice(t0, dur, pitch, vel) {
  const f = 440 * Math.pow(2, (pitch - 69) / 12);
  const a = Math.pow(vel / 127, 1.6) * 0.11;
  const tau = 1.1 * Math.pow(220 / f, 0.35);              // low strings ring longer
  const end = t0 + dur, rel = 0.25;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(a, t0 + 0.006);
  g.gain.setTargetAtTime(0, t0 + 0.006, tau);
  g.gain.setTargetAtTime(0, end, rel / 3);
  g.connect(out);
  // fundamental plus a few soft partials, slightly detuned like piano strings
  for (const [mul, amp, type] of [[1, 1, 'triangle'], [2.002, 0.35, 'sine'], [3.006, 0.12, 'sine']]) {
    if (f * mul > 6000) continue;
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.type = type; o.frequency.value = f * mul; og.gain.value = amp;
    o.connect(og); og.connect(g);
    o.start(t0); o.stop(end + rel * 2);
  }
}

// start: returns the audio clock time the tune begins at (or null when sound is not possible)
export function play() {
  if (!ctx) return null;
  stop();
  out = ctx.createGain(); out.gain.value = MASTER;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3800;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = 4;
  out.connect(lp); lp.connect(comp); comp.connect(ctx.destination);
  ctx.resume().catch(() => {});
  const start = ctx.currentTime + 0.15;
  let next = 0;
  const me = playing = { start, out };
  const pump = () => {
    if (playing !== me) return;
    const horizon = ctx.currentTime + LOOKAHEAD - start;
    while (next < NOTES.length && NOTES[next][0] < horizon) {
      const [t, d, p, v] = NOTES[next++];
      voice(start + t, d, p, v);
    }
    if (ctx.currentTime - start > DURATION) { stop(); return; }
  };
  pump();
  timer = setInterval(pump, 300);
  return start;
}

export function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  if (playing) {
    const o = playing.out;
    try { o.gain.setTargetAtTime(0, ctx.currentTime, 0.3); setTimeout(() => o.disconnect(), 1500); } catch (e) { /* ignore */ }
    playing = null;
    setTimeout(() => { if (!playing && ctx) ctx.suspend().catch(() => {}); }, 1600);
  }
}

// seconds since the tune began, or -1 when it is not playing
export function position() {
  return playing && ctx ? ctx.currentTime - playing.start : -1;
}
