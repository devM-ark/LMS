/**
 * payments.js — the borrower-search autocomplete inside Add Payment,
 * the payment form, receipts, and voiding a payment.
 */

function renderPaymentBorrowerResults(query){
  const box = document.getElementById('paymentBorrowerResults');
  if(!box) return;
  const q = (query||'').trim().toLowerCase();
  if(!q){ box.classList.remove('show'); box.innerHTML=''; return; }
  // Only main borrowers: a group's co-borrowers are paid through the main
  // borrower's group payment (a co-borrower has a Household ID pointing to someone else).
  const isCoBorrower = b => b['Household ID'] && String(b['Household ID']) !== String(b['Borrower ID']);
  const eligible = (STATE?.borrowers||[]).filter(b => (b.status !== 'Paid' && b.status !== 'Renewed') && !isCoBorrower(b));
  const matched = eligible.filter(b=>{
    const idStr = String(b['Borrower ID']||'').toLowerCase();
    const nameStr = `${b['Last Name']||''} ${b['First Name']||''}`.toLowerCase();
    return idStr.includes(q) || nameStr.includes(q);
  });
  // One result per account (Borrower ID): an account with more than one open
  // loan (e.g. Amortized + Regular, or + Bonus) shows once, listing every
  // loan type — clicking it opens the combined Multiple Loan Payment screen
  // instead of forcing staff to search twice and pick one loan at a time.
  const byId = new Map();
  matched.forEach(b => { const k = String(b['Borrower ID']); if(!byId.has(k)) byId.set(k, []); byId.get(k).push(b); });
  const matches = [...byId.values()].slice(0,25);
  box.innerHTML = matches.length
    ? matches.map(rows => { const b = rows[0];
        const types = rows.map(loanTypeLabel).join(', ');
        return `<div class="item" data-id="${b['Borrower ID']}" data-loantype="${(rows.length===1 ? b['Loan Type'] : '').replace(/"/g,'&quot;')}">${b['Borrower ID']} — ${b['Last Name']}, ${b['First Name']} (${types})</div>`; }).join('')
    : `<div class="item" style="color:var(--muted);cursor:default;">No matches</div>`;
  box.classList.add('show');
}

document.getElementById('paymentBorrowerSearch')?.addEventListener('input', (e)=>{
  document.getElementById('paymentBorrowerSelect').value = ''; // clear selection until re-picked from the list
  document.getElementById('paymentBorrowerName').value = '';
  renderPaymentBorrowerResults(e.target.value);
});

document.getElementById('paymentBorrowerResults')?.addEventListener('click', (e)=>{
  const item = e.target.closest('.item[data-id]');
  if(!item) return;
  selectPaymentBorrower(item.dataset.id, item.dataset.loantype);
  document.getElementById('paymentBorrowerResults').classList.remove('show');
});

/* ===================== Add Payment: pick the due dates / loans being paid ===================== */

let payLines = [];    // every tickable line currently on the screen

const isPayOpen = x => !x['Renewed To'] && x.status !== 'Paid' && x.status !== 'Renewed';
const todayISO = () => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth()+1).padStart(2,'0') + '-' + String(t.getDate()).padStart(2,'0'); };
const roundMoney = n => Math.round((Number(n) || 0) * 100) / 100;

/** The open loans on this account — or, for a Group Loan, on the whole household —
 *  main borrower first, one person's loans together. */
function payableLoans(householdId){
  const order = t => ({ 'Regular Loan':0, 'Amortized Loan':1, 'Add-on Diminishing':2, 'Other Loan':3 }[t] ?? (isBonusLoanType(t) ? 4 : 5));
  const mainRank = x => String(x['Borrower ID']) === String(householdId) ? 0 : 1;
  return (STATE?.borrowers||[])
    .filter(x => isPayOpen(x) && String(x['Household ID'] || x['Borrower ID']) === String(householdId))
    .sort((a, c) => (mainRank(a) - mainRank(c)) || (Number(a['Borrower ID']) - Number(c['Borrower ID'])) || (order(a['Loan Type']) - order(c['Loan Type'])));
}

/** The tickable lines for one loan. Regular/Amortized show their unpaid due dates; loans
 *  with no schedule (Add-on, Bonus, Other Loan) get a single "pay any amount" line. */
