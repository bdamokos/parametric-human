// Trace plots and frozen frames for the ocular gaze solver.
//   node scripts/studio/ocular-gaze-demo.mjs <out> [pattern]
// Writes SVG traces of a 40° gaze shift, a reading scan, the VOR during
// walking and the pupil light reflex, then freezes face frames for
// render.py: gaze-shift-<ms>, clip-<frame>, reading-<n> and pupil-<bright|dim>.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { Color, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import {
  gazeAnatomyOf, planGazeShifts, planReading, sampleOcularGaze,
} from '../../src/solvers/ocular-gaze.mjs';

const [, , out, pattern = '.'] = process.argv;
if (!out) throw new Error('Usage: ocular-gaze-demo.mjs <out> [pattern]');
mkdirSync(out, { recursive: true });
const select = new RegExp(pattern);

// --- SVG plotting ---------------------------------------------------------
const palette = ['#2a6fdb', '#e0602c', '#1f9e6e', '#8a4fc0', '#6b6b6b'];
function chart({ title, x: [x0, x1], y: [y0, y1], series, xLabel, yLabel, width = 760, height = 260, marks = [] }) {
  const L = 62, R = 16, T = 30, B = 40, w = width - L - R, h = height - T - B;
  const px = x => L + (x - x0) / (x1 - x0) * w, py = y => T + h - (y - y0) / (y1 - y0) * h;
  const parts = [`<g font-family="Helvetica,Arial,sans-serif" font-size="12" fill="#222">`,
    `<text x="${L}" y="18" font-size="14" font-weight="bold">${title}</text>`,
    `<rect x="${L}" y="${T}" width="${w}" height="${h}" fill="#fafafa" stroke="#ccc"/>`];
  const tick = (a, b, n) => {
    const step = 10 ** Math.floor(Math.log10((b - a) / n)), list = [];
    const s = [1, 2, 5, 10].map(k => k * step).find(k => (b - a) / k <= n) ?? step * 10;
    for (let v = Math.ceil(a / s) * s; v <= b + 1e-9; v += s) list.push(+v.toFixed(6));
    return list;
  };
  for (const v of tick(x0, x1, 8)) parts.push(`<line x1="${px(v)}" x2="${px(v)}" y1="${T}" y2="${T + h}" stroke="#eee"/><text x="${px(v)}" y="${T + h + 15}" text-anchor="middle">${v}</text>`);
  for (const v of tick(y0, y1, 5)) parts.push(`<line x1="${L}" x2="${L + w}" y1="${py(v)}" y2="${py(v)}" stroke="#eee"/><text x="${L - 6}" y="${py(v) + 4}" text-anchor="end">${v}</text>`);
  for (const m of marks) parts.push(`<line x1="${px(m.x)}" x2="${px(m.x)}" y1="${T}" y2="${T + h}" stroke="${m.color ?? '#999'}" stroke-dasharray="4 3"/><text x="${px(m.x) + 3}" y="${T + 12}" fill="${m.color ?? '#666'}">${m.label}</text>`);
  series.forEach((s, i) => {
    const color = s.color ?? palette[i % palette.length];
    const d = s.points.map(([x, y], j) => (j ? 'L' : 'M') + px(x).toFixed(1) + ',' + py(clampY(y, y0, y1)).toFixed(1)).join('');
    parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${s.width ?? 1.6}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''}/>`);
    if (s.dots) for (const [x, y] of s.dots) parts.push(`<circle cx="${px(x)}" cy="${py(y)}" r="2.6" fill="${color}"/>`);
    parts.push(`<line x1="${L + w - 150}" x2="${L + w - 130}" y1="${T + 14 + 15 * i}" y2="${T + 14 + 15 * i}" stroke="${color}" stroke-width="2"/><text x="${L + w - 126}" y="${T + 18 + 15 * i}">${s.name}</text>`);
  });
  parts.push(`<text x="${L + w / 2}" y="${height - 6}" text-anchor="middle">${xLabel}</text>`,
    `<text transform="translate(14 ${T + h / 2}) rotate(-90)" text-anchor="middle">${yLabel}</text></g>`);
  return { svg: parts.join(''), height };
}
const clampY = (y, a, b) => Math.min(b + (b - a) * .05, Math.max(a - (b - a) * .05, y));
function page(name, charts, width = 760) {
  let y = 0;
  const body = charts.map(c => {
    const g = `<g transform="translate(0 ${y})">${c.svg}</g>`;
    y += c.height;
    return g;
  }).join('');
  writeFileSync(join(out, name + '.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y}" viewBox="0 0 ${width} ${y}"><rect width="100%" height="100%" fill="white"/>${body}</svg>`);
  console.log(name + '.svg');
}
const speeds = (frames, key) => frames.map((f, i) => [f.t, i ? (f[key] - frames[i - 1][key]) / (f.t - frames[i - 1].t) : 0]);

