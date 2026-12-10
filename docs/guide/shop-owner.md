# IMS guide for shop owners

This guide walks a shop owner through the first day with IMS. It uses a shoe shop in
Kathmandu as the example, but any shop works the same way. Prices are in rupees (Rs) and
include 13% VAT unless a screen says otherwise.

## 1. Open your shop (about 2 minutes)

1. Open IMS in your browser (your IT person gives you the address) and choose **Sign up**.
2. Enter your business name, a **shop ID** (for example `sole-mates`; staff need it to sign
   in), your name, email and a password of at least 12 characters. Common passwords are
   refused.
3. IMS creates your shop with one store called `MAIN` and signs you in.

## 2. Add your products

**One at a time:** go to **Products → Add product**. Enter the name, brand and price, pick
the colours, tap the sizes you stock (EU 36–45 are ready to tap) and, if you sell wide
fittings, the widths. IMS makes one item for every colour × size × width, each with its own
SKU.

**Many at once:** go to **Products → Import**, download the sample file, fill it in Excel or
Google Sheets, save it as **CSV** and upload it. Headers in English or Nepali (for example
`साइज`) are recognised. IMS shows every problem row before anything is saved, and you can
add opening stock in the same step.

**Barcodes and labels:** items without a barcode can get an in-store barcode with one click
(**Labels → Assign barcodes**). Print labels on 38 × 25 mm label paper.

## 3. Get stock in

- **From a supplier:** **Buying → Suppliers → Add**, then **New order**. Use the size-run
  builder (for example sizes 39–44, 2 pairs each). Mark it **ordered**, and when the
  delivery comes, **Receive** what actually arrived. Short deliveries stay open.
- **Quick fix:** on **Stock**, use **Receive** or **Adjust** with a reason.

## 4. Sell

Open **Sell**. Scan a barcode or search, add pairs to the basket, pick a customer if you
want, choose the payment (Cash, eSewa, Khalti, Fonepay or Card) and tap **Complete sale**.
Print or show the receipt; it carries the VAT and the Nepali (BS) date.

**Returns and size swaps:** open the sale on **Sales → Return / exchange**. Choose what comes
back and, for a swap, the new size. The customer pays or gets back only the difference.

**No internet?** Keep selling. The till saves sales on the device, marks receipts as
provisional and sends them when the internet is back. If a sale cannot be sent (for
example, the last pair was sold at another till), it appears under **Needs attention** on
the Sales page for you to decide.

## 5. Every day: the home screen

The home screen answers "what do I need to do today?": today's sales, best sellers, items
running low in the sizes that sell, deliveries due, and recent stock changes. **Reorder**
turns low stock into draft purchase orders for your suppliers (set preferred suppliers and
reorder points under **Reorder**).

## 6. Every week or month

- **Count stock:** **Counts → New count**, scan what is on the shelf, review the
  differences and post. Selling can continue while you count.
- **Move stock between shops:** **Transfers** (request, approve, ship, receive).
- **Reports:** sell-through by size and colour, slow stock (aging) and broken size runs.
  Download any report as CSV.

## 7. Staff

Add staff under **Staff** with a role: admin, buyer, warehouse, store manager, cashier,
accountant or auditor. Cashiers can sell but cannot change prices or give discounts; store
managers can. Everything anyone does is written to the **Audit** log, and **Verify chain**
proves no one has edited it.

## 8. Keep your data safe

If IMS runs on your own server, backups are taken every 6 hours and kept 14 days in the
`backups` folder. **Copy that folder somewhere else every day** (USB drive, NAS or cloud
storage): a backup on the same disk does not survive a disk failure. Your IT person can
follow [the restore runbook](../runbooks/restore.md).
