/*!
 * Copyright (c) 2026 Digital Bazaar, Inc.
 */
import {strict as assert} from 'node:assert';
import {CredentialsContainer} from '../../lib/CredentialsContainer.js';
import test from 'node:test';

// The one-click handoff window. `interact()` opens it with the user's click;
// `get()` and `store()` never do. The browser is replaced with the smallest
// `window` and `navigator` that the container reads.

const HANDOFF_URL = 'https://mediator.example/mediator/handoff';
const REQUEST = {web: {protocols: {interact: 'https://exchange.example/abc'}}};

// installs fake browser globals and returns the container with what it did
function setup({
  available = true, isActive = true, blocked = false, pending = false
} = {}) {
  const opened = [];
  const sent = [];
  globalThis.window = {
    innerWidth: 800, innerHeight: 600, screenX: 0, screenY: 0,
    open(url, name, features) {
      if(blocked) {
        return null;
      }
      const handle = {url, name, features, closed: false, close() {
        handle.closed = true;
      }};
      opened.push(handle);
      return handle;
    }
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: {userActivation: {isActive}}, configurable: true
  });
  const remote = {
    async get(...params) {
      sent.push(params);
      return pending ? new Promise(() => {}) :
        {dataType: 'VerifiablePresentation', data: {}};
    }
  };
  const injector = {define() {}, get: () => remote};
  const credentials = new CredentialsContainer(injector, {
    handoff: {url: HANDOFF_URL, available}
  });
  return {credentials, opened, sent};
}

test('the one-click flow opens a window and sends its nonce', async () => {
  const {credentials, opened, sent} = setup();
  await credentials._get(REQUEST, {handoff: true});
  assert.equal(opened.length, 1);
  const [url, nonce] = opened[0].url.split('#');
  assert.equal(url, HANDOFF_URL);
  assert.deepEqual(sent, [[REQUEST, {handoffNonce: nonce}]]);
});

test('the window is closed when the request ends', async () => {
  const {credentials, opened} = setup();
  await credentials._get(REQUEST, {handoff: true});
  assert.equal(opened[0].closed, true);
});

test('an abort closes the window and lets the next request open one',
  async () => {
    const {credentials, opened} = setup({pending: true});
    const controller = new AbortController();
    credentials._get(REQUEST, {handoff: true, signal: controller.signal});
    controller.abort();
    assert.equal(opened[0].closed, true);
    credentials._get(REQUEST, {handoff: true});
    assert.equal(opened.length, 2);
  });

test('get() opens no window and sends the request only', async () => {
  const {credentials, opened, sent} = setup();
  await credentials.get(REQUEST);
  assert.equal(opened.length, 0);
  assert.deepEqual(sent, [[REQUEST]]);
});

const NO_WINDOW_CASES = [
  ['the mediator did not ask for a window', {available: false}],
  ['there is no user activation', {isActive: false}],
  ['the browser blocks the window', {blocked: true}]
];
for(const [name, options] of NO_WINDOW_CASES) {
  test(`sends the request with no nonce when ${name}`, async () => {
    const {credentials, sent} = setup(options);
    await credentials._get(REQUEST, {handoff: true});
    assert.deepEqual(sent, [[REQUEST]]);
  });
}
