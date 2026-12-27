import assert from 'node:assert/strict';
import test from 'node:test';
import {deliver, beatMs} from '../delivery.mjs';

const line = (text, note, mode = 'natural') =>
  deliver([text.toLowerCase(), 'af_heart', 1, 200], text, note, mode);

test('standard preserves the cast cue', () => {
  assert.deepEqual(line('Wait!', '(angrily)', 'standard'), ['wait!', 'af_heart', 1, 200]);
  assert.equal(beatMs('(beat)', 'standard'), 0);
});

test('repeatable pacing and punctuation', () => {
  assert.deepEqual(line('Stop!'), line('Stop!'));
  assert.ok(line('Stop!')[4] > 0);
  assert.ok(line('Really?')[0].endsWith('?'));
  assert.ok(line('Really?')[3] > 200);
  assert.ok(line('Well…')[3] > 500);
  assert.equal(line('I was—')[3], 30);
  assert.equal(line('I was—')[0], 'i was');
  assert.deepEqual(line('You said WHAT?')[6][1], [2]);
  assert.equal(beatMs('(beat)', 'natural'), 550);
  assert.equal(beatMs('(long pause)', 'expressive'), 1500);
});

test('acting cues stay silent and apply only in Expressive', () => {
  assert.deepEqual(line('Hello.', '(angrily)'), line('Hello.'));
  const read = note => line('Hello.', note, 'expressive');
  for (const note of ['(whispering)', '(under her breath)']) {
    assert.equal(read(note)[0], 'hello.');
    assert.ok(read(note)[4] < -4);
  }
  assert.ok(read('(angrily)')[4] > 2);
  assert.ok(read('(nervously)')[2] > 1);
  assert.ok(read('(hesitating)')[2] < 1);
  assert.equal(read('(hesitating)')[6][0], 'hesitate');
});
