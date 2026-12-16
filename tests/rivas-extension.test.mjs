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

function serviceWorker({ initialTabs, minimizedWindows = [], deliveryReply = { accepted: true, strategyCollateralSelection: true } } = {}) {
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

test('rapid duplicate prepare clicks do not deliver the same draft twice', async () => {
  const worker = serviceWorker();
  const draft = { side: 'buy', ticker: 'TEST', price: 100, quantity: 1 };
  await worker.send({ type: 'rivas-prepare', order: draft }, finder);
  await worker.send({ type: 'rivas-prepare', order: draft }, finder);
  assert.equal(worker.delivered.length, 1);
  worker.advance(1501);
  await worker.send({ type: 'rivas-prepare', order: draft }, finder);
  assert.equal(worker.delivered.length, 2);
});
const rivas = { url: 'https://rivas.irfarabi.com/', frameId: 0, tab: { id: 25, windowId: 2 } };
const order = { ticker: 'ضهرم۱۰۰۰', side: 'buy', price: 500, quantity: 20 };

test('Conversion legs keep separate quantities and never use the put as long-call collateral', async () => {
  const worker = serviceWorker();
  const legs = [
    { ticker: 'اهرم', side: 'buy', price: 12000, quantity: 2000 },
    { ticker: 'طهرم۱۰۰۰', side: 'buy', price: 400, quantity: 3 },
    { ticker: 'ضهرم۱۰۰۰', side: 'sell', price: 500, quantity: 2 },
  ];
  for (const leg of legs) {
    assert.equal((await worker.send({ type: 'rivas-prepare', order: leg }, finder)).ok, true);
    const { draft } = await worker.send({ type: 'rivas-pending' }, rivas);
    assert.equal(draft.ticker, leg.ticker);
    assert.equal(draft.side, leg.side);
    assert.equal(draft.price, leg.price);
    assert.equal(draft.quantity, leg.quantity);
    assert.equal(draft.collateralTicker, undefined);
  }
  assert.equal(worker.tabs.length, 1);
});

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
  worker.advance(1501);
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

function formPage({ ticker = order.ticker, side = 'buy', request = order, collateralQuantity = 20, stockQuantity = 20000, initialMethod = 'cash', ignoreMethodClick = false, confirmedSummary, submitSuffix = '', hidden = false, resetPriceOnce = false, alwaysResetPrice = false, ignoreFirstOpen = false, searchScenario, runtimeFailure } = {}) {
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
          selector === 'input' && child instanceof Input ||
          selector.startsWith('input[type=') && child.kind === 'radio' ? [child] : []),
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
    dispatchEvent(event) { this.onInput?.(event); }
  }
  const body = new Element();
  const form = new Element();
  const heading = new Element(`ارسال سفارش ( ${ticker} )`);
  heading.kind = 'heading';
  const submit = new Element((side === 'buy' ? 'ارسال خرید' : 'ارسال فروش') + submitSuffix);
  submit.kind = 'button';
  const price = new Input('قیمت (ریال)');
  const quantity = new Input('تعداد');
  if (resetPriceOnce || alwaysResetPrice) price.onInput = () => { price.current = '0'; if (!alwaysResetPrice) price.onInput = null; };
  for (const child of [heading, price, quantity, submit]) form.appendChild(child);
  body.appendChild(form);
  const opener = new Element(side === 'buy' ? 'خرید' : 'فروش');
  opener.kind = 'button';
  if (ignoreFirstOpen) {
    body.children = [];
    body.appendChild(opener);
    opener.onClick = () => { if (opener.clickCount > 1) body.appendChild(form); };
  }
  let collateralConfirm;
  let position;
  let otherPosition;
  let collateralSummary;
  const methodRadios = {};
  const spec = request.collateral ?? (request.collateralTicker ? { kind: 'option', ticker: request.collateralTicker } : null);
  if (spec) {
    const control = new Element();
    const label = new Element('انتخاب روش تضمین:');
    collateralSummary = new Element(initialMethod === 'stock' ? `سهم پایه ${stockQuantity}` : initialMethod === 'option' ? 'موقعیت' : 'وجه نقد');
    const open = new Element('...');
    open.kind = 'button';
    for (const child of [label, collateralSummary, open]) control.appendChild(child);
    form.appendChild(control);
    const dialog = new Element();
    const dialogTitle = new Element('انتخاب روش تضمین');
    let selectedMethod = initialMethod;
    function method(kind, label, amount) {
      const row = new Element();
      row.appendChild(new Element(label));
      row.appendChild(new Element(amount));
      const radio = new Element();
      radio.kind = 'radio';
      radio.checked = initialMethod === kind;
      methodRadios[kind] = radio;
      row.appendChild(radio);
      radio.onClick = row.onClick = () => {
        if (ignoreMethodClick) return;
        selectedMethod = kind;
        Object.entries(methodRadios).forEach(([key, item]) => { item.checked = key === kind; });
      };
      return row;
    }
    const cash = method('cash', 'وجه نقد', '24,310,000 ریال');
    const stock = method('stock', 'سهم پایه', `${stockQuantity.toLocaleString('en-US')} سهم`);
    const positions = new Element('موقعیت');
    position = new Element();
    const tickerLabel = new Element(spec.ticker ?? 'ضهرم1000');
    const badge = new Element('خرید');
    position.appendChild(tickerLabel);
    position.appendChild(badge);
    position.onClick = () => { badge.textContent = String(collateralQuantity); selectedMethod = 'option'; Object.values(methodRadios).forEach(radio => { radio.checked = false; }); };
    otherPosition = new Element();
    otherPosition.appendChild(new Element('ضهرم9999'));
    otherPosition.appendChild(new Element('خرید'));
    positions.appendChild(position);
    positions.appendChild(otherPosition);
    collateralConfirm = new Element('تایید');
    collateralConfirm.kind = 'button';
    for (const child of [dialogTitle, cash, stock, positions, collateralConfirm]) dialog.appendChild(child);
    open.onClick = () => body.appendChild(dialog);
    collateralConfirm.onClick = () => {
      body.children = body.children.filter((child) => child !== dialog);
      collateralSummary.textContent = confirmedSummary ?? (selectedMethod === 'stock' ? `سهم پایه ${stockQuantity.toLocaleString('en-US')}` : selectedMethod === 'cash' ? 'وجه نقد 24,310,000' : 'موقعیت');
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
  const lifecycle = new Map();
  const addEventListener = (name, callback) => lifecycle.set(name, callback);
  const document = {
    body, title: ticker, documentElement: body,
    visibilityState: hidden ? 'hidden' : 'visible',
    hasFocus: () => document.visibilityState === 'visible',
    addEventListener,
    querySelectorAll: (selector) => body.querySelectorAll(selector),
    getElementById: () => null,
    elementFromPoint: (x) => geometry.get(x),
    createElement() { const element = new Element(); element.attachShadow = () => shadow; return element; },
  };
  const searchRows = [];
  if (searchScenario) {
    body.children = [];
    document.title = 'نماد قبلی';
    const search = new Input('جستجوی نماد');
    search.getBoundingClientRect = () => ({ left: 400, right: 540, top: 20, bottom: 60, width: 140, height: 40 });
    body.appendChild(search);
    const symbols = searchScenario === 'ambiguous' ? [ticker, ticker] : searchScenario === 'wrong' ? ['ضهرم9999'] : [ticker];
    for (const [index, symbol] of symbols.entries()) {
      const row = new Element();
      const label = new Element();
      // Separate text children reproduce a ticker split by styled spans.
      label.appendChild(new Element(symbol.slice(0, -4)));
      label.appendChild(new Element(symbol.slice(-4)));
      row.appendChild(label);
      row.appendChild(new Element('اختیار خرید - 1405/10/09 - 650'));
      const top = 65 + index * 75;
      row.getBoundingClientRect = () => ({ left: 10, right: 550, top, bottom: top + 70, width: 540, height: 70 });
      label.getBoundingClientRect = () => ({ left: 430, right: 530, top, bottom: top + 25, width: 100, height: 25 });
      // Pointer events are handled by the enclosing result row.
      geometry.set(480, row);
      geometry.set(280, row);
      row.onClick = () => { document.title = ticker; body.children = [form]; };
      searchRows.push(row);
      body.appendChild(row);
    }
    if (searchScenario === 'ambiguous') {
      // Distinct rows each receive hit tests at their own vertical position.
      document.elementFromPoint = (x, y) => searchRows.find(row => {
        const rect = row.getBoundingClientRect();
        return y >= rect.top && y <= rect.bottom;
      }) ?? geometry.get(x);
    }
  }
  const consumed = [];
  let clock = Date.now();
  const draft = { ...request, id: 'fixture', expiresAt: clock + 60_000 };
  let rivasListener;
  let interval;
  const tick = async () => { clock += 350; await interval?.(); };
  const runtime = {
    id: 'fixture-extension',
    onMessage: { addListener(callback) { rivasListener = callback; } },
    sendMessage(message) {
      if (runtimeFailure === 'throw') throw new Error('Extension context invalidated.');
      if (runtimeFailure === 'reject') return Promise.reject(new Error('Extension context invalidated.'));
      if (message.type === 'rivas-pending') return Promise.resolve({ draft });
      if (message.type === 'rivas-consume') consumed.push(message.id);
      return Promise.resolve({ ok: true });
    },
  };
  runInNewContext(formSource, {
    document, window: { addEventListener }, HTMLElement: Element, HTMLInputElement: Input,
    getComputedStyle: () => ({ visibility: 'visible' }), Event,
    Date: { now: () => clock },
    setInterval(callback) { interval = callback; queueMicrotask(() => void tick()); return 1; },
    clearInterval() { interval = null; }, setTimeout: (callback, delay) => { clock += delay; callback(); },
    chrome: { runtime },
  });
  return { price, quantity, submit, opener, searchRows, consumed, methodRadios, position, otherPosition, collateralConfirm, collateralSummary, overlay, rivasListener, tick,
    invalidate() { runtime.id = undefined; },
    activate() { document.visibilityState = 'visible'; lifecycle.get('visibilitychange')(); lifecycle.get('focus')(); },
  };
}

test('invalidated extension messaging handles synchronous throws and Promise rejections', async () => {
  for (const runtimeFailure of ['throw', 'reject']) {
    const page = formPage({ runtimeFailure });
    await new Promise(resolve => setImmediate(resolve));
    assert.match(page.overlay.get('status').textContent, /همین تب ریواس و تب داشبورد را تازه‌سازی کن/);
    assert.equal(page.overlay.get('retry').disabled, true);
    assert.equal(page.price.value, '0');
    assert.equal(page.quantity.value, '0');
    assert.deepEqual(page.consumed, []);
    assert.equal(page.submit.clickCount, 0);
  }
});

test('extension reload stops a queued draft before any further form interactions', async () => {
  const page = formPage({ hidden: true });
  await new Promise(resolve => setImmediate(resolve));
  page.invalidate();
  await page.tick();
  page.activate();
  await page.tick();
  assert.match(page.overlay.get('status').textContent, /تازه‌سازی کن/);
  assert.equal(page.price.value, '0');
  assert.equal(page.quantity.value, '0');
  assert.deepEqual(page.consumed, []);
  assert.equal(page.submit.clickCount, 0);
});

test('a draft received in a background tab waits and fills after activation in the same window', async () => {
  const page = formPage({ hidden: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.price.value, '0');
  assert.equal(page.quantity.value, '0');
  assert.deepEqual(page.consumed, []);
  page.activate();
  await page.tick();
  assert.equal(page.price.value, '500');
  assert.equal(page.quantity.value, '20');
  assert.deepEqual(page.consumed, ['fixture']);
  assert.equal(page.submit.clickCount, 0);
  page.activate();
  await page.tick();
  assert.deepEqual(page.consumed, ['fixture']);
});

test('a form reset during tab activation retries field entry without submitting', async () => {
  const page = formPage({ resetPriceOnce: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(page.consumed, []);
  await page.tick();
  assert.equal(page.price.value, '500');
  assert.equal(page.quantity.value, '20');
  assert.deepEqual(page.consumed, ['fixture']);
  assert.equal(page.submit.clickCount, 0);
});

test('a dropped open-form click is retried once the page can handle it', async () => {
  const page = formPage({ ignoreFirstOpen: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.opener.clickCount, 1);
  for (let i = 0; i < 6; i++) await page.tick();
  assert.equal(page.opener.clickCount, 2);
  assert.deepEqual(page.consumed, ['fixture']);
  assert.equal(page.submit.clickCount, 0);
});

test('a wide Rivas search result with split ticker text and a non-clickable label is selected', async () => {
  const page = formPage({ searchScenario: 'wide' });
  await new Promise(resolve => setImmediate(resolve));
  await page.tick();
  assert.equal(page.searchRows[0].clickCount, 1);
  await page.tick();
  assert.equal(page.price.value, '500');
  assert.equal(page.quantity.value, '20');
  assert.deepEqual(page.consumed, ['fixture']);
  assert.equal(page.submit.clickCount, 0);
});

test('search never selects a different ticker or ambiguous duplicate results', async () => {
  for (const searchScenario of ['wrong', 'ambiguous']) {
    const page = formPage({ searchScenario });
    await new Promise(resolve => setImmediate(resolve));
    for (let i = 0; i < 6; i++) await page.tick();
    assert.ok(page.searchRows.every(row => row.clickCount === 0));
    assert.deepEqual(page.consumed, []);
    assert.equal(page.submit.clickCount, 0);
  }
});

test('persistent field resets stop after three attempts and focus does not restart a failed draft', async () => {
  const page = formPage({ alwaysResetPrice: true });
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 4; i++) await page.tick();
  assert.match(page.overlay.get('status').textContent, /تأیید نشد/);
  page.activate();
  await page.tick();
  assert.deepEqual(page.consumed, []);
  assert.equal(page.submit.clickCount, 0);
});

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
  page.activate();
  await page.tick();
  assert.equal(page.position.clickCount, 1);
  assert.equal(page.collateralConfirm.clickCount, 0);
});

test('Conversion drafts preserve explicit stock, option and cash collateral and reject invalid combinations', async () => {
  const worker = serviceWorker();
  assert.equal((await worker.send({ type: 'rivas-ping' }, finder)).strategyCollateralSelection, true);
  const sell = { ...order, side: 'sell' };
  for (const collateral of [
    { kind: 'stock', ticker: 'اهرم', quantity: 20000 },
    { kind: 'option', ticker: 'ضهرم900', quantity: 20 },
    { kind: 'cash' },
  ]) {
    assert.equal((await worker.send({ type: 'rivas-prepare', order: { ...sell, collateral } }, finder)).ok, true);
    const { draft } = await worker.send({ type: 'rivas-pending' }, rivas);
    assert.equal(JSON.stringify(draft.collateral), JSON.stringify(collateral));
    assert.equal(draft.collateralTicker, undefined);
  }
  for (const invalid of [
    { ...sell, collateral: { kind: 'unknown' } },
    { ...order, collateral: { kind: 'cash' } },
    { ...sell, collateral: { kind: 'cash', ticker: 'اهرم' } },
    { ...sell, collateral: { kind: 'stock', ticker: '', quantity: 20000 } },
    { ...sell, collateral: { kind: 'stock', ticker: 'اهرم', quantity: 0 } },
    { ...sell, collateral: { kind: 'option', ticker: 'ضهرم900', quantity: 19 } },
    { ...sell, collateral: { kind: 'option', ticker: sell.ticker, quantity: 20 } },
    { ...sell, collateral: { kind: 'cash' }, collateralTicker: 'ضهرم900' },
  ]) assert.equal((await worker.send({ type: 'rivas-prepare', order: invalid }, finder)).ok, false);
});

test('an old Rivas script cannot silently ignore the selected Conversion collateral', async () => {
  const worker = serviceWorker({ deliveryReply: { accepted: true } });
  const sell = { ...order, side: 'sell', collateral: { kind: 'cash' } };
  const result = await worker.send({ type: 'rivas-prepare', order: sell }, finder);
  assert.equal(worker.delivered[0].message.type, 'rivas-strategy-draft');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'rivas-refresh-required');
});

test('Conversion selects stock with the exact covered share quantity and verifies the confirmed method', async () => {
  const request = { ...order, side: 'sell', collateral: { kind: 'stock', ticker: 'اهرم', quantity: 20000 } };
  const page = formPage({ side: 'sell', request, submitSuffix: ' و بستن' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.methodRadios.stock.checked, true);
  assert.equal(page.methodRadios.cash.checked, false);
  assert.equal(page.collateralConfirm.clickCount, 1);
  assert.equal(page.collateralSummary.textContent, 'سهم پایه 20,000');
  assert.equal(page.submit.clickCount, 0);
  assert.deepEqual(page.consumed, ['fixture']);
});

test('Conversion explicitly selects cash even when the previous form uses stock', async () => {
  const request = { ...order, side: 'sell', collateral: { kind: 'cash' } };
  const page = formPage({ side: 'sell', request, initialMethod: 'stock' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.methodRadios.cash.checked, true);
  assert.equal(page.collateralConfirm.clickCount, 1);
  assert.equal(page.submit.clickCount, 0);
  assert.deepEqual(page.consumed, ['fixture']);
});

test('explicit option collateral selects the named long call rather than any available position', async () => {
  const request = { ...order, side: 'sell', collateral: { kind: 'option', ticker: 'ضهرم900', quantity: 20 } };
  const page = formPage({ side: 'sell', request });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.position.clickCount, 1);
  assert.equal(page.otherPosition.clickCount, 0);
  assert.equal(page.collateralConfirm.clickCount, 1);
  assert.equal(page.submit.clickCount, 0);
  assert.deepEqual(page.consumed, ['fixture']);
});

test('wrong stock quantity, unchanged radio, or incorrect confirmed method never completes the draft', async () => {
  const request = { ...order, side: 'sell', collateral: { kind: 'stock', ticker: 'اهرم', quantity: 20000 } };
  for (const change of [{ stockQuantity: 10000 }, { ignoreMethodClick: true }, { confirmedSummary: 'وجه نقد 24,310,000' }]) {
    const page = formPage({ side: 'sell', request, ...change });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(page.consumed, []);
    assert.equal(page.submit.clickCount, 0);
    if (!change.confirmedSummary) assert.equal(page.collateralConfirm.clickCount, 0);
  }
});
