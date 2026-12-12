// The pharmacy's busy evening as a multi-user Day with one Script per Role (the planted
// stock collision), shared by the multi-user and bisect tests.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const LOGIN = (role: string) => `
  - { id: open-login, dayStep: login-${role}, action: goto, url: /login }
  - { id: fill-username, dayStep: login-${role}, action: fill, target: { testid: login-username }, value: "\${data.users.${role}.username}" }
  - { id: fill-password, dayStep: login-${role}, action: fill, target: { testid: login-password }, value: "\${data.users.${role}.password}" }
  - { id: submit-login, dayStep: login-${role}, action: click, target: { testid: login-submit } }`;

export const BUSY_DAY = `kind: Day
version: 1
id: busy-evening
title: Busy Thursday evening
roles: [cashier, stock_manager]
steps:
  - { id: login-stock_manager, role: stock_manager, description: Signs in. }
  - { id: open-delivery, role: stock_manager, description: "Opens the vitamin C delivery (20 expected), not counted yet.", routes: [POST /receipts] }
  - { id: login-cashier, role: cashier, description: Signs in. }
  - id: sell-during-receipt
    role: cashier
    description: Sells 10 boxes of vitamin C while the delivery is still open.
    routes: [POST /sell]
  - { id: confirm-short-delivery, role: stock_manager, description: "Only 3 boxes arrived; confirms 3.", routes: [POST /receipts/:id/confirm] }
timeline:
  - { name: receipt-open, by: stock_manager, after: open-delivery, unblocks: [{ role: cashier, before: sell-during-receipt }] }
  - { name: sale-done, by: cashier, after: sell-during-receipt, unblocks: [{ role: stock_manager, before: confirm-short-delivery }] }
`;

export const STOCK_SCRIPT = `kind: Script
version: 1
id: stock-manager-busy
role: stock_manager
day: busy-evening
steps:${LOGIN('stock_manager')}
  - { id: open-receive, dayStep: open-delivery, action: goto, url: /receive }
  - { id: fill-supplier, dayStep: open-delivery, action: fill, target: { testid: receive-supplier }, value: Nile Pharma }
  - { id: pick-product, dayStep: open-delivery, action: select, target: { testid: receive-product }, value: VITC-1000 }
  - { id: fill-expected, dayStep: open-delivery, action: fill, target: { testid: receive-expected-qty }, value: "20" }
  - { id: open-receipt, dayStep: open-delivery, action: click, target: { testid: receive-open } }
  - { id: receipt-open, dayStep: open-delivery, action: signal, name: receipt-open }
  - { id: wait-sale, dayStep: confirm-short-delivery, action: waitFor, signal: sale-done }
  - { id: fill-received, dayStep: confirm-short-delivery, action: fill, target: { testid: receipt-received-qty }, value: "3" }
  - { id: confirm, dayStep: confirm-short-delivery, action: click, target: { testid: receipt-confirm } }
`;

export const CASHIER_SCRIPT = `kind: Script
version: 1
id: cashier-busy
role: cashier
day: busy-evening
steps:${LOGIN('cashier')}
  - { id: wait-receipt, dayStep: sell-during-receipt, action: waitFor, signal: receipt-open }
  - { id: pick-product, dayStep: sell-during-receipt, action: select, target: { testid: sell-product }, value: VITC-1000 }
  - { id: fill-qty, dayStep: sell-during-receipt, action: fill, target: { testid: sell-qty }, value: "10" }
  - { id: submit-sale, dayStep: sell-during-receipt, action: click, target: { testid: sell-submit } }
  - { id: sale-done, dayStep: sell-during-receipt, action: signal, name: sale-done }
`;

/** Writes the busy-evening Day and its two Scripts into a spec folder. */
export async function addBusyEvening(spec: string): Promise<void> {
  await writeFile(join(spec, 'days', 'busy-evening.yaml'), BUSY_DAY);
  await mkdir(join(spec, 'scripts'), { recursive: true });
  await writeFile(join(spec, 'scripts', 'stock-manager-busy.yaml'), STOCK_SCRIPT);
  await writeFile(join(spec, 'scripts', 'cashier-busy.yaml'), CASHIER_SCRIPT);
}