function payLinesFor(m){
  const t = m['Loan Type'], today = todayISO();
  const base = { borrowerId: m['Borrower ID'], name: `${m['Last Name']}, ${m['First Name']}`, loanType: t, typeLabel: loanTypeLabel(m) };
  const lines = [];
  if(t === 'Regular Loan' || isInterestLoan(t)){
    // Only what is still unpaid. Nothing is pre-ticked: staff tick what is being paid now.
    (m.dueSchedule || []).filter(r => r.remaining > 0).forEach(r => {
      lines.push(Object.assign({}, base, { dueDate: r.date, label: fmtDate(r.date), remaining: r.remaining, overdue: r.date < today, checked: false, pay: '' }));
    });
    if(isInterestLoan(t)){
      lines.push(Object.assign({}, base, { dueDate: 'PRINCIPAL', label: 'Principal payment (optional)', remaining: Number(m.balance) || 0, principal: true, checked: false, pay: '' }));
    }
  } else {
    const bal = Number(m.balance) || 0;
    const label = t === 'Other Loan' ? 'Balance' : (m.nextDue ? 'Due ' + fmtDate(m.nextDue) : 'Balance');
    if(bal > 0) lines.push(Object.assign({}, base, { dueDate: '', label, remaining: bal, free: true, loanStatus: m.status, checked: false, pay: '' }));
    if(bal > 0 && isBonusLoanType(t) && m.interestFee > 0){
      lines.push(Object.assign({}, base, { dueDate: 'INTEREST', label: 'Interest only (+6 months)', remaining: m.interestFee, free: true, interest: true, loanStatus: m.status, checked: false, pay: '' }));
    }
  }
  return lines;
}

/** Current state of an unpaid line (ticking it does not record anything yet). */
function payLineStatus(l){
  if(l.principal) return '';
  if(l.free) return l.loanStatus === 'Active' ? 'Open' : (l.loanStatus || 'Open');
  return l.overdue ? 'PAST DUE' : (l.dueDate <= todayISO() ? 'DUE' : 'Upcoming');
}
const payStatusClass = st => ({ 'Paid':'status-Active', 'Partial':'status-Nearly-Due', 'PAST DUE':'status-Past-Due', 'Past Due':'status-Past-Due', 'DUE':'status-Nearly-Due', 'Due Today':'status-Nearly-Due', 'Partially Paid':'status-Nearly-Due' }[st] || 'status-Active');

function renderPayLines(){
  const wrap = document.getElementById('payLoansWrap');
  const body = document.getElementById('payLoansBody');
  if(!payLines.length){
    body.innerHTML = '<div class="empty">Nothing is waiting to be paid on this account.</div>';
    wrap.style.display = '';
    updatePayTotal();
    return;
  }
  const groups = [];
  payLines.forEach((l, i) => {
    const k = l.borrowerId + '|' + l.loanType;
    let g = groups.find(x => x.k === k);
    if(!g){ g = { k, name: l.name, loanType: l.typeLabel, items: [] }; groups.push(g); }
    g.items.push(i);
  });
  body.innerHTML = groups.map(g => `
    <div class="pay-loan">
      <div class="pay-loan-head"><b>${g.name}</b> — ${g.loanType}</div>
      <div class="pay-scroll"><table class="pay-table">
        <thead><tr><th></th><th>Due Date</th><th class="amt">Unpaid</th><th class="amt">Payment</th><th>Status</th></tr></thead>
        <tbody>${g.items.map(i => {
          const l = payLines[i], st = payLineStatus(l);
          const amountCell = l.principal ? '' : fmt(l.remaining);
          return `<tr data-i="${i}">
            <td><input type="checkbox" class="pay-check" ${l.checked ? 'checked' : ''}></td>
            <td>${l.label}</td>
            <td class="amt">${amountCell}</td>
            <td class="amt"><input type="number" class="pay-input" min="0" step="any" value="${l.pay === '' ? '' : l.pay}" ${l.checked ? '' : 'disabled'} placeholder="${l.principal ? 'any amount' : ''}"></td>
            <td><span class="status-pill ${payStatusClass(st)} pay-status">${st}</span></td></tr>`;
        }).join('')}</tbody></table></div>
    </div>`).join('');
  wrap.style.display = '';
  updatePayTotal();
}

