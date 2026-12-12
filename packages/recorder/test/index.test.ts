// The Recorder (S11, D49) on a real browser: a "person" (here, driver actions that fire real DOM
// events) uses a page; the recording keeps intent, marked checks and observed values, never a
// secret, and replays as a Day + Script.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDriver, type Driver, type DriverSession } from '@shakedown-dev/drivers';
import { Day, PRODUCT, parseSpec, Recording, Script } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { compactRecording, recordingYaml, replayFiles, startRecording } from '../src/index.js';

const SECRET = 'hunter2-very-secret';

const PAGE = `<!doctype html><html><head><title>Till</title><link rel="icon" href="data:,"></head><body>
<main>
  <h1>New sale</h1>
  <form id="sale" aria-label="New sale" onsubmit="event.preventDefault()">
    <label for="qty">Quantity</label><input id="qty" data-testid="qty" type="number">
    <label for="pin">Password</label><input id="pin" type="password">
    <select data-testid="product" aria-label="Product"><option value="PARA">Paracetamol</option><option value="VITC">Vitamin C</option></select>
    <button data-testid="sell" type="button" onclick="document.querySelector('[data-testid=total]').textContent = (Number(document.getElementById('qty').value) * 2.5).toFixed(2); document.querySelector('[data-testid=receipt]').textContent = 'R-1'">Sell</button>
    <button type="button">Help</button>
  </form>
  <p>Total: <span data-testid="total">0.00</span></p>
  <p>Receipt <span data-testid="receipt"></span></p>
  <div onclick="this.textContent='clicked'" style="width:40px;height:20px">x</div>
</main></body></html>`;

let url = '';
let server: ReturnType<typeof createServer>;
let driver: Driver;

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  driver = await createDriver('web', { headless: true });
});

afterAll(async () => {
  await driver?.close();
  await new Promise<void>((r) => server.close(() => r()));
});

async function session(): Promise<DriverSession> {
  return driver.openSession({
    name: 'record',
    baseUrl: url,
    userAgent: `${PRODUCT.name}/test`,
    timeoutMs: 5000,
    network: { checkNavigation: async () => ({ allowed: true }), beforeRequest: async () => {} },
  });
}

async function act(s: DriverSession, a: Parameters<DriverSession['perform']>[0]) {
  const r = await s.perform(a);
  if (!r.ok) throw new Error(r.error);
}

describe('recording a cashier sale', () => {
  let rec: Recording;

  beforeAll(async () => {
    const s = await session();
    const handle = await startRecording({
      session: s,
      id: 'cashier-sale',
      role: 'cashier',
      baseUrl: url,
      secrets: new Set([SECRET]),
    });
    await act(s, { kind: 'fill', target: { testid: 'qty' }, value: '10' });
    await act(s, { kind: 'fill', target: { role: 'textbox', name: 'Password' }, value: SECRET });
    await act(s, { kind: 'select', target: { testid: 'product' }, value: 'VITC' });
    await act(s, { kind: 'click', target: { testid: 'sell' } });
    // "Check this", then the value: a marked, confirmed expectation.
    await act(s, { kind: 'click', target: { testid: 'recorder-check' } });
    await act(s, { kind: 'click', target: { testid: 'total' } });
    await act(s, { kind: 'click', target: { role: 'button', name: 'Help' } });
    await act(s, { kind: 'click', target: { testid: 'recorder-stop' } });
    rec = await handle.done;
    await s.close();
  });

  it('keeps step intent on stable targets, with the accessibility info around them', () => {
    expect(rec.steps.map((s) => `${s.action} ${s.target ? JSON.stringify(s.target) : ''}`)).toEqual(
      [
        'goto ',
        'fill {"testid":"qty"}',
        'fill {"role":"textbox","name":"Password"}',
        'select {"testid":"product"}',
        'click {"testid":"sell"}',
        'click {"role":"button","name":"Help"}',
      ],
    );
    const qty = rec.steps[1]!;
    expect(qty.value).toBe('10');
    expect(qty.context).toMatchObject({
      label: 'Quantity',
      landmark: 'form "New sale"',
      heading: 'New sale',
    });
    expect(rec.steps[4]!.screen).toContain('#total');
  });

  it('never stores what was typed into a secret field', () => {
    const text = recordingYaml(rec);
    expect(text).not.toContain(SECRET);
    expect(rec.steps[2]).toMatchObject({ secret: true, value: '${data.users.cashier.password}' });
    expect(Recording.safeParse(rec).success).toBe(true);
  });

  it('stores marked values as checks and everything else as observed only', () => {
    expect(rec.checks).toEqual([
      expect.objectContaining({
        after: 'click-sell',
        target: { testid: 'total' },
        property: 'text',
        value: '25.00',
      }),
    ]);
    expect(rec.observed).toContainEqual({
      after: 'click-sell',
      target: { testid: 'receipt' },
      value: 'R-1',
    });
  });

  it('replays as a valid one-Role Day and Script, citing the recording', () => {
    const { day, script, problems } = replayFiles(rec);
    expect(problems).toEqual([]);
    const d = Day.parse(day);
    const s = Script.parse(script);
    expect(d.status).toBe('draft');
    expect(s.status).toBe('draft');
    const exp = d.steps.find((x) => x.id === 'click-sell')!.expectations[0]!;
    expect(exp.source).toEqual({ kind: 'recording', ref: `cashier-sale#${rec.checks[0]!.id}` });
    expect(s.steps.find((x) => x.action === 'expect')).toMatchObject({
      target: { testid: 'total' },
      text: '25.00',
      expectation: rec.checks[0]!.id,
    });
    // Observed values never become checks.
    expect(JSON.stringify(s)).not.toContain('R-1');
    expect(parseSpec(stringify(script), 'x.yaml').ok).toBe(true);
  });

  it('gives agents a compact form', () => {
    const text = compactRecording(rec);
    expect(text).toContain('CHECK');
    expect(text).toContain('observed (not expectations)');
    expect(text.length).toBeLessThan(1500);
  });
});

describe('replay problems', () => {
  it('refuses a step with no stable target, and says what to do', async () => {
    const s = await session();
    const handle = await startRecording({ session: s, id: 'r', role: 'cashier', baseUrl: url });
    await act(s, { kind: 'click', target: { testid: 'qty' } });
    handle.stop();
    const rec = await handle.done;
    await s.close();
    const plain: Recording = {
      ...rec,
      // A click on a plain div with no role and no test id.
      steps: [...rec.steps, { id: 'click-x', action: 'click', context: { name: 'x' } }],
    };
    const { problems } = replayFiles(plain);
    expect(problems[0]).toContain('click-x');
    expect(problems[0]).toContain('data-testid');
  });
});
