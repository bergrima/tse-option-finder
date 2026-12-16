(() => {
  const bidi = /[\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
  const normalize = (value) => String(value ?? '').normalize('NFKC')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replaceAll('ي', 'ی').replaceAll('ك', 'ک').replace(bidi, '').replace(/\s/g, '');
  const sideLabel = (side) => side === 'buy' ? 'خرید' : 'فروش';
  const visible = (element) => element instanceof HTMLElement && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== 'hidden';
  const editable = (element) => visible(element) && element instanceof HTMLInputElement &&
    ['text', 'number', 'tel', 'search'].includes(element.type) && !element.disabled && !element.readOnly;
  const text = (element) => normalize(element.innerText ?? element.textContent);
  const numberValue = (input) => Number(normalize(input.value).replace(/[٬,]/g, '').replaceAll('٫', '.'));
  const buttons = (root) => Array.from(root.querySelectorAll('button, [role="button"]')).filter(visible);

  function exactButton(root, label) {
    const matches = buttons(root).filter((button) => text(button) === normalize(label));
    return matches.length === 1 ? matches[0] : null;
  }

  function inputLabels(input) {
    const labelledBy = (input.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? '');
    return [input.getAttribute('aria-label'), input.placeholder, input.title,
      ...Array.from(input.labels ?? [], (label) => label.textContent), ...labelledBy].map(normalize);
  }

  function findInput(root, label) {
    const expected = normalize(label);
    const inputs = Array.from(root.querySelectorAll('input')).filter(editable);
    const named = inputs.filter((input) => inputLabels(input).includes(expected));
    if (named.length === 1) return named[0];
    if (named.length > 1) return null;

    // Some versions render the label in a wrapper beside the input.
    const nearby = inputs.filter((input) => {
      let parent = input.parentElement;
      for (let level = 0; parent && level < 4 && root.contains(parent); level++, parent = parent.parentElement) {
        if (Array.from(parent.querySelectorAll('input')).filter(editable).length !== 1) break;
        if (Array.from(parent.querySelectorAll('label, span, div, p')).some((node) => visible(node) && text(node) === expected)) return true;
      }
      return false;
    });
    return nearby.length === 1 ? nearby[0] : null;
  }

  function orderForms() {
    const result = [];
    for (const heading of document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')) {
      if (!visible(heading)) continue;
      const match = /^ارسالسفارش\((.+)\)$/.exec(text(heading));
      if (!match) continue;
      let root = heading.parentElement;
      while (root && root !== document.body) {
        const buy = exactButton(root, 'ارسال خرید') ?? exactButton(root, 'ارسال خرید و بستن');
        const sell = exactButton(root, 'ارسال فروش') ?? exactButton(root, 'ارسال فروش و بستن');
        if (Boolean(buy) !== Boolean(sell)) {
          const price = findInput(root, 'قیمت (ریال)');
          const quantity = findInput(root, 'تعداد');
          if (price && quantity && price !== quantity) {
            result.push({ root, ticker: match[1], side: buy ? 'buy' : 'sell', price, quantity });
            break;
          }
        }
        root = root.parentElement;
      }
    }
    return result;
  }

  function currentSymbol() {
    // The verified Rivas dashboard title begins with the selected symbol.
    return normalize(document.title.replace(bidi, '').trim().split(/\s+/)[0]);
  }

  function setInput(input, value) {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function clickable(element) {
    if (!visible(element) || element.matches(':disabled, [aria-disabled="true"]')) return false;
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return top === element || element.contains(top);
  }

  function searchResult(search, ticker) {
    const box = search.getBoundingClientRect();
    const matches = new Set();
    // Rivas uses a full-width result row even when the input is narrower.
    // Its ticker may also be split across spans or have pointer-events:none;
    // in that case the row, rather than the text span, receives the click.
    for (const label of exactText(document.body, ticker)) {
      let element = label;
      for (let level = 0; element && element !== document.body && level < 6; level++, element = element.parentElement) {
        if (element.contains(search)) break;
        const rect = element.getBoundingClientRect();
        if (rect.height > 140) break;
        if (rect.top < box.bottom - 3 || rect.top > box.bottom + 300 ||
            rect.right <= box.left || rect.left >= box.right) continue;
        if (!clickable(element)) continue;
        matches.add(element);
        break;
      }
    }
    return matches.size === 1 ? [...matches][0] : null;
  }

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:auto 16px 16px auto;z-index:2147483647';
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `<style>
    :host{color-scheme:dark} section{width:300px;max-width:calc(100vw - 32px);box-sizing:border-box;background:#182331;color:#eef4fa;border:1px solid #466078;border-radius:12px;padding:14px;box-shadow:0 8px 32px #0007;font:13px Tahoma,sans-serif;direction:rtl;line-height:1.7}
    header{display:flex;align-items:center;justify-content:space-between;gap:10px} h3{font-size:14px;margin:0} p{margin:8px 0} .details{padding:8px;background:#0f1823;border-radius:7px} button{border:1px solid #52677b;background:#293b50;color:#fff;border-radius:6px;padding:6px 10px;font:inherit;cursor:pointer} button:hover{background:#36516e} [hidden]{display:none!important} #status{color:#a9c9ed} #side[data-side=sell]{color:#fca5a5} #side[data-side=buy]{color:#86efac}
  </style><section hidden><header><h3>Option Finder · ریواس</h3><button id="close" type="button">بستن</button></header>
    <div class="details"><strong id="side"></strong> <b id="ticker"></b><p>قیمت: <b id="price" dir="ltr"></b> ریال · تعداد: <b id="quantity" dir="ltr"></b></p><p id="collateral" hidden></p></div>
    <p id="status" role="status"></p><button id="retry" type="button">تلاش دوباره</button>
  </section>`;
  document.documentElement.appendChild(host);
  const panel = shadow.querySelector('section');
  const status = shadow.getElementById('status');
  let draft = null;
  let timer = null;
  let filling = false;
  let searched = false;
  let selected = false;
  let opened = false;
  let switched = false;
  let completed = null;
  let readyAfter = 0;
  let fillAttempts = 0;
  let halted = false;
  let contextInvalidated = false;
  const foreground = () => document.visibilityState === 'visible' && document.hasFocus();

  function invalidateContext() {
    contextInvalidated = true;
    halted = true;
    stop();
    panel.hidden = false;
    status.textContent = 'افزونه به‌روزرسانی یا Reload شده است. همین تب ریواس و تب داشبورد را تازه‌سازی کن و سفارش را دوباره از داشبورد انتخاب کن.';
    shadow.getElementById('retry').disabled = true;
  }

  function contextAvailable() {
    if (contextInvalidated) return false;
    try { if (chrome.runtime.id) return true; } catch { /* Invalid extension context. */ }
    invalidateContext();
    return false;
  }

  async function runtimeMessage(message) {
    if (!contextAvailable()) return null;
    try {
      // sendMessage can throw synchronously after an extension reload, before
      // it returns a Promise. A chained .catch alone cannot handle that case.
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      if (!contextAvailable() || /context invalidated/i.test(String(error))) invalidateContext();
      return null;
    }
  }

  function stop() {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function start() {
    if (!contextAvailable()) return;
    stop();
    searched = selected = opened = switched = false;
    fillAttempts = 0;
    halted = false;
    readyAfter = Date.now() + 250;
    timer = setInterval(advance, 350);
    void advance();
  }

  const collateralFor = (current) => current.collateral ?? (current.collateralTicker
    ? { kind: 'option', ticker: current.collateralTicker, quantity: current.quantity } : null);
  function collateralDescription(current) {
    const selected = collateralFor(current);
    if (!selected) return '';
    return selected.kind === 'cash' ? 'وجه نقد'
      : `${selected.kind === 'stock' ? 'سهم پایه' : 'موقعیت خرید'} ${selected.ticker}`;
  }

  function receive(next) {
    if (!next || next.expiresAt <= Date.now() || next.id === draft?.id || next.id === completed) return;
    draft = next;
    panel.hidden = false;
    shadow.getElementById('side').textContent = sideLabel(next.side);
    shadow.getElementById('side').dataset.side = next.side;
    shadow.getElementById('ticker').textContent = next.ticker;
    shadow.getElementById('price').textContent = String(next.price);
    shadow.getElementById('quantity').textContent = String(next.quantity);
    const collateral = shadow.getElementById('collateral');
    collateral.hidden = !collateralFor(next);
    collateral.textContent = collateralFor(next) ? `تضمین: ${collateralDescription(next)}` : '';
    start();
  }

  async function fillForm(form, current) {
    filling = true;
    let selectingCollateral = false;
    fillAttempts++;
    try {
      if (!contextAvailable() || !foreground()) throw new Error('page inactive');
      setInput(form.price, current.price);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const latest = matchingForm(current);
      if (!contextAvailable() || !foreground() || !latest || draft?.id !== current.id || current.expiresAt <= Date.now()) throw new Error('form changed');
      setInput(latest.quantity, current.quantity);
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (draft?.id !== current.id) return;
      const verified = matchingForm(current);
      if (!contextAvailable() || !foreground() || !verified || numberValue(verified.price) !== current.price || numberValue(verified.quantity) !== current.quantity) {
        throw new Error('value mismatch');
      }
      if (current.side === 'sell' && collateralFor(current)) {
        selectingCollateral = true;
        await selectCollateral(verified, current);
        if (draft?.id !== current.id) return;
        const covered = matchingForm(current);
        if (!covered || numberValue(covered.price) !== current.price || numberValue(covered.quantity) !== current.quantity) {
          throw new Error('order changed after collateral selection');
        }
      }
      completed = current.id;
      stop();
      status.textContent = current.side === 'sell'
        ? collateralFor(current)
          ? `قیمت و تعداد وارد شد و تضمین ${collateralDescription(current)} انتخاب شد. مشخصات را بررسی کن.`
          : 'قیمت و تعداد وارد شد. روش تضمین و مشخصات سفارش را بررسی کن و خودت ارسال فروش را بزن.'
        : 'قیمت و تعداد وارد شد. مشخصات را بررسی کن و خودت ارسال خرید را بزن.';
      await runtimeMessage({ type: 'rivas-consume', id: current.id });
    } catch {
      if (contextInvalidated) return;
      if (draft?.id === current.id) {
        // A tab switch can rebuild the SPA's inputs. Retry only initial field
        // entry, with a bound; never replay a failed collateral confirmation.
        if (!selectingCollateral && (!foreground() || fillAttempts < 3)) {
          readyAfter = Date.now() + 350;
          status.textContent = 'منتظر فعال و آماده‌شدن فرم ریواس هستیم…';
          return;
        }
        halted = true;
        stop();
        status.textContent = collateralFor(current)
          ? `آماده‌سازی سفارش با تضمین ${collateralDescription(current)} تأیید نشد. موجودی آزاد و روش تضمین را بررسی کن؛ تضمین دیگری خودکار جایگزین نمی‌شود.`
          : 'پرکردن فرم تأیید نشد. فیلدها را بررسی کن یا تلاش دوباره را بزن.';
      }
    } finally {
      filling = false;
    }
  }

  function matchingForm(current) {
    const matches = orderForms().filter((form) => form.ticker === normalize(current.ticker) && form.side === current.side);
    return matches.length === 1 ? matches[0] : null;
  }

  function exactText(root, label) {
    const expected = normalize(label);
    return Array.from(root.querySelectorAll('span,div,p,label,li,button,td,h1,h2,h3,h4,h5,h6,[role="heading"]'))
      .filter((element) => visible(element) && text(element) === expected &&
        !Array.from(element.children).some((child) => text(child) === expected));
  }

  function collateralControl(form) {
    const labels = [...exactText(form.root, 'انتخاب روش تضمین:'), ...exactText(form.root, 'انتخاب روش تضمین')];
    for (const label of labels) {
      let root = label.parentElement;
      while (root && root !== form.root) {
        const controls = buttons(root);
        if (controls.length === 1 && !text(controls[0]).startsWith('ارسال')) {
          const summary = text(root);
          if (['وجهنقد', 'سهمپایه', 'موقعیت'].some((kind) => summary.includes(kind))) {
            return { root, button: controls[0], summary };
          }
        }
        root = root.parentElement;
      }
    }
    return null;
  }

  function collateralDialog() {
    const candidates = new Set();
    for (const title of exactText(document.body, 'انتخاب روش تضمین')) {
      let root = title.parentElement;
      while (root && root !== document.body) {
        const confirm = exactButton(root, 'تایید') ?? exactButton(root, 'تأیید');
        if (confirm && text(root).includes('وجهنقد') && text(root).includes('موقعیت')) {
          candidates.add(root);
          break;
        }
        root = root.parentElement;
      }
    }
    if (candidates.size !== 1) return null;
    const root = [...candidates][0];
    return { root, confirm: exactButton(root, 'تایید') ?? exactButton(root, 'تأیید') };
  }

  function positionRow(dialog, ticker) {
    const symbol = normalize(ticker);
    const candidates = new Map();
    for (const label of exactText(dialog.root, ticker)) {
      let row = label.parentElement;
      while (row && row !== dialog.root) {
        const rowText = text(row);
        const extra = rowText.startsWith(symbol) ? rowText.slice(symbol.length)
          : rowText.endsWith(symbol) ? rowText.slice(0, -symbol.length) : '';
        if (extra === 'خرید' || /^\d[\d,٬]*$/.test(extra)) {
          candidates.set(row, { row, quantity: extra === 'خرید' ? null : Number(extra.replace(/[,٬]/g, '')) });
          break;
        }
        row = row.parentElement;
      }
    }
    return candidates.size === 1 ? [...candidates.values()][0] : null;
  }

  async function waitForCollateral(current, read, timeout = 4000) {
    const deadline = Date.now() + timeout;
    while (draft?.id === current.id && current.expiresAt > Date.now()) {
      if (!contextAvailable()) throw new Error('extension context invalidated');
      const result = foreground() && read();
      if (result) return result;
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error('collateral not verified');
  }

  async function selectCollateral(form, current) {
    const collateral = collateralFor(current);
    if (!collateral) throw new Error('missing collateral');
    if (collateral.kind !== 'option') return selectCollateralMethod(form, current, collateral);
    const ticker = collateral.ticker;
    status.textContent = `در حال انتخاب موقعیت خرید ${ticker} به‌عنوان تضمین…`;
    let dialog = collateralDialog();
    if (!dialog) {
      const control = collateralControl(form);
      if (!control || !clickable(control.button)) throw new Error('collateral control unavailable');
      control.button.click();
      dialog = await waitForCollateral(current, collateralDialog);
    }

    // The dropdown in Rivas lists positions by the exact ticker and shows a
    // contract count instead of the خرید badge once a position is selected.
    let position = positionRow(dialog, ticker);
    if (!position) {
      const sectionButtons = buttons(dialog.root).filter(button => /^موقعیت(?:\d+موقعیت)?$/.test(text(button)));
      const sections = sectionButtons.length ? sectionButtons : exactText(dialog.root, 'موقعیت');
      if (sections.length === 1 && clickable(sections[0])) sections[0].click();
      position = await waitForCollateral(current, () => {
        const activeDialog = collateralDialog();
        return activeDialog && positionRow(activeDialog, ticker);
      });
    }
    if (position.quantity === null) {
      position.row.scrollIntoView({ block: 'nearest' });
      if (!clickable(position.row)) throw new Error('position unavailable');
      position.row.click();
    }
    const selected = await waitForCollateral(current, () => {
      const activeDialog = collateralDialog();
      if (!activeDialog) return null;
      const activePosition = positionRow(activeDialog, ticker);
      if (activePosition?.quantity !== collateral.quantity) return null;
      const checked = Array.from(activeDialog.root.querySelectorAll('input[type="radio"],[role="radio"]'))
        .filter((radio) => radio.checked || radio.getAttribute('aria-checked') === 'true');
      if (checked.some((radio) => !activePosition.row.contains(radio))) return null;
      return activeDialog;
    });
    if (!clickable(selected.confirm)) throw new Error('collateral confirmation unavailable');
    selected.confirm.click();
    await waitForCollateral(current, () => {
      if (collateralDialog()) return null;
      const latest = matchingForm(current);
      const control = latest && collateralControl(latest);
      return control && control.summary.includes('موقعیت') && !control.summary.includes('وجهنقد') && latest;
    });
  }

  function methodRow(dialog, kind) {
    const label = kind === 'stock' ? 'سهم پایه' : 'وجه نقد';
    const rows = new Map();
    for (const element of exactText(dialog.root, label)) {
      let root = element;
      while (root && root !== dialog.root) {
        const radios = Array.from(root.querySelectorAll('input[type="radio"],[role="radio"]'));
        if (radios.length === 1 && text(root).startsWith(normalize(label))) {
          rows.set(radios[0], { row: root, radio: radios[0] });
          break;
        }
        root = root.parentElement;
      }
    }
    return rows.size === 1 ? [...rows.values()][0] : null;
  }

  function stockQuantity(summary) {
    const match = /سهمپایه([\d,٬]+)/.exec(summary);
    return match ? Number(match[1].replace(/[,٬]/g, '')) : null;
  }

  async function selectCollateralMethod(form, current, collateral) {
    const label = collateral.kind === 'stock' ? 'سهم پایه' : 'وجه نقد';
    status.textContent = `در حال انتخاب تضمین ${label}…`;
    let dialog = collateralDialog();
    if (!dialog) {
      const control = collateralControl(form);
      if (!control || !clickable(control.button)) throw new Error('collateral control unavailable');
      control.button.click();
      dialog = await waitForCollateral(current, collateralDialog);
    }
    const method = methodRow(dialog, collateral.kind);
    if (!method || method.radio.disabled || method.radio.getAttribute('aria-disabled') === 'true') throw new Error('collateral method unavailable');
    if (collateral.kind === 'stock' && stockQuantity(text(method.row)) !== collateral.quantity) throw new Error('stock quantity mismatch');
    method.row.scrollIntoView({ block: 'nearest' });
    const target = clickable(method.radio) ? method.radio : method.row;
    if (!clickable(target)) throw new Error('collateral method blocked');
    target.click();
    const selected = await waitForCollateral(current, () => {
      const activeDialog = collateralDialog();
      const activeMethod = activeDialog && methodRow(activeDialog, collateral.kind);
      if (!activeMethod || !(activeMethod.radio.checked || activeMethod.radio.getAttribute('aria-checked') === 'true')) return null;
      const checked = Array.from(activeDialog.root.querySelectorAll('input[type="radio"],[role="radio"]'))
        .filter(radio => radio.checked || radio.getAttribute('aria-checked') === 'true');
      if (checked.length !== 1 || checked[0] !== activeMethod.radio) return null;
      if (collateral.kind === 'stock' && stockQuantity(text(activeMethod.row)) !== collateral.quantity) return null;
      return activeDialog;
    });
    if (!clickable(selected.confirm)) throw new Error('collateral confirmation unavailable');
    selected.confirm.click();
    await waitForCollateral(current, () => {
      if (collateralDialog()) return null;
      const latest = matchingForm(current);
      const control = latest && collateralControl(latest);
      if (!control || !control.summary.includes(normalize(label))) return null;
      if (collateral.kind === 'stock' && stockQuantity(control.summary) !== collateral.quantity) return null;
      if (['وجهنقد', 'سهمپایه', 'موقعیت'].some(kind => kind !== normalize(label) && control.summary.includes(kind))) return null;
      return latest;
    });
  }

  async function advance() {
    if (!contextAvailable()) return;
    if (!draft || filling || halted || completed === draft.id) return;
    if (draft.expiresAt <= Date.now()) {
      stop();
      status.textContent = 'زمان پیش‌نویس به پایان رسید. دوباره از Option Finder انتخاب کن.';
      return;
    }
    if (!foreground() || Date.now() < readyAfter) {
      status.textContent = 'منتظر فعال و آماده‌شدن تب ریواس هستیم…';
      return;
    }

    const current = draft;
    const ticker = normalize(current.ticker);
    const forms = orderForms();
    const matches = forms.filter((form) => form.ticker === ticker && form.side === current.side);
    if (matches.length > 1) {
      status.textContent = 'چند فرم مشابه باز است. فقط یک فرم سفارش را باز نگه دار.';
      return;
    }
    if (matches.length === 1) {
      await fillForm(matches[0], current);
      return;
    }

    const sameSymbol = forms.filter((form) => form.ticker === ticker);
    if (sameSymbol.length === 1) {
      const tab = exactButton(sameSymbol[0].root, sideLabel(current.side));
      if ((!switched || Date.now() - switched >= 1500) && clickable(tab)) {
        switched = Date.now();
        tab.click(); // The verified buy/sell tab inside the identified order panel.
      }
      status.textContent = 'منتظر نمایش فرم جهت سفارش هستیم.';
      return;
    }

    const search = findInput(document.body, 'جستجوی نماد');
    if (currentSymbol() !== ticker) {
      if (!search) {
        status.textContent = 'به صفحه اصلی ریواس و کادر جستجوی نماد برو.';
        return;
      }
      if (!searched || normalize(search.value) !== ticker) {
        searched = true;
        selected = false;
        setInput(search, current.ticker);
        status.textContent = 'در حال جستجوی نماد…';
        return;
      }
      const result = searchResult(search, current.ticker);
      if ((!selected || Date.now() - selected >= 1500) && normalize(search.value) === ticker && result) {
        selected = Date.now();
        result.click(); // Exact visible symbol text in the search dropdown, never an order button.
      }
      status.textContent = selected ? 'منتظر بارگذاری نماد هستیم.' : 'در حال جستجوی نماد دقیق…';
      return;
    }

    // The dashboard has a separate pair of buttons labelled خرید / فروش.
    // Exclude every recognized order panel, and never click ارسال خرید / ارسال فروش.
    const candidates = buttons(document).filter((button) => text(button) === sideLabel(current.side) &&
      !forms.some((form) => form.root.contains(button)) && clickable(button));
    if ((!opened || Date.now() - opened >= 1500) && candidates.length === 1) {
      opened = Date.now();
      candidates[0].click();
    }
    status.textContent = 'منتظر پنجره ارسال سفارش نماد و جهت انتخاب‌شده هستیم.';
  }

  shadow.getElementById('retry').addEventListener('click', () => {
    if (!draft || draft.expiresAt <= Date.now()) return;
    completed = null;
    start();
  });
  shadow.getElementById('close').addEventListener('click', () => {
    const id = draft?.id;
    draft = null;
    panel.hidden = true;
    stop();
    if (id && !contextInvalidated) void runtimeMessage({ type: 'rivas-consume', id });
  });

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (!['rivas-draft', 'rivas-strategy-draft'].includes(message.type)) return false;
    receive(message.draft);
    respond({ accepted: true, draftId: message.draft?.id, strategyCollateralSelection: true });
    return false;
  });
  function readPending() {
    void runtimeMessage({ type: 'rivas-pending' }).then((result) => {
      if (!contextInvalidated) receive(result?.draft);
    });
  }
  function resume() {
    if (!contextAvailable()) return;
    if (!foreground()) return;
    // Becoming visible is a lifecycle boundary: a previous search/open click
    // may have been dropped while Rivas was rendering its background tab.
    readyAfter = Date.now() + 250;
    searched = selected = opened = switched = false;
    readPending();
  }
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('focus', resume);
  window.addEventListener('pageshow', resume);
  readPending();
})();