function updatePayTotal(){
  const total = payLines.reduce((t, l) => t + ((l.checked && Number(l.pay) > 0) ? Number(l.pay) : 0), 0);
  document.getElementById('payTotal').textContent = fmt(roundMoney(total));
  updateAtmChangeCalc();
  return roundMoney(total);
}
const currentPayTotal = () => payLines.reduce((t, l) => t + ((l.checked && Number(l.pay) > 0) ? Number(l.pay) : 0), 0);

// Ticking a line / typing an amount updates that row and the total without redrawing the table.
document.getElementById('payLoansBody').addEventListener('change', e => {
  const cb = e.target.closest('.pay-check'); if(!cb) return;
  const tr = cb.closest('tr'), l = payLines[Number(tr.dataset.i)];
  l.checked = cb.checked;
  const inp = tr.querySelector('.pay-input');
  inp.disabled = !cb.checked;
  if(cb.checked && (l.pay === '' || !(Number(l.pay) > 0)) && !l.principal){ l.pay = l.remaining; inp.value = l.remaining; }
  if(!cb.checked){ inp.value = ''; l.pay = ''; }
  if(l.interest) inp.readOnly = true;   // the interest fee is a fixed amount
  // Bonus Loan: pay the loan OR the interest only, never both at once.
  if(cb.checked && l.free){
    document.querySelectorAll('#payLoansBody tr[data-i]').forEach(other => {
      const o = payLines[Number(other.dataset.i)], box = other.querySelector('.pay-check');
      if(o !== l && o.borrowerId === l.borrowerId && o.loanType === l.loanType && box.checked){ box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); }
    });
  }
  updatePayTotal();
});
document.getElementById('payLoansBody').addEventListener('input', e => {
  const inp = e.target.closest('.pay-input'); if(!inp) return;
  const tr = inp.closest('tr'), l = payLines[Number(tr.dataset.i)];
  l.pay = inp.value === '' ? '' : Number(inp.value);
  updatePayTotal();
});

function selectPaymentBorrower(id, loanType){
  const b = findLoanRow(id, loanType);
  if(!b) return;
  document.getElementById('paymentBorrowerSelect').value = id;
  document.getElementById('paymentLoanTypeHidden').value = b['Loan Type'] || '';
  document.getElementById('paymentBorrowerSearch').value = `${id} — ${b['Last Name']}, ${b['First Name']}`;
  document.getElementById('paymentBorrowerName').value = `${b['Last Name']}, ${b['First Name']}`;

  // Default (not locked) Mode of Payment based on whether this borrower's
  // ATM card is on file — staff can still change it to anything.
  const modeSelect = document.getElementById('paymentModeSelect');
  modeSelect.value = String(b['ATMOption']).trim().toLowerCase() === 'yes' ? 'ATM' : 'Cash';
  updateAtmChangeCalcVisibility();

  // Everything payable on this account (or the whole household, for a Group Loan).
  const householdId = b['Household ID'] || b['Borrower ID'];
  payLines = [];
  payableLoans(householdId).forEach(m => payLines.push(...payLinesFor(m)));
  renderPayLines();
}



document.addEventListener('click', (e)=>{
  if(e.target.id !== 'paymentBorrowerSearch' && !e.target.closest('#paymentBorrowerResults')){
    document.getElementById('paymentBorrowerResults')?.classList.remove('show');
  }
});

