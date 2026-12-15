/**
 * Simula un lector HID (ráfaga + Enter) en liquidacion.html.
 */
import puppeteer from 'puppeteer-core';

const BASE = process.env.LIQ_URL || 'http://127.0.0.1:8765/liquidacion.html?v=89';
const CHROME = process.env.CHROME || '/usr/local/bin/google-chrome';

async function typeHid(page, text, { delay = 8, enter = true } = {}) {
  for (const ch of text) {
    await page.keyboard.type(ch, { delay });
  }
  if (enter) await page.keyboard.press('Enter');
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => console.error('PAGEERR', e.message));

  // Evitar que Firebase pise el usuario de prueba.
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    if (/firebase|googleapis|firebasedatabase/i.test(url)) return req.abort();
    return req.continue();
  });

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.PanelCore && window.PanelCore.sha256Sync));

  await page.evaluate(() => {
    const hash = window.PanelCore.sha256Sync('test1234');
    const user = {
      id: 'u-test',
      username: 'josue',
      name: 'Josue Martinez',
      role: 'despachador',
      activo: true,
      passwordHash: hash,
      clave: 'test1234'
    };
    localStorage.setItem('ac001-liquidacion-v1', JSON.stringify({
      users: [user],
      despachos: [],
      recibos: [],
      notas: [],
      facturas: [],
      choferes: [],
      motivos: [],
      auditoria: []
    }));
    sessionStorage.removeItem('ac001-liq-session');
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-act="entrar"][data-role="despachador"]');
  await page.click('[data-act="entrar"][data-role="despachador"]');
  await page.waitForSelector('form[data-form="login"]');
  await page.type('input[name="username"]', 'josue');
  await page.type('input[name="password"]', 'test1234');
  await page.click('form[data-form="login"] button[type="submit"]');
  await page.waitForSelector('#liqIdc');

  await page.click('#liqIdc');
  await page.evaluate(() => {
    const el = document.getElementById('liqIdc');
    el.focus();
    el.value = 'IDC-';
    if (el.setSelectionRange) el.setSelectionRange(4, 4);
  });
  await typeHid(page, '002712426', { delay: 5, enter: true });

  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'liqScan');
  const idcChip = await page.$eval('#liqIdcChips', (el) => el.textContent);
  if (!/IDC-002712426/.test(idcChip)) throw new Error('IDC chip missing: ' + idcChip);

  await typeHid(page, "FT'003978989", { delay: 4, enter: true });
  await page.waitForFunction(() => {
    const chips = document.getElementById('liqChips');
    return chips && /FT-003978989/.test(chips.textContent || '');
  });

  await typeHid(page, '003978990', { delay: 3, enter: true });
  await page.waitForFunction(() => {
    const chips = document.getElementById('liqChips');
    return chips && /FT-003978990/.test(chips.textContent || '');
  });

  await typeHid(page, 'FT-003978991', { delay: 2, enter: false });
  await page.waitForFunction(() => {
    const chips = document.getElementById('liqChips');
    return chips && /FT-003978991/.test(chips.textContent || '');
  }, { timeout: 3000 });

  const focused = await page.evaluate(() => document.activeElement && document.activeElement.id);
  if (focused !== 'liqScan') throw new Error('Focus left Factura: ' + focused);

  // Enter con required vacíos no debe mover el foco a Validador
  await page.keyboard.press('Enter');
  await new Promise((r) => setTimeout(r, 200));
  const focusedAfterEmptyEnter = await page.evaluate(() => document.activeElement && document.activeElement.id);
  if (focusedAfterEmptyEnter !== 'liqScan') {
    throw new Error('Empty Enter stole focus: ' + focusedAfterEmptyEnter);
  }

  const chips = await page.$eval('#liqChips', (el) => el.textContent);
  const formNovalidate = await page.$eval('form[data-form="despacho"]', (el) => el.noValidate);
  console.log(JSON.stringify({ ok: true, chips, focused, focusedAfterEmptyEnter, formNovalidate }, null, 2));
  await browser.close();
}

main().catch((err) => {
  console.error('TEST_FAIL', err);
  process.exit(1);
});
