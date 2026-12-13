import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../chrome-extension/background.js', import.meta.url), 'utf8');
const formSource = readFileSync(new URL('../chrome-extension/rivas.js', import.meta.url), 'utf8');
const bridgeSource = readFileSync(new URL('../chrome-extension/option-finder.js', import.meta.url), 'utf8');

test('the local page bridge returns the extension version and connection capabilities', async () => {
  const posted = [];
  let listener;
  const origin = 'http://localhost:3000';
  const window = {
    addEventListener(type, callback) { listener = callback; },
    postMessage(message) { posted.push(message); },
  };
  runInNewContext(bridgeSource, {
    window, location: { origin },
    chrome: { runtime: {
      getManifest: () => ({ version: '1.1.3' }),
      async sendMessage() { return { ok: true, collateralSelection: true, tabReuse: true, deliveryAck: true }; },
    } },
  });
  await listener({ source: window, origin, data: { source: 'option-finder', type: 'rivas-ping', requestId: 'ping' } });
  assert.equal(posted[0].requestId, 'ping');
  assert.equal(posted[0].version, '1.1.3');
  assert.equal(posted[0].tabReuse, true);
  assert.equal(posted[0].deliveryAck, true);
});

function serviceWorker({ initialTabs, minimizedWindows = [], deliveryReply = { accepted: true } } = {}) {
  const session = new Map();
  const tabs = initialTabs ?? [{ id: 25, windowId: 2, url: 'https://rivas.irfarabi.com/', active: false }];
  const delivered = [];
  const activated = [];
  const windowUpdates = [];
  let listener;
  let sequence = 0;
  let now = 1000;
  const chrome = {
    storage: { session: {
      async get(key) { return { [key]: session.get(key) }; },
      async set(values) { Object.entries(values).forEach(([key, value]) => session.set(key, value)); },
      async remove(key) { session.delete(key); },
    } },
    tabs: {
      async query({ windowId }) { return tabs.filter((tab) => windowId === undefined || tab.windowId === windowId); },
      async create(options) {
        const tab = { id: tabs.length + 30, ...options };
        tabs.push(tab);
        return tab;
      },
      async update(id) { activated.push(id); },
      async sendMessage(id, message) {
        delivered.push({ id, message });
        return { ...deliveryReply, draftId: message.draft.id };
      },
      onRemoved: { addListener() {} },
    },
    windows: {
      async get(id) { return { state: minimizedWindows.includes(id) ? 'minimized' : 'normal' }; },
      async update(id, options) { windowUpdates.push({ id, options }); },
    },
    runtime: { onMessage: { addListener(callback) { listener = callback; } } },
  };
  runInNewContext(source, {
    chrome, URL,
    crypto: { randomUUID: () => String(++sequence) },
    Date: { now: () => now },
  });
  const send = (message, sender) => new Promise((resolve) => {
    if (listener(message, sender, resolve) === false) resolve(null);
  });
  return { send, delivered, activated, windowUpdates, tabs, session, advance: (ms) => { now += ms; } };
}

const finder = { url: 'http://localhost:3000/', frameId: 0, tab: { id: 10, windowId: 2 } };
const rivas = { url: 'https://rivas.irfarabi.com/', frameId: 0, tab: { id: 25, windowId: 2 } };
const order = { ticker: 'ضهرم۱۰۰۰', side: 'buy', price: 500, quantity: 20 };

test('only requests from Option Finder can create valid drafts and reuse the Rivas tab', async () => {
  const worker = serviceWorker();
  assert.equal((await worker.send({ type: 'rivas-prepare', order }, { ...finder, url: 'https://example.com' })), null);
  assert.equal((await worker.send({ type: 'rivas-prepare', order }, { ...finder, url: 'http://localhost:4000/' })), null);
  assert.equal((await worker.send({ type: 'rivas-prepare', order: { ...order, quantity: -1 } }, finder)).ok, false);
  assert.equal((await worker.send({ type: 'rivas-prepare', order }, finder)).ok, true);
  assert.equal(worker.tabs.length, 1);
  assert.deepEqual(worker.activated, [25]);
  const { draft } = await worker.send({ type: 'rivas-pending' }, rivas);
  assert.equal(draft.ticker, order.ticker);
  assert.equal(draft.side, order.side);
  assert.equal(draft.price, order.price);
  assert.equal(draft.quantity, order.quantity);
  assert.equal(worker.delivered[0].message.draft.id, draft.id);
});

test('an existing Rivas tab in another Chrome window is reused and focused', async () => {
  const worker = serviceWorker({
    initialTabs: [{ id: 25, windowId: 7, url: 'https://rivas.irfarabi.com/', active: true }],
    minimizedWindows: [7],
  });
  assert.equal((await worker.send({ type: 'rivas-ping' }, finder)).tabReuse, true);
  for (const side of ['buy', 'sell']) {
    assert.equal((await worker.send({ type: 'rivas-prepare', order: { ...order, side } }, finder)).ok, true);
  }
  assert.equal(worker.tabs.length, 1);
  assert.deepEqual(worker.activated, [25, 25]);
  assert.equal(worker.windowUpdates[0].id, 7);
  assert.equal(worker.windowUpdates[0].options.state, 'normal');
  assert.equal(worker.windowUpdates[1].options.focused, true);
});

