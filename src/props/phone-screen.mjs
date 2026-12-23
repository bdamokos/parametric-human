// MIT code · CC0 1.0 procedural screen artwork. No remote content or system clock.
import { CanvasTexture, SRGBColorSpace } from 'three';

export const PHONE_APPS = Object.freeze([
  'clock',
  'messages',
  'photos',
  'dating',
  'short_video',
  'camera',
  'microblog',
  'social',
  'assistant',
  'search',
]);

// Layout in logical pixels, shared by drawing, key picking and the hand solver.
const W = 360,
  H = 780;
const keys = [];
function key(label, x, y, width = 32) {
  keys.push(Object.freeze({ label, u: x / W, v: y / H, width: width / W, height: 42 / H }));
}
for (const [j, row] of ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].entries()) {
  [...row].forEach((letter, i) => key(letter, W / 2 + (i - (row.length - 1) / 2) * 35, 523 + j * 52));
}
key('shift', 28, 627, 45);
key('delete', 332, 627, 45);
key('123', 45, 681, 77);
key(' ', 172, 681, 166);
key('return', 307, 681, 94);
export const phoneKeyboard = Object.freeze(keys);

const defaults = {
  app: 'clock',
  clock: '19:08',
  title: 'Sam',
  draft: '',
  author: 'Mika Reed',
  messages: [
    { text: 'Are you close?', from: 'them' },
    { text: 'Just by the bridge.', from: 'me' },
    { text: 'See you in five!', from: 'them' },
  ],
  caption: 'Last light on the ridge.',
  location: 'North trail',
  profile: 'Mika, 28',
  prompt: 'What should I pack for a sunset hike?',
  reply: 'Bring a warm layer, water and a headlamp for the walk back. Save an offline map before you leave.',
  query: 'best sunset walks',
  results: [
    { title: 'The ridge walk', text: 'An easy climb through pines to a west-facing lookout.' },
    { title: 'Along the river', text: 'Follow the towpath to the old stone bridge.' },
    { title: 'Hilltop gardens', text: 'A short loop with views across the valley.' },
  ],
};

function timeOfDay(clock, t) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) throw RangeError('Expected a 24-hour HH:MM clock');
  const [hours, minutes] = clock.split(':').map(Number);
  const total = (((60 * hours + minutes + Math.floor(t / 60)) % 1440) + 1440) % 1440;
  return [Math.floor(total / 60), total % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function lines(ctx, value, width) {
  const result = [];
  for (const paragraph of value.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (line && ctx.measureText(line + ' ' + word).width > width) {
        result.push(line);
        line = '';
      }
      if (line) line += ' ';
      for (const char of word) {
        if (ctx.measureText(line + char).width > width) {
          result.push(line);
          line = '';
        }
        line += char;
      }
    }
    result.push(line);
  }
  return result;
}