const quiet = { spontaneousBlinks: false };
const EYE = [0, 1.6383, .0997];
const shiftTarget = [EYE[0] + 1.5 * Math.sin(40 * Math.PI / 180), EYE[1], EYE[2] + 1.5 * Math.cos(40 * Math.PI / 180)];

if (select.test('traces')) {
  // 1. A 40° gaze shift.
  const plan = planGazeShifts({ ...quiet, seed: 2, shifts: [{ t: .1, target: shiftTarget }] });
  const frames = [];
  for (let t = 0; t <= 1.2; t += .001) {
    const f = sampleOcularGaze(plan, t);
    frames.push({ t, eye: f.eyes.yaw, head: f.head.yaw, gaze: f.gaze.yaw, blink: f.blink });
  }
  const e = plan.events[0];
  const marks = [{ x: e.onset, label: 'eye onset', color: palette[0] }, { x: e.headStart, label: 'head onset', color: palette[1] },
    { x: e.end, label: 'gaze lands', color: palette[2] }];
  page('trace-gaze-shift', [
    chart({ title: '40° gaze shift to the left: eye leads, head follows, VOR recentres the eye', x: [0, 1.2], y: [-2, 45], xLabel: 'seconds', yLabel: 'yaw (degrees)', marks,
      series: [{ name: 'eye in head', points: frames.map(f => [f.t, f.eye]) }, { name: 'head', points: frames.map(f => [f.t, f.head]) },
        { name: 'gaze in space', points: frames.map(f => [f.t, f.gaze]) }, { name: 'blink ×40', points: frames.map(f => [f.t, 40 * f.blink]), dash: '3 3', width: 1 }] }),
    chart({ title: 'Velocities', x: [0, 1.2], y: [-300, 700], xLabel: 'seconds', yLabel: 'degrees per second', marks,
      series: [{ name: 'eye in head', points: speeds(frames, 'eye') }, { name: 'head', points: speeds(frames, 'head') },
        { name: 'gaze in space', points: speeds(frames, 'gaze') }] }),
  ]);

  // 2. Reading a monitor: staircase and scanpath.
  const monitor = { origin: [.3, 1.78, .7], right: [-1, 0, 0], down: [0, -1, 0], width: .6, height: .3 };
  const reading = planReading(monitor, { seed: 11, text: { lines: 6, charsPerLine: 70 } });
  const rows = [];
  const end = reading.events.at(-1).end + .3;
  for (let t = 0; t <= end; t += .002) {
    const f = sampleOcularGaze(reading, t);
    rows.push({ t, gaze: f.gaze.yaw, head: f.head.yaw, pitch: f.gaze.pitch, eye: f.eyes.yaw });
  }
  const fix = reading.events.map(e => {
    const rel = e.target.map((v, i) => v - monitor.origin[i]);
    return { x: -rel[0], y: -rel[1], kind: e.kind };
  });
  const scan = chart({ title: 'Scanpath on the monitor (metres from the top-left corner); red = regressions, green = return sweeps', x: [0, .6], y: [-.3, 0], xLabel: 'across', yLabel: 'down',
    width: 760, height: 330, series: [{ name: 'fixations', points: fix.map(f => [f.x, -f.y]), dots: fix.map(f => [f.x, -f.y]), width: .8, color: '#2a6fdb' },
      { name: 'regressions', points: [], dots: fix.filter(f => f.kind === 'regression').map(f => [f.x, -f.y]), color: '#d23c3c' },
      { name: 'return sweeps', points: [], dots: fix.filter(f => f.kind === 'return').map(f => [f.x, -f.y]), color: '#1f9e6e' }] });
  page('trace-reading', [
    chart({ title: 'Reading six lines: horizontal gaze is a staircase of fixations with return sweeps', x: [0, end], y: [-28, 28], xLabel: 'seconds', yLabel: 'yaw (degrees)',
      series: [{ name: 'gaze in space', points: rows.map(r => [r.t, r.gaze]) }, { name: 'head', points: rows.map(r => [r.t, r.head]) },
        { name: 'eye in head', points: rows.map(r => [r.t, r.eye]), width: 1 }] }),
    chart({ title: 'First line in detail: forward saccades, then a return sweep that undershoots and corrects', x: [.2, 3], y: [-26, 26], xLabel: 'seconds', yLabel: 'yaw (degrees)',
      series: [{ name: 'gaze in space', points: rows.filter(r => r.t >= .2 && r.t <= 3).map(r => [r.t, r.gaze]) }] }),
    scan,
  ]);

  // 3. VOR during walking-like head motion, far and near targets.
  const walking = t => ({ head: { yaw: 2 * Math.sin(2 * Math.PI * t), pitch: 1.5 * Math.sin(4 * Math.PI * t + .4), tilt: 0 },
    bob: [.012 * Math.sin(2 * Math.PI * t), .02 * Math.sin(4 * Math.PI * t), 0] });
  const vor = [];
  for (const distance of [3, .4]) {
    const target = [0, EYE[1] - distance * Math.sin(.17), EYE[2] + distance * Math.cos(.17)];
    const p = planGazeShifts({ spontaneousBlinks: false, microsaccades: false, start: target });
    const pts = [], err = [], none = [];
    const off = planGazeShifts({ spontaneousBlinks: false, microsaccades: false, start: target, vorGain: 0 });
    for (let t = 0; t <= 2; t += .004) {
      const f = sampleOcularGaze(p, t, walking), g = sampleOcularGaze(off, t, walking);
      const error = q => {
        const d = target.map((v, i) => v - q.eyePosition[i]), s = q.pose.gaze.map((v, i) => v - q.eyePosition[i]);
        return Math.atan2(d[0], d[2]) * 180 / Math.PI - Math.atan2(s[0], s[2]) * 180 / Math.PI;
      };
      pts.push([t, walking(t).head.yaw]);
      err.push([t, error(f)]);
      none.push([t, error(g)]);
    }
    vor.push(chart({ title: `VOR, target at ${distance} m: head yaw oscillation vs horizontal gaze error`, x: [0, 2], y: [-2.5, 2.5], xLabel: 'seconds', yLabel: 'degrees',
      series: [{ name: 'head yaw', points: pts }, { name: 'gaze error (VOR)', points: err, color: '#1f9e6e' }, { name: 'error without VOR', points: none, dash: '4 3', color: '#999' }] }));
  }
  page('trace-vor', vor);

  // 4. Pupil: bright → dim → bright.
  const pupil = planGazeShifts({ ...quiet, luminance: 300 });
  pupil.pupil.schedule.push({ t: 1, luminance: .3 }, { t: 9, luminance: 300 });
  const pp = [];
  for (let t = 0; t <= 13; t += .01) pp.push([t, sampleOcularGaze(pupil, t).pupilDiameter]);
  page('trace-pupil', [chart({ title: 'Pupil light reflex: 300 → 0.3 cd/m² at 1 s, back to 300 at 9 s', x: [0, 13], y: [2, 8], xLabel: 'seconds', yLabel: 'entrance pupil (mm)',
    marks: [{ x: 1, label: 'dim' }, { x: 9, label: 'bright' }], series: [{ name: 'diameter', points: pp }] })]);
}