test('an existing Rivas tab must acknowledge the draft or request a refresh', async () => {
  const worker = serviceWorker({ deliveryReply: null });
  const result = await worker.send({ type: 'rivas-prepare', order }, finder);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'rivas-refresh-required');
  assert.equal(result.draftQueued, true);
  assert.equal((await worker.send({ type: 'rivas-pending' }, rivas)).draft.quantity, order.quantity);
});

test('when no Rivas tab exists, only one is opened and reused by later requests', async () => {
  const worker = serviceWorker({ initialTabs: [] });
  await worker.send({ type: 'rivas-prepare', order }, finder);
  await worker.send({ type: 'rivas-prepare', order }, finder);
  assert.equal(worker.tabs.length, 1);
  assert.deepEqual(worker.activated, [30, 30]);
});

test('a newer draft cannot be consumed by an older request, and stale drafts expire', async () => {
  const worker = serviceWorker();
  await worker.send({ type: 'rivas-prepare', order }, finder);
  const first = (await worker.send({ type: 'rivas-pending' }, rivas)).draft;
  await worker.send({ type: 'rivas-prepare', order: { ...order, side: 'sell', price: 300 } }, finder);
  const second = (await worker.send({ type: 'rivas-pending' }, rivas)).draft;
  await worker.send({ type: 'rivas-consume', id: first.id }, rivas);
  assert.equal((await worker.send({ type: 'rivas-pending' }, rivas)).draft.id, second.id);
  worker.advance(5 * 60 * 1000);
  assert.equal((await worker.send({ type: 'rivas-pending' }, rivas)).draft, null);
  assert.equal(worker.session.size, 0);
});

test('Bull Call Spread sell draft preserves the exact long call used as collateral', async () => {
  const worker = serviceWorker();
  const sell = { ...order, side: 'sell', ticker: 'ضهرم۲۰۰۰', collateralTicker: order.ticker };
  assert.equal((await worker.send({ type: 'rivas-ping' }, finder)).collateralSelection, true);
  assert.equal((await worker.send({ type: 'rivas-prepare', order: sell }, finder)).ok, true);
  const { draft } = await worker.send({ type: 'rivas-pending' }, rivas);
  assert.equal(draft.collateralTicker, order.ticker);
  assert.equal((await worker.send({ type: 'rivas-prepare', order: { ...order, collateralTicker: order.ticker } }, finder)).ok, false);
  assert.equal((await worker.send({ type: 'rivas-prepare', order: { ...sell, collateralTicker: sell.ticker } }, finder)).ok, false);
});

