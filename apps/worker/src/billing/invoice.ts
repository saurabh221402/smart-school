import { createHash } from 'node:crypto';
import { amountInWords, isoDate } from '@smartschool/contracts';
import { type PrismaClient, sellerInfo, withContext } from '@smartschool/db';
import type { FileStore } from '@smartschool/providers';
import type { PdfRenderer } from '../report-cards/pdf';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const inr = (paise: unknown) => `₹${(Number(paise ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ddmmyyyy = (d: Date) => isoDate(d).split('-').reverse().join('-');

/** FR-BIL-04 GST tax invoice from smartSchool (A4, printed by Chromium) stored as a private file. */
export async function renderPlatformInvoice(prisma: PrismaClient, files: FileStore, invoiceId: string, makeRenderer: () => Promise<PdfRenderer>) {
  const { inv, seller } = await withContext(prisma, { kind: 'platform' }, async (tx) => ({ inv: await tx.platformInvoice.findUniqueOrThrow({ where: { id: invoiceId } }), seller: await sellerInfo(tx) }));
  const lines = inv.lines as Array<{ description: string; quantity: number; unitPrice: number; amount: number }>;
  const taxable = Number(inv.subtotal) - Number(inv.discount);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 14mm; } body { font-family: "Noto Sans", Arial, sans-serif; font-size: 10pt; color: #111; }
  h1 { font-size: 16pt; margin: 0 0 4px; } .muted { color: #555; font-size: 9pt; } .row { display: flex; justify-content: space-between; gap: 24px; margin: 16px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; } th, td { border: 1px solid #ccc; padding: 6px; } th { background: #f2f4f7; text-align: left; } td.r, th.r { text-align: right; }
  .tot td { border: none; padding: 3px 6px; } .grand td { font-weight: 700; font-size: 11pt; border-top: 2px solid #111; }
</style></head><body>
<div class="row"><div><h1>${esc(seller.legalName)}</h1><div class="muted">${esc(seller.address)}<br>GSTIN: ${esc(seller.gstin || '—')} · ${esc(seller.email)}</div></div>
<div style="text-align:right"><h1>Tax invoice</h1><div>${esc(inv.number)}</div><div class="muted">Date ${ddmmyyyy(inv.issuedAt)} · Due ${ddmmyyyy(inv.dueOn)}</div><div class="muted">Status: ${esc(inv.status === 'paid' ? `Paid ${inv.paidAt ? ddmmyyyy(inv.paidAt) : ''}` : 'Unpaid')}</div></div></div>
<div><b>Bill to</b><br>${esc(inv.buyerName)}<br><span class="muted">GSTIN: ${esc(inv.buyerGstin || 'Unregistered')} · Place of supply: ${esc(inv.buyerState || '—')}</span></div>
${inv.periodStart && inv.periodEnd ? `<p class="muted">Service period ${ddmmyyyy(inv.periodStart)} to ${ddmmyyyy(inv.periodEnd)}</p>` : ''}
<table><thead><tr><th>Description</th><th>SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
${lines.map((l) => `<tr><td>${esc(l.description)}</td><td>${esc(seller.sac)}</td><td class="r">${l.quantity}</td><td class="r">${inr(l.unitPrice)}</td><td class="r">${inr(l.amount)}</td></tr>`).join('')}
</tbody></table>
<table class="tot" style="width:45%;margin-left:auto">
<tr><td>Subtotal</td><td class="r">${inr(inv.subtotal)}</td></tr>
${Number(inv.discount) ? `<tr><td>Discount</td><td class="r">− ${inr(inv.discount)}</td></tr>` : ''}
<tr><td>Taxable value</td><td class="r">${inr(taxable)}</td></tr>
${Number(inv.igst) ? `<tr><td>IGST 18%</td><td class="r">${inr(inv.igst)}</td></tr>` : `<tr><td>CGST 9%</td><td class="r">${inr(inv.cgst)}</td></tr><tr><td>SGST 9%</td><td class="r">${inr(inv.sgst)}</td></tr>`}
<tr class="grand"><td>Total</td><td class="r">${inr(inv.total)}</td></tr></table>
<p class="muted">${esc(amountInWords(Number(inv.total)))}</p>
<p class="muted">This is a computer-generated invoice and needs no signature.</p>
</body></html>`;
  const renderer = await makeRenderer();
  try {
    const pdf = await renderer.pdf(html);
    const key = `${inv.organizationId}/invoices/${inv.number.replace(/\//g, '-')}-${Date.now()}.pdf`;
    await files.put(key, pdf, 'application/pdf');
    await withContext(prisma, { kind: 'platform' }, async (tx) => {
      const file = await tx.file.create({ data: { organizationId: inv.organizationId, bucketKey: key, mime: 'application/pdf', size: pdf.length, checksum: createHash('sha256').update(pdf).digest('hex'), originalName: `${inv.number.replace(/\//g, '-')}.pdf`, scanStatus: 'clean' } });
      await tx.platformInvoice.update({ where: { id: inv.id }, data: { fileId: file.id } });
    });
  } finally {
    await renderer.close();
  }
}