function buildReceiptCopy(payment, borrower, copyLabel){
  const companyName = (STATE?.settings && STATE.settings.CompanyName) || "Manalo's Lending Corporation";
  const name = payment['Borrower Name'] || (borrower ? `${borrower['Last Name']}, ${borrower['First Name']}` : String(payment['Borrower ID']));
  const loanType = borrower ? borrower['Loan Type'] : '—';
  return `
    <div class="receipt-copy">
      <div style="text-align:center;border-bottom:2px solid var(--gold);padding-bottom:8px;margin-bottom:10px;">
        <div style="font-family:Arial,sans-serif;font-weight:bold;font-size:.95rem;color:var(--navy);">${companyName}</div>
        <div style="font-family:Arial,sans-serif;font-size:.65rem;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;margin-top:2px;">Official Receipt</div>
        <div style="font-family:Arial,sans-serif;font-size:.62rem;color:var(--gold);text-transform:uppercase;letter-spacing:.08em;margin-top:4px;font-weight:700;">${copyLabel}</div>
      </div>
      <table style="width:100%;font-family:Arial,sans-serif;font-size:.72rem;border-collapse:collapse;">
        <tr><td style="padding:3px 0;color:var(--muted);">OR No.</td><td style="padding:3px 0;text-align:right;font-weight:700;">${payment['OR / Reference No.']}</td></tr>
        <tr><td style="padding:3px 0;color:var(--muted);">Date</td><td style="padding:3px 0;text-align:right;">${fmtDate(payment['Payment Date'])}</td></tr>
        <tr><td style="padding:3px 0;color:var(--muted);">Borrower</td><td style="padding:3px 0;text-align:right;">${name}</td></tr>
        <tr><td style="padding:3px 0;color:var(--muted);">Loan Type</td><td style="padding:3px 0;text-align:right;">${loanType}</td></tr>
        <tr><td colspan="2" style="border-top:1px solid var(--line);padding-top:6px;"></td></tr>
        <tr><td style="padding:3px 0;font-weight:700;color:var(--navy);">Amount Paid</td><td style="padding:3px 0;text-align:right;font-weight:700;color:var(--navy);font-size:.9rem;">${fmt(payment['Amount Paid'])}</td></tr>
        <tr><td style="padding:3px 0;color:var(--muted);">Mode of Payment</td><td style="padding:3px 0;text-align:right;">${payment['Mode of Payment']}</td></tr>
        <tr><td style="padding:3px 0;color:var(--muted);">Received By</td><td style="padding:3px 0;text-align:right;">${payment['Received By'] || '—'}</td></tr>
      </table>
      <div style="text-align:center;font-size:.6rem;color:var(--muted);margin-top:10px;font-style:italic;">This receipt is system generated.</div>
    </div>`;
}

function buildReceiptHTML(payment, borrower){
  return `<div class="receipt-copies">
    ${buildReceiptCopy(payment, borrower, 'Borrower Copy')}
    <div class="receipt-divider"></div>
    ${buildReceiptCopy(payment, borrower, 'Company Copy')}
  </div>`;
}

function showReceipt(payment, borrower){
  document.getElementById('receiptContent').innerHTML = buildReceiptHTML(payment, borrower);
  openModal('receiptModal');
}

/** Receipt for a payment that was entered offline and hasn't synced yet. */
function showPendingReceipt(orNumber, borrowerId){
  const payment = (STATE?.payments||[]).find(p => p._pending && p['OR / Reference No.'] === orNumber && String(p['Borrower ID']) === String(borrowerId));
  if(!payment){ alert('Payment not found.'); return; }
  showReceipt(payment, findLoanRow(payment['Borrower ID'], payment['Loan Type']));
}

function showReceiptForRow(rowNum){
  const payment = (STATE?.payments||[]).find(p => p._row === rowNum);
  if(!payment){ alert('Payment not found.'); return; }
  const borrower = findLoanRow(payment['Borrower ID'], payment['Loan Type']);
  showReceipt(payment, borrower);
}

document.getElementById('paymentForm').addEventListener('submit', async (e)=>{
  e.preventDefault();
  const btn = e.target.querySelector('button[type=submit]');
  if(btn.disabled) return;
  const msgEl = document.getElementById('paymentMsg');
  if(!document.getElementById('paymentBorrowerSelect').value){
    msgEl.textContent = 'Search and select a borrower first.'; msgEl.style.color = 'var(--bad)'; return;
  }
  const ticked = payLines.filter(l => l.checked);
  if(!ticked.length){ msgEl.textContent = 'Tick at least one due date or loan to pay.'; msgEl.style.color = 'var(--bad)'; return; }
  for(const l of ticked){
    const amt = Number(l.pay);
    const where = `${l.name} (${l.loanType})${l.dueDate && l.dueDate !== 'PRINCIPAL' ? ' — ' + l.label : ''}`;
    if(!(amt > 0)){ msgEl.textContent = `Enter the amount for ${where}, or untick it.`; msgEl.style.color = 'var(--bad)'; return; }
    if(amt > l.remaining + 0.005){ msgEl.textContent = `The amount for ${where} is more than the ${fmt(l.remaining)} still owed.`; msgEl.style.color = 'var(--bad)'; return; }
  }
  btn.disabled = true;
  msgEl.textContent = 'Please wait while we record the payment.';
  msgEl.style.color = 'var(--muted)';
  try{
    const out = await postAction('addSchedulePayment', {
      lines: ticked.map(l => ({ borrowerId: l.borrowerId, loanType: l.loanType, dueDate: l.dueDate, amount: roundMoney(l.pay), name: l.name })),
      paymentDate: document.getElementById('paymentDateInput').value,
      mode: document.getElementById('paymentModeSelect').value,
      receivedBy: document.getElementById('paymentReceivedByInput').value
    });
    if(out && out.success){
      showToast(out.queued ? SAVED_OFFLINE_MSG : 'Payment recorded successfully.');
      if(!out.queued) markLinesPaid(ticked);   // offline entries are already applied
      payLines = [];
      document.getElementById('payLoansWrap').style.display = 'none';
      e.target.reset();
      document.getElementById('paymentBorrowerSelect').value = '';
      document.getElementById('paymentLoanTypeHidden').value = '';
      closeModal('addPaymentModal');
      showGroupReceipt(out);
      await loadData();
    } else {
      msgEl.textContent = '';
    }
  } finally { btn.disabled = false; }
});