function formPage({ ticker = order.ticker, side = 'buy', request = order, collateralQuantity = 20 } = {}) {
  let nextPosition = 0;
  const geometry = new Map();
  class Element {
    constructor(text = '', attributes = {}) {
      this.ownText = text;
      this.attributes = attributes;
      this.children = [];
      this.parentElement = null;
      this.dataset = {};
      this.style = {};
      this.clickCount = 0;
      this.coordinate = ++nextPosition;
      geometry.set(this.coordinate, this);
    }
    get innerText() { return [this.ownText, ...this.children.map((child) => child.innerText)].join(' '); }
    get textContent() { return this.innerText; }
    set textContent(value) { this.ownText = value; }
    appendChild(child) { child.parentElement = this; this.children.push(child); }
    getClientRects() { return [1]; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    contains(element) { return element === this || this.children.some((child) => child.contains(element)); }
    click() { this.clickCount++; this.onClick?.(); }
    matches() { return false; }
    scrollIntoView() {}
    getBoundingClientRect() { return { left: this.coordinate, top: 0, width: 0, height: 0 }; }
    querySelectorAll(selector) {
      return this.children.flatMap((child) => [
        ...(selector.startsWith('h1') && child.kind === 'heading' ||
          selector.startsWith('button') && child.kind === 'button' ||
          selector.startsWith('span,div') ||
          selector === 'input' && child instanceof Input ? [child] : []),
        ...child.querySelectorAll(selector),
      ]);
    }
    addEventListener() {}
  }
  class Input extends Element {
    constructor(label) {
      super('', { 'aria-label': label });
      this.type = 'text';
      this.current = '0';
    }
    get value() { return this.current; }
    set value(value) { this.current = value; }
    focus() {}
    dispatchEvent() {}
  }
  const body = new Element();
  const form = new Element();
  const heading = new Element(`ارسال سفارش ( ${ticker} )`);
  heading.kind = 'heading';
  const submit = new Element(side === 'buy' ? 'ارسال خرید' : 'ارسال فروش');
  submit.kind = 'button';
  const price = new Input('قیمت (ریال)');
  const quantity = new Input('تعداد');
  for (const child of [heading, price, quantity, submit]) form.appendChild(child);
  body.appendChild(form);
  let collateralConfirm;
  let position;
  let otherPosition;
  let collateralSummary;
  if (request.collateralTicker) {
    const control = new Element();
    const label = new Element('انتخاب روش تضمین:');
    collateralSummary = new Element('وجه نقد');
    const open = new Element('...');
    open.kind = 'button';
    for (const child of [label, collateralSummary, open]) control.appendChild(child);
    form.appendChild(control);
    const dialog = new Element();
    const dialogTitle = new Element('انتخاب روش تضمین');
    const cash = new Element('وجه نقد');
    const positions = new Element('موقعیت');
    position = new Element();
    const tickerLabel = new Element(request.collateralTicker);
    const badge = new Element('خرید');
    position.appendChild(tickerLabel);
    position.appendChild(badge);
    position.onClick = () => { badge.textContent = String(collateralQuantity); };
    otherPosition = new Element();
    otherPosition.appendChild(new Element('ضهرم9999'));
    otherPosition.appendChild(new Element('خرید'));
    positions.appendChild(position);
    positions.appendChild(otherPosition);
    collateralConfirm = new Element('تایید');
    collateralConfirm.kind = 'button';
    for (const child of [dialogTitle, cash, positions, collateralConfirm]) dialog.appendChild(child);
    open.onClick = () => body.appendChild(dialog);
    collateralConfirm.onClick = () => {
      body.children = body.children.filter((child) => child !== dialog);
      collateralSummary.textContent = 'موقعیت';
    };
  }
  const overlay = new Map();
  const shadow = {
    querySelector() { return new Element(); },
    getElementById(id) {
      if (!overlay.has(id)) overlay.set(id, new Element());
      return overlay.get(id);
    },
  };
  const document = {
    body, title: ticker, documentElement: body,
    querySelectorAll: (selector) => body.querySelectorAll(selector),
    getElementById: () => null,
    elementFromPoint: (x) => geometry.get(x),
    createElement() { const element = new Element(); element.attachShadow = () => shadow; return element; },
  };
  const consumed = [];
  let clock = Date.now();
  const draft = { ...request, id: 'fixture', expiresAt: clock + 60_000 };
  let rivasListener;
  runInNewContext(formSource, {
    document, HTMLElement: Element, HTMLInputElement: Input,
    getComputedStyle: () => ({ visibility: 'visible' }), Event,
    Date: { now: () => clock },
    setInterval: () => 1, clearInterval() {}, setTimeout: (callback, delay) => { clock += delay; callback(); },
    chrome: { runtime: {
      onMessage: { addListener(callback) { rivasListener = callback; } },
      async sendMessage(message) {
        if (message.type === 'rivas-pending') return { draft };
        if (message.type === 'rivas-consume') consumed.push(message.id);
        return { ok: true };
      },
    } },
  });
  return { price, quantity, submit, consumed, position, otherPosition, collateralConfirm, collateralSummary, overlay, rivasListener };
}

test('the Rivas content script acknowledges an incoming draft', () => {
  const page = formPage({ ticker: 'نماد دیگر' });
  let reply;
  const next = { ...order, id: 'next', expiresAt: Date.now() + 60_000 };
  const handled = page.rivasListener({ type: 'rivas-draft', draft: next }, {}, (value) => { reply = value; });
  assert.equal(handled, false);
  assert.equal(reply.accepted, true);
  assert.equal(reply.draftId, 'next');
});

test('the extension fills a verified buy form without activating its submit button', async () => {
  const page = formPage();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.price.value, '500');
  assert.equal(page.quantity.value, '20');
  assert.equal(page.submit.clickCount, 0);
  assert.deepEqual(page.consumed, ['fixture']);
});

test('the extension does not fill the order form of a different symbol or side', async () => {
  const page = formPage({ ticker: 'ضهرم۲۰۰۰' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.price.value, '0');
  assert.equal(page.quantity.value, '0');
  assert.equal(page.submit.clickCount, 0);
  assert.deepEqual(page.consumed, []);
});

test('the correct Bull Call Spread position is selected and confirmed before the order is ready', async () => {
  const request = { ...order, side: 'sell', ticker: 'ضهرم۲۰۰۰', collateralTicker: order.ticker };
  const page = formPage({ ticker: request.ticker, side: 'sell', request });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.position.clickCount, 1);
  assert.equal(page.otherPosition.clickCount, 0);
  assert.equal(page.collateralConfirm.clickCount, 1);
  assert.equal(page.collateralSummary.textContent, 'موقعیت');
  assert.equal(page.submit.clickCount, 0);
  assert.deepEqual(page.consumed, ['fixture']);
});

test('insufficient position quantity is never confirmed as completed collateral', async () => {
  const request = { ...order, side: 'sell', ticker: 'ضهرم۲۰۰۰', collateralTicker: order.ticker };
  const page = formPage({ ticker: request.ticker, side: 'sell', request, collateralQuantity: 10 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.position.clickCount, 1);
  assert.equal(page.collateralConfirm.clickCount, 0);
  assert.equal(page.submit.clickCount, 0);
  assert.deepEqual(page.consumed, []);
});