// --- Frozen frames ------------------------------------------------------------
const stored = new WeakMap();
function save(texture) {
  if (!texture) return;
  if (stored.has(texture)) return stored.get(texture);
  const { data, width, height } = texture.image;
  const id = createHash('sha256').update(data).digest('hex') + '.png';
  mkdirSync(join(out, 'maps'), { recursive: true });
  const path = join(out, 'maps', id);
  if (!existsSync(path)) writeFileSync(path, PNG.sync.write({ width, height, data: Buffer.from(data) }));
  stored.set(texture, id);
  return id;
}
function freeze(name, h, camera, extra = []) {
  const meshes = [...extra];
  h.root.traverseVisible(mesh => {
    if (!mesh.isMesh) return;
    const { geometry: g, material: m } = mesh;
    const v = new Vector3(), positions = [], colors = [], color = new Color();
    for (let i = 0; i < g.attributes.position.count; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, -v.z, v.y);
      if (m.vertexColors && g.attributes.color) {
        color.fromBufferAttribute(g.attributes.color, i).multiply(m.color);
        colors.push(color.r, color.g, color.b, 1);
      }
    }
    const surface = { positions, indices: Array.from(g.index.array), colors, material: m.name, rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness };
    if (m.map) {
      surface.maps = { color: save(m.map), normal: save(m.normalMap), rough: save(m.roughnessMap),
        srgb: m.map.colorSpace === 'srgb', alpha: m.transparent, cutoff: m.alphaTest,
        bump: m.bumpScale, fabric: m.map.name === 'Cotton', uv: [...g.attributes.uv.array] };
    }
    meshes.push(surface);
  });
  writeFileSync(join(out, name + '.json'), JSON.stringify({ meshes, quality: h.quality, el: 2, az: 0, width: 640, pixels: 640, ...camera }));
  console.log(name);
}
// A flat rectangle (and dot) in the render's Z-up frame.
function quad(material, rgb, corner, right, down, width, height, back = false) {
  const p = [corner, corner.map((v, i) => v + right[i] * width), corner.map((v, i) => v + right[i] * width + down[i] * height), corner.map((v, i) => v + down[i] * height)];
  return { positions: p.flatMap(([x, y, z]) => [x, -z, y]), indices: back ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2], colors: [], material, rgb, rough: .6, metal: 0 };
}
// Marks on both faces of a page, so a camera facing the reader sees them too.
const both = (material, rgb, corner, right, down, width, height, normal, k) => [
  quad(material, rgb, corner.map((v, i) => v + k * normal[i]), right, down, width, height),
  quad(material, rgb, corner.map((v, i) => v - (k + .002) * normal[i]), right, down, width, height, true)];