/** Hides what was just paid right away, without waiting for the server reload. */
function markLinesPaid(lines){
  lines.forEach(l => {
    const loan = (STATE?.borrowers||[]).find(b => isPayOpen(b) && String(b['Borrower ID']) === String(l.borrowerId) && b['Loan Type'] === l.loanType);
    if(!loan) return;
    const amt = roundMoney(l.pay);
    if(l.dueDate && l.dueDate !== 'PRINCIPAL'){
      (loan.dueSchedule || []).forEach(r => { if(r.date === l.dueDate) r.remaining = roundMoney(r.remaining - amt); });
    } else {
      loan.balance = roundMoney(loan.balance - amt);
    }
  });
}

function showGroupReceipt(out){
  const companyName = (STATE?.settings && STATE.settings.CompanyName) || "Manalo's Lending Corporation Inc.";
  const isRealHousehold = new Set((out.allocations||[]).filter(a => a.amount > 0).map(a => String(a.borrowerId))).size > 1;
  const rows = out.allocations.filter(a => a.amount > 0).map(a => `
    <tr><td style="padding:4px 0;">${a.name} <span style="color:var(--muted);">(${a.loanType}${a.dueDate === 'INTEREST' ? ' — interest only' : a.dueDate === 'PRINCIPAL' ? ' — principal' : (a.dueDate ? ' — due ' + fmtDate(a.dueDate) : '')})</span></td><td style="padding:4px 0;text-align:right;">${fmt(a.amount)}</td></tr>
  `).join('');
  const total = out.allocations.reduce((s,a) => s + a.amount, 0);
  document.getElementById('receiptContent').innerHTML = `
    <div style="text-align:center;border-bottom:2px solid var(--gold);padding-bottom:8px;margin-bottom:10px;">
      <div style="font-family:Arial,sans-serif;font-weight:bold;font-size:.95rem;color:var(--navy);">${companyName}</div>
      <div style="font-family:Arial,sans-serif;font-size:.65rem;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;margin-top:2px;">Official Receipt${isRealHousehold ? ' — Group Loan Payment' : ((out.allocations||[]).filter(a => a.amount > 0).length > 1 ? ' — Multiple Loan Payment' : '')}</div>
    </div>
    <table style="width:100%;font-family:Arial,sans-serif;font-size:.72rem;border-collapse:collapse;">
      <tr><td style="padding:3px 0;color:var(--muted);">OR No.</td><td style="padding:3px 0;text-align:right;font-weight:700;">${out.orNumber}</td></tr>
      <tr><td colspan="2" style="border-top:1px solid var(--line);padding-top:8px;font-weight:700;color:var(--navy);">Payment for:</td></tr>
      ${rows}
      <tr><td style="padding-top:6px;border-top:1px solid var(--line);font-weight:700;">Total</td><td style="padding-top:6px;border-top:1px solid var(--line);text-align:right;font-weight:700;">${fmt(total)}</td></tr>
    </table>
    ${out.shortfall ? `<div style="margin-top:10px;font-size:.72rem;color:var(--bad);">Note: the amount paid was short — one or more loans above did not receive their full amount due this cutoff.</div>` : ''}
    <div style="text-align:center;font-size:.6rem;color:var(--muted);margin-top:10px;font-style:italic;">This receipt is system generated.</div>
  `;
  openModal('receiptModal');
}