function draw(c, state) {
  const { app, time, pressed, style = {}, t } = state;
  const {
    color: ink = '#152531',
    backgroundColor: paper = '#f6f7f5',
    accentColor: accent = '#007375',
    fontFamily = 'sans-serif',
  } = style;
  const dark = '#111f2d',
    white = '#ffffff',
    dim = '#536471',
    muted = '#dfe6e9';
  function rect(x, y, w, h, fill, r = 0) {
    c.fillStyle = fill;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  function dot(x, y, r, fill) {
    c.fillStyle = fill;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  function label(text, x, y, size, color = ink, weight = 500, align = 'left', maxWidth = W - 36) {
    c.font = weight + ' ' + size + 'px ' + fontFamily;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(text, x, y, maxWidth);
  }
  function block(text, x, y, width, size, count, color = ink) {
    c.font = '500 ' + size + 'px ' + fontFamily;
    lines(c, text, width)
      .slice(0, count)
      .forEach((line, i) => label(line, x, y + i * size * 1.35, size, color));
  }
  function media(x, y, w, h, r = 0, image = state.image, variant = 0) {
    c.save();
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.clip();
    if (image) {
      const iw = image.videoWidth || image.naturalWidth || image.width;
      const ih = image.videoHeight || image.naturalHeight || image.height;
      const scale = Math.max(w / iw, h / ih);
      c.drawImage(image, x + (w - iw * scale) / 2, y + (h - ih * scale) / 2, iw * scale, ih * scale);
    } else {
      const dawn = variant % 2 === 0;
      const sky = c.createLinearGradient(0, y, 0, y + h);
      sky.addColorStop(0, dawn ? '#243555' : '#104357');
      sky.addColorStop(0.52, dawn ? '#f19776' : '#69bbbd');
      sky.addColorStop(1, dawn ? '#fbe6a0' : '#ede7bd');
      rect(x, y, w, h, sky);
      dot(x + w * (dawn ? 0.7 : 0.29), y + 0.41 * h, w * 0.088, '#fff3d4');
      for (let k = 0; k < 4; k++) {
        c.beginPath();
        c.moveTo(x, y + h);
        for (let i = 0; i <= 180; i++) {
          const u = i / 180;
          const ridge =
            0.49 +
            k * 0.11 +
            0.079 * Math.cos(u * 5 + k * 3 + variant) +
            0.021 * Math.sin(u * 19 + k) +
            0.008 * Math.cos(u * 39 + k * 7);
          c.lineTo(x + u * w, y + h * ridge);
        }
        c.lineTo(x + w, y + h);
        c.closePath();
        c.fillStyle = (
          dawn ? ['#b56368', '#754b69', '#393955', '#152531'] : ['#57918c', '#346374', '#194658', '#102538']
        )[k];
        c.fill();
      }
    }
    c.restore();
  }
  function avatar(x, y, r, name) {
    dot(x, y, r, accent);
    label(name.slice(0, 1), x, y + 1, r, white, 700, 'center');
  }
  function keyboard() {
    rect(0, 489, W, 291, style.keyboard?.backgroundColor ?? '#c9d2d9');
    for (const k of keys) {
      const active = pressed.includes(k.label);
      const x = k.u * W,
        y = k.v * H,
        w = k.width * W;
      const legend = k.label === ' ' ? 'space' : k.label;
      const color = active ? white : (style.key?.color ?? ink);
      rect(x - w / 2, y - 19, w, 42, '#8797a0', 6);
      rect(x - w / 2, y - 21, w, 42, active ? accent : (style.key?.backgroundColor ?? white), 6);
      label(legend, x, y, legend.length > 1 ? 12 : 20, color, 500, 'center', w - 5);
      if (active && k.label.trim().length === 1) {
        rect(x - 17, y - 65, 34, 48, accent, 8);
        label(k.label, x, y - 43, 23, white, 700, 'center');
      }
    }
  }
  function messages() {
    avatar(180, 79, 22, state.title);
    label(state.title, 180, 118, 16, ink, 650, 'center', 270);
    rect(0, 140, W, 1, muted);
    c.save();
    c.beginPath();
    c.rect(0, 142, W, 278);
    c.clip();
    let bottom = 414;
    for (let i = state.messages.length - 1; i >= 0 && bottom > 142; i--) {
      const { text, from } = state.messages[i];
      const me = from === 'me',
        css = me ? style.outgoing : style.incoming;
      const size = css?.fontSize ?? 17;
      c.font = '500 ' + size + 'px ' + fontFamily;
      const wrapped = lines(c, text, 235);
      const width = Math.max(...wrapped.map(l => c.measureText(l).width)) + 30;
      const height = 18 + wrapped.length * size * 1.3,
        x = me ? W - 14 - width : 14;
      rect(x, bottom - height, width, height, css?.backgroundColor ?? (me ? accent : muted), css?.borderRadius ?? 18);
      wrapped.forEach((l, j) =>
        label(l, x + 15, bottom - height + 9 + (j + 0.5) * size * 1.3, size, css?.color ?? (me ? white : ink))
      );
      bottom -= height + 8;
    }
    c.restore();
    rect(14, 432, 332, 45, muted, 22);
    label(state.draft || 'Message', 31, 454, 16, state.draft ? ink : dim, 500, 'left', 245);
    dot(321, 454, 18, accent);
    label('↑', 321, 453, 23, white, 700, 'center');
    keyboard();
  }

  c.save();
  c.setTransform(c.canvas.width / W, 0, 0, c.canvas.height / H, 0, 0);
  rect(0, 0, W, H, paper);
  const full = ['camera', 'clock', 'short_video'].includes(app);
  const horizontal = app === 'camera' && state.orientation === 'landscape';
  if (app === 'clock') {
    media(0, 0, W, H);
    label(time, 180, 163, 86, white, 500, 'center');
    label(state.date ?? 'Saturday, 19 December', 180, 94, 18, white, 500, 'center');
  } else if (app === 'messages') {
    messages();
  } else if (app === 'camera') {
    rect(0, 0, W, H, '#0c1015');
    c.save();
    const mode = state.recording ? 'Video' : state.scan ? 'Scan' : 'Photo';
    if (horizontal) {
      const left = state.hand === 'left';
      c.translate(left ? 0 : W, left ? H : 0);
      c.rotate(left ? -Math.PI / 2 : Math.PI / 2);
      media(144, 0, 492, 360);
      label('1×', left ? 186 : 594, 180, 16, white, 650, 'center');
      label(mode, left ? 677 : 103, 180, 17, '#ffdb68', 600, 'center');
    } else {
      media(0, 144, W, 492);
      label('1×', 180, 594, 16, white, 650, 'center');
      label(mode, 180, 103, 17, '#ffdb68', 600, 'center');
    }
    if (state.recording) {
      const elapsed = Math.max(0, Math.floor(t));
      const duration = [Math.floor(elapsed / 60), elapsed % 60].map(n => String(n).padStart(2, '0')).join(':');
      const x = horizontal ? H / 2 : W / 2;
      const y = horizontal ? 30 : 174;
      rect(x - 40, y - 14, 80, 28, '#c33237', 9);
      label(duration, x, y, 16, white, 700, 'center');
    }
    c.restore();
    for (const x of [126, 234])
      for (const y of [336, 444]) {
        rect(x, y + (y > 390 ? -16 : 0), 2, 18, '#ffdb68');
        rect(x + (x > 180 ? -16 : 0), y, 18, 2, '#ffdb68');
      }
    dot(180, 663, 35, white);
    dot(180, 663, 31, dark);
    if (state.recording) rect(164, 647, 32, 32, '#fb4848', 6);
    else dot(180, 663, state.shutter ? 22 : 28, white);
    if (!state.recording && state.shutter) rect(0, 144, W, 492, 'rgba(255,255,255,.32)');
  } else if (app === 'short_video') {
    const scroll = state.scroll ?? t * 0.36,
      page = Math.floor(scroll),
      offset = H * (scroll - page);
    media(0, -offset, W, H, 0, state.image, page);
    if (offset > 0) media(0, H - offset, W, H, 0, state.nextImage, page + 1);
    const shade = c.createLinearGradient(0, 490, 0, H);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,.8)');
    rect(0, 490, W, 290, shade);
    label('Following     Discover', 180, 77, 16, white, 650, 'center');
    avatar(316, 447, 22, state.author);
    for (const [j, s] of ['♥', '…', '↗'].entries()) label(s, 316, 523 + j * 58, 28, white, 700, 'center');
    label(state.author, 22, 633, 19, white, 700);
    block(state.caption, 22, 668, 252, 16, 2, white);
    rect(19, 723, 322, 3, '#ffffff55');
    rect(19, 723, (322 * (((t % 5) + 5) % 5)) / 5, 3, white);
  } else if (app === 'dating') {
    label('Nearby', 22, 83, 30, ink, 750);
    media(14, 117, 332, 486, 24, state.image, 1);
    if (!state.image) {
      // A procedural portrait for an unpopulated profile.
      c.save();
      c.beginPath();
      c.roundRect(14, 117, 332, 486, 24);
      c.clip();
      const hair = '#362739',
        skin = '#cf8059';
      dot(186, 304, 94, hair);
      dot(235, 215, 48, hair);
      rect(154, 318, 64, 126, skin, 30);
      dot(186, 539, 138, '#9b3b40');
      dot(186, 402, 32, skin);
      dot(120, 318, 15, skin);
      dot(252, 318, 15, skin);
      rect(121, 225, 129, 161, skin, 64);
      dot(156, 305, 5, hair);
      dot(211, 305, 5, hair);
      c.beginPath();
      c.arc(182, 330, 17, 0.25, Math.PI - 0.25);
      c.strokeStyle = hair;
      c.lineWidth = 3;
      c.stroke();
      for (let i = 0; i < 8; i++) dot(122 + i * 18, 240 + 18 * Math.cos(0.82 * i), 25, hair);
      const shade = c.createLinearGradient(0, 414, 0, 603);
      shade.addColorStop(0, 'rgba(10,15,28,0)');
      shade.addColorStop(1, '#172334');
      rect(14, 414, 332, 189, shade);
      c.restore();
    }
    label(state.profile, 35, 519, 29, white, 700, 'left', 290);
    label(state.location, 36, 559, 17, white);
    for (const [x, s, color] of [
      [121, '×', '#af3d51'],
      [239, '♥', accent],
    ]) {
      dot(x, 670, 36, color);
      label(s, x, 671, 30, white, 650, 'center');
    }
  } else if (app === 'assistant') {
    label('Assistant', 20, 81, 23, ink, 700);
    rect(70, 135, 272, 99, muted, 22);
    block(state.prompt, 88, 161, 238, 17, 3);
    dot(32, 282, 10, accent);
    label('Reply', 53, 282, 16, accent, 700);
    block(state.reply, 22, 327, 316, 18, 12);
    rect(15, 668, 330, 56, muted, 28);
    label(state.draft || 'Ask a question', 36, 696, 16, dim, 500, 'left', 240);
    dot(317, 696, 17, ink);
    label('↑', 317, 695, 22, white, 700, 'center');
  } else if (app === 'search') {
    label('Search', 22, 83, 28, ink, 700);
    rect(16, 123, 328, 52, muted, 26);
    label(state.query, 37, 149, 18, ink, 500, 'left', 285);
    label('All        Images        Places', 23, 212, 15, accent, 650);
    state.results.slice(0, 3).forEach(({ title, text }, i) => {
      const y = 247 + 151 * i;
      rect(19, y, 322, 1, muted);
      label(title, 22, y + 34, 22, accent, 600, 'left', 314);
      block(text, 22, y + 70, 311, 16, 3);
    });
  } else {
    const photo = app === 'photos',
      micro = app === 'microblog';
    label(photo ? 'Gallery' : micro ? 'Dispatches' : 'Friends', 20, 79, 28, ink, 750);
    rect(0, 111, W, 1, muted);
    avatar(40, 157, 22, state.author);
    label(state.author, 77, 147, 17, ink, 700);
    label(state.location, 77, 169, 14, dim);
    if (photo) media(0, 201, W, 389, 0, state.image, 3);
    else {
      block(state.caption, 21, 222, 316, micro ? 24 : 18, 3);
      media(20, 318, 320, 241, 16, state.image, micro ? 2 : 1);
    }
    label(
      photo ? '♥    ◯    ↗' : micro ? 'Reply      Share      Like' : 'Like        Comment        Share',
      21,
      620,
      17,
      accent,
      650
    );
    if (photo) block(state.caption, 21, 661, 316, 16, 3);
    else {
      rect(0, 656, W, 1, muted);
      label(state.comment ?? 'Save this walk for Sunday?', 21, 693, 17, dim);
    }
  }
  const status = full ? white : ink;
  if (!horizontal) {
    if (app !== 'clock') label(time, 52, 31, 13, status, 700, 'center');
    rect(287, 26, 23, 10, status, 3);
    for (let i = 0; i < 4; i++) rect(261 + 5 * i, 33 - 2 * i, 3, 3 + 2 * i, status, 1);
    rect(123, 754, 114, 4, status, 2);
  }
  c.restore();
}

export function createPhoneScreen({ canvas, ...options } = {}) {
  const surface =
    canvas ??
    (typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(W * 2, H * 2)
      : globalThis.document?.createElement('canvas'));
  if (!surface) throw TypeError('Supply a 2D canvas when running without a browser');
  if (!canvas) {
    surface.width = W * 2;
    surface.height = H * 2;
  }
  const ctx = surface.getContext('2d');
  const texture = new CanvasTexture(surface);
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  const state = { ...defaults, ...options };
  let frame;
  function sample(t = 0, { contacts = {}, ...view } = {}) {
    if (!Number.isFinite(t)) throw RangeError('Expected seconds');
    const config = { ...state, ...view };
    if (!PHONE_APPS.includes(config.app)) throw RangeError('Unknown screen ' + config.app);
    const time = timeOfDay(config.clock, t);
    const pressed = [];
    if (config.app === 'messages')
      for (const { u, v, lift, error } of Object.values(contacts)) {
        // A pad that lands a little beside its goal still presses the key.
        if (lift > 0.0005 || error > 0.002) continue;
        const hit = keys.find(k => Math.abs(k.u - u) <= k.width / 2 && Math.abs(k.v - v) <= k.height / 2);
        if (hit) pressed.push(hit.label);
      }
    frame = { ...config, time, t, pressed };
    draw(ctx, frame);
    texture.needsUpdate = true;
    return frame;
  }
  function set(changes) {
    const next = sample(frame.t, changes);
    Object.assign(state, changes);
    return next;
  }
  function send(text, from = 'me') {
    if (typeof text !== 'string' || !text.trim() || !['me', 'them'].includes(from))
      throw TypeError('Expected a local message and sender');
    return set({ app: 'messages', draft: '', messages: [...state.messages, { text, from }] });
  }
  sample();
  return {
    texture,
    sample,
    set,
    send,
    keys: phoneKeyboard,
    get frame() {
      return frame;
    },
    dispose: () => texture.dispose(),
  };
}
