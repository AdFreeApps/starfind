// The hidden tune "Albireo": a small piano-like voice made with Web Audio, played once, very quietly.
// It can sound outdoors at night, so the level stays low (peaks well under a normal ringtone).
// iPhone only lets a page start sound after a touch or a key press, so prime() is called from the
// search box's input handler; the tune itself starts later, when the swan reaches the middle of the screen.
import { ALBIREO } from './albireo_data.js';

const MASTER = 0.18;          // overall level (0..1). Kept low on purpose (0.22 until 2026-12-14)
const LOOKAHEAD = 1.2;        // seconds of notes scheduled ahead

let ctx = null, out = null, timer = null, playing = null, an = null, bins = null, peak = 0.05;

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
  // soft curve so the melody's entrance (about 5 s in) does not jump out of the quiet opening
  // (owner 2026-12-14: it startled). Was pow(v, 1.6) * 0.11: opening notes stay about the same, loud ones are lower
  const a = Math.pow(vel / 127, 0.8) * 0.048;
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
  // the analyser sits after the compressor, so the gold lines follow what is really sounding
  an = ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.82;
  an.minDecibels = -100; an.maxDecibels = -30; peak = 0.05;
  bins = new Uint8Array(an.frequencyBinCount);
  out.connect(lp); lp.connect(comp); comp.connect(an); an.connect(ctx.destination);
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

// live level of n bands, low notes on the left, log-spaced 90 Hz .. 2.4 kHz (piano range of the tune).
// Each value is 0..1. Returns null when nothing is playing.
export function levels(n) {
  if (!playing || !an || n < 1) return null;
  an.getByteFrequencyData(bins);
  const hz = ctx.sampleRate / an.fftSize, lo = Math.log(90), hi = Math.log(2400), res = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = Math.exp(lo + (hi - lo) * k / n), b = Math.exp(lo + (hi - lo) * (k + 1) / n);
    let i0 = Math.floor(a / hz), i1 = Math.max(i0 + 1, Math.ceil(b / hz)), m = 0;
    for (let i = i0; i < i1 && i < bins.length; i++) m = Math.max(m, bins[i]);
    res[k] = m / 255;
  }
  // the level differs by device and volume, so scale to the loudest band of the last few seconds
  // and drop the soft floor of overtones; the lines then rise and fall with the notes
  let top = 0;
  for (let k = 0; k < n; k++) top = Math.max(top, res[k]);
  peak = Math.max(top, peak * 0.995, 0.05);
  const floor = peak * 0.55;
  for (let k = 0; k < n; k++) res[k] = Math.max(0, (res[k] - floor) / (peak - floor));
  return res;
}

// seconds since the tune began, or -1 when it is not playing
export function position() {
  return playing && ctx ? ctx.currentTime - playing.start : -1;
}