let voidingInFlight = false;
async function voidPayment(rowId){
  if(voidingInFlight) return;
  const reason = prompt('Reason for voiding this payment?');
  if(reason === null) return;
  voidingInFlight = true;
  try{ if(await postAction('voidPayment', {rowId, reason})) loadData(); }
  finally { voidingInFlight = false; }
}

function openAddPaymentModal(preselectBorrowerId, preselectLoanType){
  document.getElementById('paymentBorrowerSearch').value = '';
  document.getElementById('paymentBorrowerSelect').value = '';
  document.getElementById('paymentLoanTypeHidden').value = '';
  document.getElementById('paymentBorrowerName').value = '';
  setTodayDefault('paymentDateInput');
  const rb = document.getElementById('paymentReceivedByInput');
  if(rb && SESSION && !rb.value) rb.value = SESSION.name;
  document.getElementById('paymentMsg').textContent = '';
  document.getElementById('atmAmountReceivedInput').value = '';
  document.getElementById('atmChangeResult').textContent = '';
  payLines = [];
  document.getElementById('payLoansWrap').style.display = 'none';
  document.getElementById('payLoansBody').innerHTML = '';
  document.getElementById('payTotal').textContent = fmt(0);
  updateAtmChangeCalcVisibility();
  openModal('addPaymentModal');
  if(preselectBorrowerId) selectPaymentBorrower(preselectBorrowerId, preselectLoanType);
}

/** Jumps from the Nearly Due / Past Due dashboard modals straight into
 *  Record Payment for that borrower, without staff needing to re-search. */
function payFromModal(borrowerId, sourceModalId, loanType){
  closeModal(sourceModalId);
  openAddPaymentModal(borrowerId, loanType);
}

/** ATM Change Calculator — a pure cash-counting helper for staff, never
 *  submitted with the payment. When a borrower's ATM deposit exceeds the
 *  amount actually being applied to their loan (the "Amount Paid" field),
 *  returning the excess as cash carries a fixed service charge: ₱10 per
 *  every ₱500 (or part thereof) of change — e.g. ₱1–500 change costs ₱10,
 *  ₱501–1000 costs ₱20, and so on. */
function updateAtmChangeCalcVisibility(){
  const isAtm = document.getElementById('paymentModeSelect').value === 'ATM';
  document.getElementById('atmChangeCalcWrap').style.display = isAtm ? '' : 'none';
  if(!isAtm){
    document.getElementById('atmAmountReceivedInput').value = '';
    document.getElementById('atmChangeResult').textContent = '';
  }
}

/** Tiered ATM change/handling fee. Uses the editable table from Settings →
 *  ATM Change Calculator when configured (STATE.settings.ATMChangeFeeTiers);
 *  otherwise falls back to the built-in default table:
 *    ₱1–500=10   ₱501–1000=15   ₱1001–1500=25   ₱1501–2000=30
 *    ₱2001–2500=40   ₱2501–3000=45   ₱3001–3500=55   …
 *  Amounts above the highest configured tier keep extending the pattern set
 *  by the last two tiers (same peso-per-fee rate, repeating). */
function atmChangeFee(excess){
  if (excess <= 0) return 0;
  const tiers = parseAtmChangeTiers(STATE?.settings?.ATMChangeFeeTiers);
  if(tiers && tiers.length){
    const hit = tiers.find(t => excess <= t.max);
    if(hit) return hit.fee;
    const last = tiers[tiers.length - 1];
    const prev = tiers.length > 1 ? tiers[tiers.length - 2] : { max: 0, fee: 0 };
    const stepMax = last.max - prev.max || last.max;
    const stepFee = last.fee - prev.fee;
    const extra = Math.ceil((excess - last.max) / stepMax);
    return last.fee + extra * stepFee;
  }
  const n = Math.ceil(excess / 500); // which 500-peso bracket the excess falls in
  const k = Math.floor((n - 1) / 2);
  return 10 + 15 * k + (n % 2 === 0 ? 5 : 0);
}

