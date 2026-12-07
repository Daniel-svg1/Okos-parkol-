// A pénztárca a szerveren tárolt bemutatóegyenleget mutatja.
(() => {
  const dialog = document.querySelector('#wallet-dialog');
  const form = document.querySelector('#wallet-topup-form');
  const amount = document.querySelector('#wallet-add-amount');
  const addButton = document.querySelector('#wallet-add-button');
  const message = document.querySelector('#wallet-message');
  const format = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let adding = false;
  let requestId = null;
  let loadPromise = null;

  function notify(text, error = false) {
    message.hidden = !text;
    message.textContent = text;
    message.classList.toggle('is-error', error);
  }

  // A főoldal és a foglalás is értesül az új egyenlegről.
  function update(data) {
    const balance = Number(data.balance);
    if (!Number.isFinite(balance) || balance < 0) throw new Error('Invalid balance');
    window.parkingWallet.balance = balance;
    document.querySelectorAll('[data-wallet-balance]').forEach(element => { element.textContent = format.format(balance); });
    window.dispatchEvent(new Event('wallet-updated'));
  }

  async function request(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal, ...options });
      const data = await response.json();
      if (!response.ok) {
        const error = new Error('Wallet request failed');
        error.userMessage = data.error || 'Your balance could not be updated. Please try again.';
        throw error;
      }
      return data;
    } finally { clearTimeout(timeout); }
  }

  // Ha már fut egy lekérés, ugyanazt várjuk meg.
  async function refresh() {
    if (loadPromise) return loadPromise;
    if (adding) return false;
    loadPromise = (async () => {
      try {
        const data = await request('/api/wallet');
        update(data);
        return true;
      } catch (error) {
        window.parkingWallet.balance = null;
        document.querySelectorAll('[data-wallet-balance]').forEach(element => { element.textContent = '—'; });
        window.dispatchEvent(new Event('wallet-updated'));
        notify(error.userMessage || 'Your balance is temporarily unavailable. Close and reopen this window to try again.', true);
        return false;
      } finally { loadPromise = null; }
    })();
    return loadPromise;
  }

  function open() {
    if (!dialog.open) dialog.showModal();
    refresh();
    amount.focus();
  }

  window.parkingWallet = { balance: null, refresh, open };
  document.addEventListener('click', event => {
    if (event.target.closest('[data-wallet-open]')) open();
  });
  document.querySelector('.wallet-close').addEventListener('click', () => dialog.close());
  amount.addEventListener('input', () => { requestId = null; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (adding) return;
    const raw = amount.value.trim().replace(',', '.');
    const value = Number(raw);
    if (!/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(raw) || value < 0.01 || value > 1000000) {
      notify('Enter an amount from 0.01 to 1,000,000 lei, with up to two decimal places.', true);
      return;
    }
    // Azonos kérésazonosítóval egy megszakadt feltöltés nem duplázódik meg.
    requestId = requestId || crypto.randomUUID();
    adding = true;
    addButton.disabled = true;
    amount.disabled = true;
    addButton.textContent = 'Adding money…';
    notify('');
    try {
      if (loadPromise) await loadPromise;
      const data = await request('/api/wallet/top-up', { method: 'POST',
        body: new URLSearchParams({ csrf_token: document.body.dataset.csrf, amount: raw, request_id: requestId }) });
      if (data.ok !== true) throw new Error('Money was not added');
      update(data);
      requestId = null;
      amount.value = '';
      notify('Added ' + format.format(value) + ' lei to your balance.');
    } catch (error) {
      notify(error.userMessage || 'Connection interrupted. Close and reopen your balance before trying again.', true);
    } finally {
      adding = false;
      addButton.disabled = false;
      amount.disabled = false;
      addButton.textContent = 'Add money';
      await refresh();
    }
  });
  window.addEventListener('focus', () => refresh());
  setInterval(() => { if (!document.hidden) refresh(); }, 20000);
  refresh();
})();