const frames = ['gaze-shift', 'clip', 'reading', 'pupil'].some(k => select.test(k));
if (frames) {
  const base = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', 'female_base.glb'));
  const relaxed = { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 }, elbow_l: { flex: 7 }, elbow_r: { flex: 7 } };
  const h = assembleHuman(base, { quality: 'standard', irisHex: '#6f8f86', skinHex: '#c28e72', hair: { id: 'short', color: '#3a2a22' },
    wardrobe: [{ id: 'basic_top', color: '#4f6f8f' }, { id: 'basic_shorts', color: '#1d2636' }], pose: { joints: relaxed } });
  h.setPose({ joints: relaxed });
  const anatomy = gazeAnatomyOf(h);
  const eyes = () => h.bones.eye_l.getWorldPosition(new Vector3()).lerp(h.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const pose = f => ({ ...f.pose, joints: { ...relaxed, ...f.pose.joints } });
  const face = { centre: eyes().add(new Vector3(0, -.07, 0)).toArray(), height: .36, width: 640, pixels: 480, az: 0, el: 1 };

  // A large shift to the figure's left, seen from the front.
  const target = [1.05, 1.66, 1.2];
  const shift = planGazeShifts({ anatomy, seed: 3, spontaneousBlinks: false, microsaccades: false, shifts: [{ t: 0, latency: .1, target }] });
  const e = shift.events[0];
  console.log('shift', JSON.stringify({ onset: e.onset, end: e.end, blink: e.blink, headStart: e.headStart, headSpan: e.headSpan }));
  for (const ms of [0, 130, 160, 200, 260, 330, 450, 700]) {
    const name = 'gaze-shift-' + String(ms).padStart(4, '0');
    if (!select.test(name)) continue;
    const f = sampleOcularGaze(shift, ms / 1000);
    h.setPose(pose(f));
    console.log(name, f.phase, 'eye', f.eyes.yaw.toFixed(1), 'head', f.head.yaw.toFixed(1), 'blink', f.blink.toFixed(2));
    freeze(name, h, face);
  }

  // The same shift at 30 frames a second, for a clip.
  for (let i = 0; i < 27; i++) {
    const name = 'clip-' + String(i).padStart(3, '0');
    if (!select.test(name)) continue;
    h.setPose(pose(sampleOcularGaze(shift, i / 30)));
    freeze(name, h, { ...face, width: 480, pixels: 360 });
  }

  // Reading a book held below the chin: the start and end of three lines,
  // with the text as grey bars and the fixated point as a red dot.
  const book = { origin: [.1, 1.52, .48], right: [-1, 0, 0], down: [0, -.82, -.57], width: .2, height: .24 };
  const text = { lines: 5, charsPerLine: 34 };
  const reading = planReading(book, { anatomy, seed: 4, spontaneousBlinks: false, text });
  const nd = 1 / Math.hypot(...book.down), down = book.down.map(v => v * nd);
  const normal = [0, .57, -.82], lift = (p, k) => p.map((v, i) => v + k * normal[i]);
  const margin = .06 * book.width, lineHeight = book.height / text.lines;
  const page = [quad('Book_page', [.93, .91, .86], lift(book.origin, -.001), book.right, down, book.width, book.height),
    quad('Book_page', [.93, .91, .86], lift(book.origin, -.0012), book.right, down, book.width, book.height, true)];
  for (let line = 0; line < text.lines; line++) {
    const corner = book.origin.map((v, i) => v + book.right[i] * margin + down[i] * ((line + .5) * lineHeight - .006));
    page.push(...both('Text_ink', [.32, .32, .34], corner, book.right, down, book.width - 2 * margin, .012, normal, .0004));
  }
  const picks = [];
  for (const line of [0, 2, 4]) {
    const onLine = reading.events.filter(ev => ev.line === line && ev.kind !== 'regression');
    picks.push(onLine[0], onLine.at(-1));
  }
  for (const [n, ev] of picks.entries()) {
    const name = 'reading-' + n;
    if (!select.test(name) || !ev) continue;
    const f = sampleOcularGaze(reading, ev.end + .08);
    h.setPose(pose(f));
    const dot = ev.target.map((v, i) => v - .004 * (book.right[i] + down[i]));
    console.log(name, ev.kind, 'line', ev.line, 'char', ev.char.toFixed(1), 'eye', f.eyes.yaw.toFixed(1), f.eyes.pitch.toFixed(1), 'head', f.head.yaw.toFixed(1), f.head.pitch.toFixed(1));
    freeze(name, h, { centre: eyes().add(new Vector3(0, -.1, .12)).toArray(), height: .36, width: 520, pixels: 520, az: 28, el: -4 },
      [...page, ...both('Fixation_dot', [.85, .08, .05], dot, book.right, down, .008, .008, normal, .0009)]);
  }

  // Pupils in bright and dim light, close on the eyes.
  for (const [label, luminance] of [['bright', 2000], ['dim', .05]]) {
    const name = 'pupil-' + label;
    if (!select.test(name)) continue;
    const plan = planGazeShifts({ anatomy, spontaneousBlinks: false, microsaccades: false, luminance, start: [0, 1.62, 1.2] });
    const f = sampleOcularGaze(plan, 30);
    h.setPose(pose(f));
    console.log(name, 'diameter', f.pupilDiameter.toFixed(2), 'pupilSize', f.pose.pupilSize.toFixed(3));
    freeze(name, h, { centre: eyes().toArray(), height: .07, width: 640, pixels: 300, az: 0, el: 0, reduceGlare: true });
  }
  h.dispose();
}