function updateAtmChangeCalc(){
  const resultEl = document.getElementById('atmChangeResult');
  const received = Number(document.getElementById('atmAmountReceivedInput').value) || 0;
  // The amount paid is the total of everything ticked above.
  const paid = currentPayTotal();
  const excess = received - paid;
  if(received <= 0 || excess <= 0){ resultEl.textContent = ''; return; }
  const charge = atmChangeFee(excess);
  const netChange = Math.round((excess - charge) * 100) / 100;

  const id = document.getElementById('paymentBorrowerSelect').value;
  const loanType = document.getElementById('paymentLoanTypeHidden').value;
  const b = id ? findLoanRow(id, loanType) : null;
  const contact = b && normalizePhoneDisplay(b['Contact Number']);
  // Editable in Settings → ATM Change Calculator; falls back to the default English text.
  const msgTpl = (contact ? STATE?.settings?.ATMChangeMessageTemplate : STATE?.settings?.ATMChangeNoContactTemplate)
    || (contact ? 'Send the amount {amount} to {contact}.' : 'No contact number is available for this borrower. The change is {amount}.');
  const instruction = msgTpl.replace(/\{amount\}/g, fmt(netChange)).replace(/\{contact\}/g, contact || '');

  resultEl.innerHTML = `Change to give back: <b>${fmt(netChange)}</b> <span style="color:var(--muted);">(₱${excess.toLocaleString()} excess − ₱${charge} ATM change charge)</span><br>${instruction}`;
}

document.getElementById('paymentModeSelect').addEventListener('change', updateAtmChangeCalcVisibility);
document.getElementById('atmAmountReceivedInput').addEventListener('input', updateAtmChangeCalc);

let paymentsSearchQuery = '';
let paymentsSort = { key: 'Payment Date', dir: -1 }; // default: newest first

document.querySelectorAll('th.sortable[data-table="payments"]').forEach(th => {
  th.addEventListener('click', () => {
    const key = th.dataset.key;
    paymentsSort.dir = (paymentsSort.key === key) ? -paymentsSort.dir : 1;
    paymentsSort.key = key;
    renderPaymentsTable();
  });
});

document.getElementById('paymentsSearchInput')?.addEventListener('input', (e)=>{
  paymentsSearchQuery = e.target.value;
  renderPaymentsTable();
});

function renderPaymentsTable(){
  const ptbody = document.querySelector('#paymentsTable tbody');
  if(!ptbody || !STATE) return;
  const payments = STATE.payments || [];
  const q = paymentsSearchQuery.trim().toLowerCase();
  let visible = q ? payments.filter(p => {
    const name = (p['Borrower Name'] || '').toLowerCase();
    const id = String(p['Borrower ID'] || '').toLowerCase();
    const or = String(p['OR / Reference No.'] || '').toLowerCase();
    return name.includes(q) || id.includes(q) || or.includes(q);
  }) : payments;
  if(paymentsSort.key){
    const kind = paymentsSort.key === 'Payment Date' ? 'date' : (paymentsSort.key === 'Amount Paid' ? 'number' : 'text');
    visible = sortRows(visible, paymentsSort.key, paymentsSort.dir, kind);
  }
  updateSortHeaderClasses('payments', paymentsSort.key, paymentsSort.dir);
  const total = visible.length;
  visible = paginate('payments', visible, q + paymentsSort.key + paymentsSort.dir, 'paymentsTable', renderPaymentsTable);
  ptbody.innerHTML = total ? visible.map(p=>`
    <tr>
      <td>${fmtDate(p['Payment Date'])}</td>
      <td>${p['Borrower Name'] || p['Borrower ID']}</td>
      <td>${p['OR / Reference No.']}</td>
      <td>${fmt(p['Amount Paid'])}</td>
      <td>${p['Mode of Payment']}</td>
      <td>${p._pending ? '<span class="status-pill status-Nearly-Due">Pending sync</span>' : (p.Status==='VOID' ? '<span class="status-pill status-Past-Due">VOID</span>' : `<span class="status-pill status-Active">${p.Status || 'Payment Success'}</span>`)}</td>
      <td class="no-print"><button class="btn small ghost" onclick="${p._pending ? `showPendingReceipt('${p['OR / Reference No.']}', ${p['Borrower ID']})` : `showReceiptForRow(${p._row})`}">View</button></td>
      <td class="no-print admin-only" style="display:${isAdmin()?'':'none'}">
        ${(p.Status==='VOID' || p._pending) ? '' : `<button class="btn small danger" onclick="voidPayment(${p._row})">Void</button>`}
      </td>
    </tr>`).join('') : `<tr><td colspan="8" class="empty">${q ? 'No payments match "'+q+'"' : 'No payments yet'}</td></tr>`;
}
