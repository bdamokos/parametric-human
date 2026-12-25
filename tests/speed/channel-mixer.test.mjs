import assert from 'node:assert/strict';
import test from 'node:test';
import { createChannelMixer } from '../../src/solvers/channel-mixer.mjs';
import { spent } from '../support/work.mjs';

test('a frame costs no more after an hour of finished claims', () => {
  const layers = { speech: { priority: 1 } }, mixer = createChannelMixer({ layers }), short = createChannelMixer({ layers }), speech = () => ({});
  let asked = 0;
  for (let i = 0; i < 6000; i++) mixer.claim('speech', { channels: ['mouth'], at: i * .6, until: i * .6 + .5 }).release(i * .6 + .4);
  mixer.claim('speech', { channels: ['arms'], at: 0 }).release(3000);
  for (const m of [mixer, short]) m.claim('speech', { channels: ['mouth'], at: 3600 });
  const time = m => { const start = spent(); for (let i = 0; i < 4000; i++) asked += m.mix(3605 + i * 1e-4, {}, { speech }).morphs ? 1 : 0; return spent() - start; };
  time(short); time(mixer);
  const [a, b] = [Math.min(time(short), time(short), time(short)), Math.min(time(mixer), time(mixer), time(mixer))];
  assert.ok(b < 5 * a + 5, a + ' → ' + b);
});
