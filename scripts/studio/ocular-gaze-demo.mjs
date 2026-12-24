// Trace plots and frozen frames for the ocular gaze solver.
//   node scripts/studio/ocular-gaze-demo.mjs <out> [pattern]
// Writes SVG traces of a 40° gaze shift, a reading scan, the VOR during
// walking, pursuit and the pupil light reflex, then freezes face frames for
// render.py: gaze-shift-<ms>, clip-<frame>, reading-<n> and pupil-<bright|dim>.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { Color, Vector3 } from 'three';
import { assembleHuman, createGazeDriver } from 'parametric-human';
import { planFootsteps, evaluateLocomotionPose } from 'parametric-human/solvers';
import { loadHuman } from 'parametric-human/node';
import {
  createOcularGaze, gazeAnatomyOf, planGazeShifts, planReading, sampleOcularGaze,
} from '../../src/solvers/ocular-gaze.mjs';
import { eachSurface } from './surfaces.mjs';

const [, , out, pattern = '.'] = process.argv;
if (!out) throw new Error('Usage: ocular-gaze-demo.mjs <out> [pattern]');
mkdirSync(out, { recursive: true });
const select = new RegExp(pattern);

// --- SVG plotting ---------------------------------------------------------
const palette = ['#2a6fdb', '#e0602c', '#1f9e6e', '#8a4fc0', '#6b6b6b'];
function chart({ title, x: [x0, x1], y: [y0, y1], series, xLabel, yLabel, width = 760, height = 260, marks = [] }) {
  const L = 62, R = 158, T = 30, B = 40, w = width - L - R, h = height - T - B;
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
  for (const m of marks) parts.push(`<line x1="${px(m.x)}" x2="${px(m.x)}" y1="${T}" y2="${T + h}" stroke="${m.color ?? '#999'}" stroke-dasharray="4 3"/><text x="${px(m.x) + 3}" y="${T + 12 + (m.row ?? 0) * 15}" fill="${m.color ?? '#666'}">${m.label}</text>`);
  series.forEach((s, i) => {
    const color = s.color ?? palette[i % palette.length];
    const d = s.points.map(([x, y], j) => (j ? 'L' : 'M') + px(x).toFixed(1) + ',' + py(clampY(y, y0, y1)).toFixed(1)).join('');
    parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${s.width ?? 1.6}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''}/>`);
    if (s.dots) for (const [x, y] of s.dots) parts.push(`<circle cx="${px(x)}" cy="${py(y)}" r="2.6" fill="${color}"/>`);
    parts.push(`<line x1="${L + w + 8}" x2="${L + w + 26}" y1="${T + 14 + 15 * i}" y2="${T + 14 + 15 * i}" stroke="${color}" stroke-width="2"/><text x="${L + w + 30}" y="${T + 18 + 15 * i}">${s.name}</text>`);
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

// Track a moving point, then reacquire it after a step in position.
const trackYaw = t => t < 1 ? -15 * t : 18 + 15 * (t - 1);
function tracking(eye) {
  return Array.from({ length: 121 }, (_, i) => {
    const t = i / 60, a = trackYaw(t) * Math.PI / 180;
    return { t, target: [eye[0] + 2 * Math.sin(a), eye[1], eye[2] + 2 * Math.cos(a)] };
  });
}
const sway = t => ({ spine: { lean: 5 * Math.sin(2 * Math.PI * t), twist: 7 * Math.sin(Math.PI * t), side: 9 * Math.cos(Math.PI * t) },
  head: { yaw: 2 * Math.sin(2 * Math.PI * t), pitch: 1.5 * Math.cos(4 * Math.PI * t), tilt: 2 * Math.sin(Math.PI * t) },
  bob: [.012 * Math.sin(2 * Math.PI * t), .02 * Math.sin(4 * Math.PI * t), 0] });

if (select.test('traces')) {
  const follow = planGazeShifts({ ...quiet, pursuit: tracking(EYE) });
  const samples = Array.from({ length: 2001 }, (_, i) => {
    const t = i / 1000, f = sampleOcularGaze(follow, t);
    return { t, yaw: f.gaze.yaw, head: f.head.yaw, phase: f.phase };
  });
  const catchup = samples.find(f => f.phase === 'saccade');
  page('trace-pursuit', [
    chart({ title: 'Smooth pursuit and reacquisition after a jump', x: [0, 2], y: [-20, 40], xLabel: 'seconds', yLabel: 'yaw (degrees)',
      marks: [{ x: catchup.t, label: 'catch-up' }],
      series: [{ name: 'gaze', points: samples.map(f => [f.t, f.yaw]) },
        { name: 'target', points: samples.map(f => [f.t, trackYaw(f.t)]), dash: '4 3' },
        { name: 'head', points: samples.map(f => [f.t, f.head]) }] }),
    chart({ title: 'Eye lead and head follow', x: [0, 2], y: [-60, 700], xLabel: 'seconds', yLabel: 'degrees per second',
      series: [{ name: 'gaze velocity', points: speeds(samples, 'yaw') }, { name: 'head velocity', points: speeds(samples, 'head') }] }),
  ]);
  // 1. A 40° gaze shift.
  const plan = planGazeShifts({ ...quiet, seed: 2, shifts: [{ t: .1, target: shiftTarget }] });
  const frames = [];
  for (let t = 0; t <= 1.2; t += .001) {
    const f = sampleOcularGaze(plan, t);
    frames.push({ t, eye: f.eyes.yaw, head: f.head.yaw, gaze: f.gaze.yaw, blink: f.blink });
  }
  const e = plan.events[0];
  const marks = [{ x: e.onset, label: 'eye onset', color: palette[0] }, { x: e.headStart, label: 'head onset', row: 1, color: palette[1] },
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
  const scan = chart({ title: 'Monitor fixations in metres from the top-left corner', x: [0, .6], y: [-.3, 0], xLabel: 'across', yLabel: 'down',
    width: 760, height: 330, series: [{ name: 'fixations', points: fix.map(f => [f.x, -f.y]), dots: fix.map(f => [f.x, -f.y]), width: .8, color: '#2a6fdb' },
      { name: 'regressions', points: [], dots: fix.filter(f => f.kind === 'regression').map(f => [f.x, -f.y]), color: '#d23c3c' },
      { name: 'return sweeps', points: [], dots: fix.filter(f => f.kind === 'return').map(f => [f.x, -f.y]), color: '#1f9e6e' }] });
  page('trace-reading', [
    chart({ title: 'Reading six lines: horizontal gaze is a staircase of fixations with return sweeps', x: [0, end], y: [-28, 28], xLabel: 'seconds', yLabel: 'yaw (degrees)',
      series: [{ name: 'gaze in space', points: rows.map(r => [r.t, r.gaze]) }, { name: 'head', points: rows.map(r => [r.t, r.head]) },
        { name: 'eye in head', points: rows.map(r => [r.t, r.eye]), width: 1 }] }),
    chart({ title: 'Forward saccades and correction after a return sweep', x: [.2, 3], y: [-26, 26], xLabel: 'seconds', yLabel: 'yaw (degrees)',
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
    vor.push(chart({ title: `Head yaw and horizontal gaze error at ${distance} m`, x: [0, 2], y: [-5, 5], xLabel: 'seconds', yLabel: 'degrees',
      series: [{ name: 'head yaw', points: pts }, { name: 'gaze error (VOR)', points: err, color: '#1f9e6e' }, { name: 'error without VOR', points: none, dash: '4 3', color: '#999' }] }));
  }
  const near = [0, EYE[1], EYE[2] + .7];
  const errorTrace = vorGain => {
    const plan = planGazeShifts({ ...quiet, start: near, microsaccades: false, vorGain });
    return Array.from({ length: 501 }, (_, i) => {
      const t = i / 250, f = sampleOcularGaze(plan, t, sway), eye = new Vector3(...f.eyePosition);
      return [t, new Vector3(...near).sub(eye).angleTo(new Vector3(...f.pose.gaze).sub(eye)) * 180 / Math.PI];
    });
  };
  vor.push(chart({ title: 'Fixation during trunk lean, twist, side bend and head sway at 0.7 m', x: [0, 2], y: [0, 10],
    xLabel: 'seconds', yLabel: 'angular error (degrees)', series: [
      { name: 'VOR gain 0.95', points: errorTrace(.95), color: '#1f9e6e' }, { name: 'without VOR', points: errorTrace(0), dash: '4 3' }] }));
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
  eachSurface(h, mesh => {
    const { geometry: g, material: m } = mesh;
    const v = new Vector3(), positions = [], colors = [], color = new Color();
    for (let i = 0; i < g.attributes.position.count; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, -v.z, v.y);
      if (m.vertexColors && g.attributes.color) {
        color.fromBufferAttribute(g.attributes.color, i).multiply(m.color);
        colors.push(color.r, color.g, color.b, m.transparent && g.attributes.color.itemSize > 3 ? g.attributes.color.getW(i) : 1);
      }
    }
    const surface = { positions, indices: Array.from(g.index.array), colors, material: m.name, rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness };
    if (m.map) {
      surface.maps = { color: save(m.map), normal: save(m.normalMap), rough: save(m.roughnessMap),
        srgb: m.map.colorSpace === 'srgb', alpha: m.transparent, opacity: m.transparent ? m.opacity : 1, cutoff: m.alphaTest,
        bump: m.bumpScale, fabric: m.map.name === 'Cotton', uv: [...g.attributes.uv.array] };
    }
    meshes.push(surface);
  });
  writeFileSync(join(out, name + '.json'), JSON.stringify({ meshes, el: 2, az: 0, width: 640, pixels: 640, ...camera }));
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

const frames = pattern !== 'traces';
if (frames) {
  const base = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', 'female_base.glb'));
  const relaxed = { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 }, elbow_l: { flex: 7 }, elbow_r: { flex: 7 } };
  const h = assembleHuman(base, { level: 'preview', irisHex: '#6f8f86', skinHex: '#c28e72', hair: { id: 'short', color: '#3a2a22' },
    wardrobe: [{ id: 'basic_top', color: '#4f6f8f' }, { id: 'basic_shorts', color: '#1d2636' }], pose: { joints: relaxed } });
  h.setPose({ joints: relaxed });
  const anatomy = gazeAnatomyOf(h);
  const eyes = () => h.bones.eye_l.getWorldPosition(new Vector3()).lerp(h.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const pose = f => ({ ...f.pose, joints: { ...relaxed, ...f.pose.joints } });
  const face = { centre: eyes().add(new Vector3(0, -.058, 0)).toArray(), height: .37, width: 640, pixels: 480, az: 0, el: 1 };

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

  const pursuit = planGazeShifts({ anatomy, ...quiet, pursuit: tracking(anatomy.eyes) });
  const steady = planGazeShifts({ anatomy, ...quiet, microsaccades: false, start: [0, anatomy.eyes[1], anatomy.eyes[2] + .7] });
  for (const [prefix, times] of [['pursuit', [0, .6, 1, 1.18, 1.25, 1.5, 1.75, 2]], ['vor', [0, .25, .6, .9, 1, 1.25, 1.6, 1.9]]]) {
    for (const t of times) {
      const name = prefix + '-' + String(Math.round(t * 1000)).padStart(4, '0');
      if (!select.test(name)) continue;
      const frame = prefix === 'vor' ? sampleOcularGaze(steady, t, sway) : sampleOcularGaze(pursuit, t);
      h.setPose(pose(frame));
      freeze(name, h, { ...face, centre: eyes().add(new Vector3(0, -.047, 0)).toArray(), height: .33 });
    }
  }

  // Follow a stationary point as the trunk pitches continuously to supine.
  // The camera is off the shoulder to show both the spine and eye direction.
  if (select.test('vor-recline')) {
    const root = { pitch: -90 };
    const overhead = planGazeShifts({ anatomy, root }).first.target;
    overhead[0] += .35;
    const recline = planGazeShifts({ anatomy, ...quiet, start: overhead });
    const f = sampleOcularGaze(recline, 2.2, t => ({ root: { pitch: -90 * Math.min(1, t / 2) } }));
    h.setPose(pose(f));
    freeze('vor-recline', h, { centre: eyes().add(new Vector3(0, -.048, .11)).toArray(),
      az: 76, el: 34, height: .42, width: 800, pixels: 560 });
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
    freeze(name, h, { centre: eyes().add(new Vector3(0, -.10, .155)).toArray(), height: .47, width: 690, pixels: 600, az: 28, el: -4 },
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
  // A diagonal approach with moving eyes and the stride left intact.
  const steps = [30, 55, 80, 105, 130, 155];
  const walkName = i => 'walk-' + String(i).padStart(3, '0');
  if (steps.some(i => select.test(walkName(i)))) {
    h.setPose({});
    const gaze = createOcularGaze({ figure: h, eyeDriver: createGazeDriver(h), ...quiet });
    const path = planFootsteps({ skeleton: h.skeleton, targetPos: new Vector3(.35, 0, 3) });
    for (let i = 1; i <= steps.at(-1); i++) {
      gaze.pursue([.8 * Math.sin(2 * gaze.time), 1.7, 4]);
      evaluateLocomotionPose(h.skeleton, path, i / 60);
      gaze.stepRig(1 / 60);
      if (steps.includes(i) && select.test(walkName(i))) {
        freeze(walkName(i), h, { ...face, centre: eyes().add(new Vector3(0, -.19, 0)).toArray(), height: .67, width: 520, pixels: 640 });
      }
    }
  }
  // Track a fixed point, then look down the next leg of a turning walk.
  // The camera travels with the hips, keeping a fixed world azimuth.
  const turnName = i => 'turn-' + String(i).padStart(3, '0');
  if (Array.from({ length: 60 }, (_, i) => turnName(i)).some(name => select.test(name))) {
    h.setPose({});
    const gaze = createOcularGaze({ figure: h, eyeDriver: createGazeDriver(h), ...quiet, seed: 3, start: [0, 1.65, 5] });
    const path = planFootsteps({ skeleton: h.skeleton, targetPos: new Vector3(1.6, 0, 1.25),
      waypoints: [new Vector3(0, 0, .85), new Vector3(.35, 0, 1.25)], targetYaw: -Math.PI / 2 });
    for (let i = 0; i < 180; i++) {
      const t = i / 60, body = evaluateLocomotionPose(h.skeleton, path, t);
      if (i === 40) gaze.look([5, 1.65, 1.25]);
      const f = gaze.stepRig(i ? 1 / 60 : 0);
      if (i % 3 || !select.test(turnName(i / 3))) continue;
      const centre = [body.pelvis.x, anatomy.eyes[1] - .18, body.pelvis.z];
      console.log(turnName(i / 3), 'heading', (-body.chestYaw * 180 / Math.PI).toFixed(1), 'eyes', f.eyes.yaw.toFixed(1),
        'head', f.head.yaw.toFixed(1), 'blink', f.blink.toFixed(2));
      freeze(turnName(i / 3), h, { centre, az: 45, el: 2, height: .66, width: 640, pixels: 640 });
    }
  }
  h.dispose();
}
