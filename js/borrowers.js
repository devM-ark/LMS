/**
 * borrowers.js — Masterlist table rendering, the Add/Edit Borrower
 * modals (including the loan-type/amount/cutoff auto-fill logic), and
 * the Statement of Account (SOA) view.
 */

let masterlistSort = { key: null, dir: 1 };
let expandedHouseholds = new Set();

function toggleHouseholdExpand(householdId){
  const key = String(householdId);
  if(expandedHouseholds.has(key)) expandedHouseholds.delete(key);
  else expandedHouseholds.add(key);
  renderBorrowersTable();
}

function sortRows(rows, key, dir, kind){
  return [...rows].sort((a, b) => {
    let av, bv;
    if(key === 'name'){ av = `${a['Last Name']||''} ${a['First Name']||''}`.toLowerCase(); bv = `${b['Last Name']||''} ${b['First Name']||''}`.toLowerCase(); }
    else { av = a[key]; bv = b[key]; }
    if(kind === 'date'){ av = av ? new Date(av).getTime() : -Infinity; bv = bv ? new Date(bv).getTime() : -Infinity; }
    else if(kind === 'number'){ av = Number(av) || 0; bv = Number(bv) || 0; }
    else { av = String(av ?? '').toLowerCase(); bv = String(bv ?? '').toLowerCase(); }
    if(av < bv) return -1 * dir;
    if(av > bv) return 1 * dir;
    return 0;
  });
}

function updateSortHeaderClasses(tableId, activeKey, dir){
  document.querySelectorAll(`th.sortable[data-table="${tableId}"]`).forEach(th => {
    th.classList.remove('sort-asc', 'sort-desc');
    if(th.dataset.key === activeKey) th.classList.add(dir === 1 ? 'sort-asc' : 'sort-desc');
  });
}

document.querySelectorAll('th.sortable[data-table="masterlist"]').forEach(th => {
  th.addEventListener('click', () => {
    const key = th.dataset.key;
    masterlistSort.dir = (masterlistSort.key === key) ? -masterlistSort.dir : 1;
    masterlistSort.key = key;
    renderBorrowersTable();
  });
});

function renderBorrowersTable(){
  const mtbody = document.querySelector('#masterlistTable tbody');
  if(!mtbody || !STATE) return;
  const borrowers = STATE.borrowers || [];
  const q = (borrowerSearchQuery || '').trim().toLowerCase();
  // Default view: Active Borrowers only (any unpaid loan). Searching reaches
  // every borrower, including Paid ones, so paid history is still findable.
  const pool = q ? borrowers : borrowers.filter(b => (b.status !== 'Paid' && b.status !== 'Renewed'));
  let visibleBorrowers = q ? pool.filter(b => {
    const idStr = String(b['Borrower ID'] || '').toLowerCase();
    const displayIdStr = String(formatBorrowerId(b) || '').toLowerCase();
    const originalIdStr = String(b['Original Borrower ID'] || '').toLowerCase();
    const nameStr = `${b['Last Name']||''} ${b['First Name']||''}`.toLowerCase();
    return idStr.includes(q) || displayIdStr.includes(q) || originalIdStr.includes(q) || nameStr.includes(q);
  }) : pool;
  if(masterlistSort.key){
    const kind = masterlistSort.key === 'cutoffAmountDue' ? 'number' : (masterlistSort.key === 'nextDue' ? 'date' : (masterlistSort.key === 'Borrower ID' ? 'number' : 'text'));
    visibleBorrowers = sortRows(visibleBorrowers, masterlistSort.key, masterlistSort.dir, kind);
  }
  // Name / ID order: a group is placed by its MAIN borrower (the name shown on its row),
  // not by whichever member happens to come first alphabetically.
  if(masterlistSort.key === 'name' || masterlistSort.key === 'Borrower ID'){
    const houseOf = x => String(x['Household ID'] || x['Borrower ID']);
    const houses = new Map();
    visibleBorrowers.forEach(x => { const k = houseOf(x); if(!houses.has(k)) houses.set(k, []); houses.get(k).push(x); });
    const mains = [...houses].map(([k, rows]) => rows.find(x => String(x['Borrower ID']) === k) || rows[0]);
    visibleBorrowers = sortRows(mains, masterlistSort.key, masterlistSort.dir, masterlistSort.key === 'name' ? 'text' : 'number')
      .flatMap(m => houses.get(houseOf(m)));
  }
  updateSortHeaderClasses('masterlist', masterlistSort.key, masterlistSort.dir);

  const householdsSeen = new Set();
  const rowsHtml = [];
  // One page = 100 borrowers/groups, so a group is never split across pages.
  const keyOf = x => String(x['Household ID'] || x['Borrower ID']);
  const pageKeys = new Set(paginate('masterlist', [...new Set(visibleBorrowers.map(keyOf))], q + masterlistSort.key + masterlistSort.dir, 'masterlistTable', () => renderBorrowersTable()));
  visibleBorrowers.filter(x => pageKeys.has(keyOf(x))).forEach(b => {
    const householdId = b['Household ID'] || b['Borrower ID'];
    const key = String(householdId);
    if(householdsSeen.has(key)) return;
    householdsSeen.add(key);
    const members = visibleBorrowers.filter(x => String(x['Household ID'] || x['Borrower ID']) === key);

    if(members.length === 1){
      rowsHtml.push(renderBorrowerRow(members[0], false));
      return;
    }

    const main = members.find(x => String(x['Borrower ID']) === key) || members[0];
    const isRealHousehold = new Set(members.map(x => String(x['Borrower ID']))).size > 1;
    const combinedDue = members
      .filter(x => x['Loan Type']==='Regular Loan' || isInterestLoan(x['Loan Type']))
      .reduce((s,x) => s + (Number(x.cutoffAmountDue)||0), 0);
    const priorityOrder = ['Past Due','Partially Paid','Due Today','Nearly Due','Unpaid','Eligible for Renewal','Active','Paid','Renewed'];
    const worst = members.reduce((acc,x) => priorityOrder.indexOf(x.status) < priorityOrder.indexOf(acc) ? x.status : acc, members[0].status);
    const earliestDue = members.filter(x => x.nextDue).map(x => x.nextDue).sort()[0];
    const isExpanded = expandedHouseholds.has(key);
    const groupLabel = isRealHousehold ? 'Group' : 'Multiple Loans';

    rowsHtml.push(`
      <tr style="cursor:pointer;" onclick="toggleHouseholdExpand('${key}')">
        <td>${formatBorrowerId(main)}</td>
        <td>${main['Last Name']}, ${main['First Name']} <span style="font-size:.68rem;color:var(--muted);">(${isExpanded?'▾':'▸'} ${groupLabel} · ${members.length} loans)</span></td>
        <td>${isRealHousehold ? 'Group Loan' : 'Multiple Loans'}</td>
        <td>${fmt(combinedDue)}</td>
        <td>${fmtDate(earliestDue)}</td>
        <td><span class="status-pill status-${((worst==='Eligible for Renewal'?'Active':worst)||'').replace(/\s+/g,'-')}">${worst==='Eligible for Renewal'?'Active':worst}</span></td>
        <td class="no-print"><button class="btn small ghost" onclick="event.stopPropagation();showSOA(${main['Borrower ID']}, '${(main['Loan Type']||'').replace(/'/g,"\\'")}', ${main._row})">View</button></td>
        <td class="no-print admin-only" style="display:${isAdmin()?'':'none'}"></td>
      </tr>`);

    if(isExpanded){
      // Group each borrower's own loans together (Aileen's Regular + Bonus
      // adjacent, not interleaved with her husband's loan), main borrower's
      // loans first. The ID is shown only on the summary row above — never on the
      // loan rows underneath (including Ride Ons) — the name stays on every row.
      const order = []; const seen = new Set();
      members.forEach(m => { const k = String(m['Borrower ID']); if(!seen.has(k)){ seen.add(k); order.push(k); } });
      order.sort((a,c) => (a===key?0:1) - (c===key?0:1));
      order.forEach(k => {
        members.filter(m => String(m['Borrower ID']) === k)
          .forEach(m => rowsHtml.push(renderBorrowerRow(m, true, false)));
      });
    }
  });

  mtbody.innerHTML = rowsHtml.length ? rowsHtml.join('') : `<tr><td colspan="8" class="empty">${q ? 'No borrowers match "'+q+'"' : 'No active borrowers'}</td></tr>`;
}

function renderBorrowerRow(b, indented, showId){
  if(showId === undefined) showId = true;
  const pendingTag = OFFLINE.hasPendingPayment(b['Borrower ID']) ? ' <span class="pending-tag" title="A payment for this borrower is saved on this device and waiting to sync — balance updates after sync">payment pending sync</span>' : '';
  const nameCell = indented
    ? `<span style="padding-left:22px;color:var(--muted);">↳ ${b['Last Name']}, ${b['First Name']}</span>${pendingTag}`
    : `${b['Last Name']}, ${b['First Name']}${pendingTag}`;
  return `
    <tr style="${indented ? 'background:#F7FAFB;' : ''}">
      <td>${showId ? formatBorrowerId(b) : ''}</td>
      <td>${nameCell}</td>
      <td>${loanTypeLabel(b)}</td>
      <td>${fmt(b.cutoffAmountDue)}</td>
      <td>${fmtDate(b.nextDue)}</td>
      <td><span class="status-pill status-${((b.status==='Eligible for Renewal'?'Active':b.status)||'').replace(/\s+/g,'-')}">${b.status==='Eligible for Renewal'?'Active':b.status}</span></td>
      <td class="no-print"><button class="btn small ghost" onclick="showSOA(${b['Borrower ID']}, '${(b['Loan Type']||'').replace(/'/g,"\\'")}', ${b._row})">View</button></td>
      <td class="no-print admin-only" style="display:${isAdmin()?'':'none'}"><button class="btn small ghost" onclick="openEdit(${b['Borrower ID']}, '${(b['Loan Type']||'').replace(/'/g,"\\'")}', ${b._row})">Edit</button></td>
    </tr>`;
}

function computeNextBorrowerId(){
  const year = new Date().getFullYear();
  const prefix = String(year);
  const existing = (STATE?.borrowers||[]).map(b => String(b['Borrower ID'])).filter(id => id.startsWith(prefix));
  let maxSeq = 0;
  // IDs already given to borrowers added offline (not synced yet) must be skipped too.
  existing.concat(OFFLINE.reservedBorrowerIds().filter(id => id.startsWith(prefix)))
    .forEach(id => { const seq = parseInt(id.slice(prefix.length), 10); if(!isNaN(seq) && seq > maxSeq) maxSeq = seq; });
  return prefix + String(maxSeq + 1).padStart(3, '0');
}

/** Shared by Add Borrower, Edit Borrower, and Renew Loan — returns the
 *  sorted list of preset amount tiers configured for a loan type + group. */
function getAmountTiersForType(type, group){
  return [...new Set((STATE?.loanTypes||[])
    .filter(lt => lt.LoanType === type && (!lt.Group || lt.Group === group || lt.Group === 'Both'))
    .map(lt => Number(lt.AmountTier)).filter(n => !isNaN(n)))].sort((a,b) => a-b);
}

function refreshLoanAmountField(){
  const typeSel = document.getElementById('borrowerLoanTypeSelect');
  const groupSel = document.getElementById('borrowerGroupSelect');
  const wrap = document.getElementById('loanAmountFieldWrap');
  if(!typeSel || !wrap) return;
  const type = typeSel.value;
  const group = groupSel ? groupSel.value : 'Teachers';
  // This function also runs on every background data refresh — remember what
  // staff already chose/typed so the amount never snaps back to the lowest tier.
  const prevField = document.getElementById('borrowerLoanAmountInput');
  const prevVal = prevField ? prevField.value : '';
  const prevOther = document.getElementById('borrowerOtherAmount')?.value || '';
  const sameContext = wrap.dataset.key === type + '|' + group;
  wrap.dataset.key = type + '|' + group;
  // Add-on Diminishing is a one-off, borrower-specific amount, not a repeatable
  // rate tier, so it always gets a plain manual entry field. Bonus Loan DOES
  // have configured tiers (amount + term + interest fee in Loan Types &
  // Rates) — it belongs in the same preset-dropdown path as Regular/Amortized.
  const isOther = type === 'Other Loan';
  const amtLabel = document.getElementById('loanAmountLabelText');
  if(amtLabel) amtLabel.textContent = isOther ? 'Balance Amount' : 'Loan Amount';
  if(isOther){
    wrap.innerHTML = `<input name="Loan Amount" id="borrowerLoanAmountInput" type="number" min="0" step="any" required placeholder="${isOther ? 'Enter the balance amount' : 'Enter the principal amount'}">`;
  } else {
    let tiers = getAmountTiersForType(type, group);
    if(type === 'Add-on Diminishing') tiers = getAmountTiersForType('Amortized Loan', group);
    if(tiers.length){
      wrap.innerHTML = `<select name="Loan Amount" id="borrowerLoanAmountInput" required>${tiers.map(t=>`<option value="${t}">₱${t.toLocaleString()}</option>`).join('')}${(isInterestLoan(type) || isBonusLoanType(type)) ? '<option value="other">Other amount…</option>' : ''}</select>`
        + ((isInterestLoan(type) || isBonusLoanType(type)) ? '<input id="borrowerOtherAmount" type="number" min="1" step="any" placeholder="Enter the amount" style="display:none;margin-top:6px;">' : '');
    } else {
      wrap.innerHTML = `<input name="Loan Amount" id="borrowerLoanAmountInput" type="number" required placeholder="No preset tiers — add one in Settings, or enter manually">`;
    }
  }
  const newField = document.getElementById('borrowerLoanAmountInput');
  if(sameContext && prevVal !== '' && (newField.tagName !== 'SELECT' || [...newField.options].some(o => o.value === prevVal))){
    newField.value = prevVal;
  }
  const other = document.getElementById('borrowerOtherAmount');
  const syncOther = () => {
    if(!other) return;
    const on = newField.value === 'other';   // the typed box then supplies "Loan Amount"
    other.style.display = on ? '' : 'none';
    other.required = on;
    other.name = on ? 'Loan Amount' : '';
    newField.name = on ? '' : 'Loan Amount';
  };
  if(other){
    if(sameContext) other.value = prevOther;
    other.addEventListener('input', updateCutoffAuto);
  }
  syncOther();
  newField.addEventListener(newField.tagName === 'SELECT' ? 'change' : 'input', () => { syncOther(); updateCutoffAuto(); });

  // Bonus Period (Mid-Year / Year-End) only applies to a Bonus Loan.
  const bonusWrap2 = document.getElementById('bonusPeriodFieldWrap');
  const bonusSel2 = document.getElementById('bonusPeriodSelect');
  const showBonus = isBonusLoanType(type);
  bonusWrap2.style.display = 'none';   // the period is picked in the Loan Type list
  bonusSel2.disabled = !showBonus;
  if(showBonus) bonusSel2.value = typeSel.selectedOptions[0]?.dataset.period || 'Mid-Year';

  // Payment Schedule (15/30, 5/20 or Monthly) applies to Regular Loan and Amortized Loan.
  // Monthly is open to every loan type and every Loan Group.
  const scheduleWrap = document.getElementById('paymentScheduleFieldWrap');
  const scheduleSelect = document.getElementById('borrowerPaymentScheduleSelect');
  const groupSel2 = document.getElementById('borrowerGroupSelect');
  const scheduled = type === 'Regular Loan' || isInterestLoan(type);
  if(scheduled){
    scheduleWrap.style.display = '';
    scheduleSelect.disabled = false;
    // Default to whichever cutoff days this Loan Group usually uses, but only
    // when nothing's been chosen yet — never overwrite a staff choice.
    if(!scheduleSelect.value) scheduleSelect.value = cutoffDaysForGroupDisplay(groupSel2 ? groupSel2.value : 'Teachers');
  } else {
    scheduleWrap.style.display = 'none';
    scheduleSelect.value = '';
    scheduleSelect.disabled = true;
  }

  // First Payment Date: where the payment schedule starts (required for Regular and Amortized).
  const fpdWrap = document.getElementById('firstPaymentDateWrap');
  const fpdInput = document.getElementById('borrowerFirstPaymentDateInput');
  const showFpd = scheduled;
  fpdWrap.style.display = showFpd ? '' : 'none';
  fpdInput.disabled = !showFpd;
  fpdInput.required = showFpd;
  if(!showFpd) fpdInput.value = '';

  // Amortized Loan has no term (it runs until the principal is paid) and Other Loan has no schedule at all.
  const termWrap = document.getElementById('termFieldWrap');
  const termInput0 = document.getElementById('borrowerTermInput');
  const noTerm = isInterestLoan(type) || isOther;
  termWrap.style.display = noTerm ? 'none' : '';
  termInput0.disabled = noTerm;
  if(noTerm) termInput0.value = '';
  applyOtherLoanLayout(isOther);
  updateCutoffAuto();
}
/** Other Loan only needs a name, a group and a balance — hide everything else. */
function applyOtherLoanLayout(isOther){
  const existing = document.getElementById('loanCategoryUISelect')?.value === 'Existing-Account';
  document.querySelectorAll('#borrowerForm .hide-for-other').forEach(el => { el.style.display = (isOther || existing) ? 'none' : ''; });
  const cutoffLabel = document.getElementById('cutoffAmountFieldLabel');
  if(cutoffLabel) cutoffLabel.style.display = isOther ? 'none' : '';
  const cutoffInput = document.getElementById('borrowerCutoffInput');
  if(cutoffInput) cutoffInput.disabled = isOther;
}
document.getElementById('borrowerPaymentScheduleSelect')?.addEventListener('change', updateCutoffAuto);

// Only Regular Loan is available to both groups — everything else is Teachers-only.
// Bonus Loan is never offered here — it can only be added via "Bonus Loan — Add
// to an Existing Borrower's Account", since it requires an already-active loan.
function refreshLoanTypeOptionsForGroup(){
  const groupSel = document.getElementById('borrowerGroupSelect');
  const typeSel = document.getElementById('borrowerLoanTypeSelect');
  if(!groupSel || !typeSel) return;
  const category = document.getElementById('loanCategoryUISelect')?.value;
  const group = groupSel.value;
  const loanTypes = STATE?.loanTypes || [];
  let names;
  if(loanTypes.length){
    // A loan type NAME is eligible for the selected group only if at least one of its
    // configured tiers is marked for that group (or "Both"/blank). This reads the actual
    // Group column from Settings — it no longer assumes eligibility from the type's name.
    names = [...new Set(loanTypes
      .filter(lt => !lt.Group || lt.Group === 'Both' || lt.Group === group)
      .map(lt => lt.LoanType))];
  } else {
    // No rate table configured yet — sensible fallback defaults.
    names = group === 'Teachers'
      ? ['Regular Loan','Amortized Loan','Add-on Diminishing']
      : ['Regular Loan'];
  }
  // Fixed list and order. Regular / Amortized depend on the group's rate table;
  // Bonus and Other are always offered.
  const bonusName = p => names.find(n => isBonusLoanType(n) && n.includes(p))
    || names.find(n => isBonusLoanType(n) && !/Mid-Year|Year-End/.test(n)) || 'Bonus Loan';
  const options = [
    ...['Regular Loan','Amortized Loan','Add-on Diminishing'].filter(n => names.includes(n) || (n === 'Add-on Diminishing' && names.includes('Amortized Loan'))).map(n => ({ value: n, text: n === 'Add-on Diminishing' ? 'Add-On Diminishing Loan' : n, period: '' })),
    ...['Mid-Year','Year-End'].map(p => ({ value: bonusName(p), text: `Bonus Loan (${p})`, period: p })),
    { value: 'Other Loan', text: 'Other Loan', period: '' }
  ];
  // Keep what staff picked across background refreshes.
  const prev = typeSel.selectedOptions[0];
  let pick = options.findIndex(o => prev && o.value === prev.value && o.period === (prev.dataset.period || ''));
  if(pick < 0) pick = category === 'Existing-Account' ? options.findIndex(o => o.period) : 0;
  typeSel.innerHTML = options.map((o, i) => `<option value="${o.value}" data-period="${o.period}"${i===pick?' selected':''}>${o.text}</option>`).join('');
  refreshLoanAmountField();
}
document.getElementById('borrowerGroupSelect')?.addEventListener('change', refreshLoanTypeOptionsForGroup);
document.getElementById('borrowerLoanTypeSelect')?.addEventListener('change', refreshLoanAmountField);

function updateCutoffAuto(){
  const typeEl = document.getElementById('borrowerLoanTypeSelect');
  const amtEl = document.getElementById('borrowerLoanAmountInput');
  const groupEl = document.getElementById('borrowerGroupSelect');
  const cutoffInput = document.getElementById('borrowerCutoffInput');
  const labelText = document.getElementById('cutoffAmountLabelText');
  const hint = document.getElementById('cutoffHint');
  if(!typeEl || !cutoffInput || !amtEl) return;
  const type = typeEl.value;
  const amt = Number(amtEl.value === 'other' ? document.getElementById('borrowerOtherAmount').value : amtEl.value);
  const group = groupEl ? groupEl.value : 'Teachers';
  hint.style.display = 'none';
  if(labelText) labelText.textContent = 'Amount per Cutoff' + autoSuffix();

  // Add-on Diminishing and Bonus Loan have no per-cutoff amount, so that box stays locked for everyone.
  const noCutoffAmount = isBonusLoanType(type);
  cutoffInput.readOnly = !isAdmin() || noCutoffAmount;
  cutoffInput.style.background = cutoffInput.readOnly ? '#EEF3F5' : '';
  if(type === 'Other Loan'){
    cutoffInput.value = '';
    cutoffInput.placeholder = 'N/A';
    return;
  }

  // Bonus Loan: nothing per cutoff, and every amount (listed or typed) runs on 6-month terms.
  if(isBonusLoanType(type)){
    cutoffInput.value = '';
    cutoffInput.placeholder = 'N/A';
    const term = document.querySelector('#borrowerForm input[name="Term (Months)"]');
    if(term) term.value = 6;
    return;
  }

  const match = (STATE?.loanTypes||[]).find(lt =>
    lt.LoanType === (type === 'Add-on Diminishing' ? 'Amortized Loan' : type) && Number(lt.AmountTier) === amt && (!lt.Group || lt.Group === group || lt.Group === 'Both'));

  const schedMonthly = document.getElementById('borrowerPaymentScheduleSelect')?.value === 'Monthly';
  if(isInterestLoan(type)){
    // Uses the configured rate for this tier (Amount Per Cutoff, or Amount Per Month on the
    // Monthly schedule). Falls back to 2.5% of principal per cutoff (5% per month) only if no
    // rate is configured. Amortized has no term, so nothing is filled in for it.
    const cfg = match && (schedMonthly ? match.AmountPerMonth : match.AmountPerCutoff);
    if(labelText) labelText.textContent = (schedMonthly ? 'Amount per Month' : 'Amount per Cutoff') + autoSuffix();
    if(cfg){
      cutoffInput.value = cfg;
    } else {
      const pct = schedMonthly ? 0.05 : 0.025;
      cutoffInput.value = amt > 0 ? Math.round(amt * pct * 100) / 100 : '';
      if(amt > 0 && amtEl.value !== 'other'){
        hint.textContent = `No configured ${schedMonthly ? 'Amount Per Month' : 'Amount Per Cutoff'} for this tier — falling back to ${schedMonthly ? '5%' : '2.5%'} of the loan amount. Add a rate under Settings → Loan Types & Rates to set the real amount.`;
        hint.style.display = 'block';
      }
    }
    return;
  }

  // Regular Loan on the Monthly schedule uses its own configured "Amount Per
  // Month" rate (a genuinely separate figure from Amount Per Cutoff, not
  // derived from it) — set this tier's Amount Per Month under Settings →
  // Loan Types & Rates.
  const isMonthly = type === 'Regular Loan' && schedMonthly;
  if(match){
    if(isMonthly){
      cutoffInput.value = match.AmountPerMonth || '';
      if(labelText) labelText.textContent = 'Amount per Month' + autoSuffix();
      if(!match.AmountPerMonth){
        hint.textContent = 'This tier has no configured Amount Per Month yet — add one under Settings → Loan Types & Rates.';
        hint.style.display = 'block';
      }
    } else {
      cutoffInput.value = match.AmountPerCutoff ?? '';
      if(labelText) labelText.textContent = 'Amount per Cutoff' + autoSuffix();
    }
    const termInput = document.querySelector('#borrowerForm input[name="Term (Months)"]');
    if(termInput && match.TermMonths) termInput.value = match.TermMonths;
  } else {
    cutoffInput.value = '';
    hint.textContent = 'No matching rate found for this amount/group — add this tier under Settings → Loan Types & Rates.';
    hint.style.display = 'block';
  }
}

document.getElementById('borrowerForm').addEventListener('submit', async (e)=>{
  e.preventDefault();
  const btn = e.target.querySelector('button[type=submit]');
  if(btn.disabled) return;
  const msgEl = document.getElementById('borrowerMsg');
  const loanCategoryUIVal = document.getElementById('loanCategoryUISelect').value;
  if(loanCategoryUIVal === 'Group-Co' && !document.getElementById('householdIdHidden').value){
    msgEl.textContent = 'Search and select the main borrower for this group before saving.';
    msgEl.style.color = 'var(--bad)';
    return;
  }
  if(loanCategoryUIVal === 'Existing-Account' && !document.getElementById('borrowerIdField').value){
    msgEl.textContent = 'Search and select which existing borrower this Bonus Loan belongs to.';
    msgEl.style.color = 'var(--bad)';
    return;
  }
  btn.disabled = true;
  const originalLabel = btn.textContent;
  btn.textContent = 'Saving…';
  const data = Object.fromEntries(new FormData(e.target));
  if(loanCategoryUIVal === 'Existing-Account') data['Borrower ID'] = existingAccountId || data['Borrower ID'];
  msgEl.textContent = 'Please wait while we save the borrower.';
  msgEl.style.color = 'var(--muted)';
  try{
    const out = await postAction('addBorrower', {data});
    if(out){
      showToast(out.queued ? SAVED_OFFLINE_MSG : 'Borrower added successfully.');
      if(isInterestLoan(data['Loan Type'])){
        showAddOnDiminishingNotice(data);
      }
      e.target.reset();
      setTodayDefault('borrowerReleaseDateInput');
      await loadData();
      refreshLoanTypeOptionsForGroup();
      closeModal('addBorrowerModal');
    } else {
      msgEl.textContent = '';
    }
  } finally { btn.disabled = false; btn.textContent = originalLabel; }
});

/** Add-on Diminishing and Amortized loans both deduct one cutoff's worth of
 *  interest upfront at release (5%, matching the compounding rate used in
 *  computeAddOnDiminishing and the 2.5%-per-cutoff/5%-per-month rate used in
 *  computeAmortized — both in LoanCalculationService.gs; keep these in sync
 *  if either rate ever changes). This just reminds staff how much cash to
 *  actually hand over; it doesn't touch the stored Loan Amount or balance
 *  math. */
function showAddOnDiminishingNotice(data){
  const amount = Number(data['Loan Amount']) || 0;
  const interest = Math.round(amount * 0.05);
  const net = amount - interest;
  const name = `${data['First Name'] || ''} ${data['Last Name'] || ''}`.trim() || 'The borrower';
  document.getElementById('addOnDiminishingNoticeText').innerHTML =
    `Please deduct the amount <b>${fmt(interest)}</b> before releasing the loan.<br><br>` +
    `<b>${name}</b> will receive the amount of <b>${fmt(net)}</b> upon release.`;
  openModal('addOnDiminishingNoticeModal');
}

document.getElementById('editForm').addEventListener('submit', async (e)=>{
  e.preventDefault();
  const btn = e.target.querySelector('button[type=submit]');
  if(btn.disabled) return;
  btn.disabled = true;
  try{
    const data = Object.fromEntries(new FormData(e.target));
    if(editingRow) data._row = editingRow;
    const out = await postAction('updateBorrower', {data});
    if(out){ if(out.queued) showToast(SAVED_OFFLINE_MSG); closeModal('editModal'); loadData(); }
  } finally { btn.disabled = false; }
});

let editingRow = null;
let existingAccountId = null; // Borrower ID picked in "Add Another Loan to an Existing Account"
function openEdit(id, loanType, row){
  const b = (row && (STATE.borrowers||[]).find(x => x._row === row)) || findLoanRow(id, loanType);
  if(!b) return;
  editingRow = b._row || null;
  const form = document.getElementById('editForm');
  ['Borrower ID','Last Name','First Name','Loan Type','Contact Number','Address']
    .forEach(k => { if(form[k]) form[k].value = b[k] ?? ''; });
  // Release Date comes back as a full ISO timestamp (e.g. "2026-08-30T00:00:00.000Z"),
  // but a <input type="date"> only accepts the plain yyyy-mm-dd portion — anything
  // else is silently rejected and the field just shows empty.
  form['Release Date'].value = b['Release Date'] ? String(b['Release Date']).slice(0, 10) : '';
  refreshEditLoanAmountField(b);
  document.getElementById('addPrincipalBox').style.display = isInterestLoan(b['Loan Type']) && b.status !== 'Paid' ? '' : 'none';
  document.getElementById('addPrincipalAmount').value = '';
  document.getElementById('addPrincipalDate').value = todayISO();
  document.getElementById('addPrincipalInfo').textContent = 'Principal balance now: ' + fmt(b.balance);
  openModal('editModal');
}

/** Populates the Edit Borrower Loan Amount field the same way Add Borrower
 *  does (preset tier dropdown, or manual entry for Add-on Diminishing), pre-
 *  selected to the borrower's current amount, and keeps Term/Amount-per-
 *  cutoff auto-filled + locked from whichever tier matches. */
function refreshEditLoanAmountField(b){
  const wrap = document.getElementById('editLoanAmountFieldWrap');
  const type = b['Loan Type'];
  const group = b['Group'] || 'Teachers';
  const currentAmount = Number(b['Loan Amount']) || '';

  if(type === 'Add-on Diminishing'){
    wrap.innerHTML = `<input name="Loan Amount" id="editLoanAmountInput" type="number" required value="${currentAmount}">`;
  } else {
    const tiers = getAmountTiersForType(type, group);
    if(tiers.length){
      wrap.innerHTML = `<select name="Loan Amount" id="editLoanAmountInput" required>${tiers.map(t=>`<option value="${t}" ${t===currentAmount?'selected':''}>₱${t.toLocaleString()}</option>`).join('')}</select>`;
    } else {
      wrap.innerHTML = `<input name="Loan Amount" id="editLoanAmountInput" type="number" required value="${currentAmount}">`;
    }
  }

  const updateLockedFields = () => {
    const amtField = document.getElementById('editLoanAmountInput');
    const amt = Number(amtField.value) || 0;
    const form = document.getElementById('editForm');
    if(type === 'Add-on Diminishing'){
      form['Term (Months)'].value = '';
      form['Amount/Cut-off'].value = '';
      return;
    }
    const match = (STATE?.loanTypes||[]).find(lt => lt.LoanType === type && Number(lt.AmountTier) === amt && (!lt.Group || lt.Group === group || lt.Group === 'Both'));
    form['Term (Months)'].value = match ? (match.TermMonths ?? '') : '';
    if(type === 'Amortized Loan'){
      // Fixed formula, not a configured tier: 2.5% of the loan amount.
      form['Amount/Cut-off'].value = amt > 0 ? Math.round(amt * 0.025 * 100) / 100 : '';
    } else {
      form['Amount/Cut-off'].value = match ? (match.AmountPerCutoff ?? '') : '';
    }
  };
  const newField = document.getElementById('editLoanAmountInput');
  newField.addEventListener(newField.tagName === 'SELECT' ? 'change' : 'input', updateLockedFields);
  updateLockedFields();
}

/** Term and Amount per Cutoff are filled in automatically from Settings → Loan
 *  Types & Rates. Admins and above may overwrite them for an individual loan;
 *  regular staff see them locked. (The server enforces this too.) */
function autoSuffix(){ return isAdmin() ? ' (auto)' : ' (auto)'; }
function applyTermAmountEditable(){
  const lock = !isAdmin();
  const term = document.getElementById('borrowerTermInput');
  const lbl = document.getElementById('termLabelText');
  if(term){ term.readOnly = lock; term.style.background = lock ? '#EEF3F5' : ''; }
  if(lbl) lbl.textContent = 'Term (Months)' + autoSuffix();
  const cutoff = document.getElementById('borrowerCutoffInput');
  if(cutoff){ cutoff.readOnly = lock; cutoff.style.background = lock ? '#EEF3F5' : ''; }
}

function openAddBorrowerModal(){
  applyTermAmountEditable();
  const fpd0 = document.getElementById('borrowerFirstPaymentDateInput'); if(fpd0) fpd0.value = '';
  const idField = document.getElementById('borrowerIdField');
  if(idField) idField.value = computeNextBorrowerId();
  refreshLoanTypeOptionsForGroup();
  setTodayDefault('borrowerReleaseDateInput');
  document.getElementById('borrowerMsg').textContent = '';
  document.getElementById('cutoffHint').style.display = 'none';
  document.getElementById('loanCategoryUISelect').value = 'Individual';
  document.getElementById('loanCategoryHidden').value = 'Individual';
  document.getElementById('householdIdHidden').value = '';
  document.getElementById('coBorrowerSearchWrap').style.display = 'none';
  document.getElementById('coBorrowerSearchInput').value = '';
  document.getElementById('coBorrowerSelectedInfo').textContent = '';
  document.getElementById('coBorrowerSearchResults').classList.remove('show');
  resetBonusExistingFields();
  openModal('addBorrowerModal');
}

/** Undoes what selectBonusExistingBorrower() locked down, so the form goes
 *  back to normal manual entry when the category is switched away from
 *  "Bonus Loan — Add to an Existing Borrower's Account". */
function setAcctFieldsHidden(hidden){
  document.querySelectorAll('#borrowerForm .acct-field').forEach(el => { el.style.display = hidden ? 'none' : ''; });
}

function resetBonusExistingFields(){
  existingAccountId = null;
  document.getElementById('bonusBorrowerSearchWrap').style.display = 'none';
  document.getElementById('bonusBorrowerSearchInput').value = '';
  document.getElementById('bonusBorrowerSelectedInfo').textContent = '';
  document.getElementById('bonusBorrowerSearchResults').classList.remove('show');
  document.getElementById('bonusPeriodFieldWrap').style.display = 'none';
  document.getElementById('bonusPeriodSelect').disabled = true;
  setAcctFieldsHidden(false);
  const idField = document.getElementById('borrowerIdField');
  ['Last Name','First Name','Contact Number','Address'].forEach(n => {
    const f = document.querySelector('#borrowerForm input[name="'+n+'"]'); if(f) f.value = '';
  });
  idField.value = computeNextBorrowerId();
}

document.getElementById('loanCategoryUISelect').addEventListener('change', (e)=>{
  const val = e.target.value;
  const searchWrap = document.getElementById('coBorrowerSearchWrap');
  const bonusWrap = document.getElementById('bonusBorrowerSearchWrap');
  const categoryHidden = document.getElementById('loanCategoryHidden');
  const householdHidden = document.getElementById('householdIdHidden');
  if(val !== 'Existing-Account') resetBonusExistingFields();
  document.getElementById('borrowerLoanTypeSelect').innerHTML = ''; // so the right default is picked for this mode
  bonusWrap.style.display = 'none';
  if(val === 'Individual'){
    categoryHidden.value = 'Individual';
    householdHidden.value = '';
    searchWrap.style.display = 'none';
  } else if(val === 'Group-Main'){
    categoryHidden.value = 'Group';
    householdHidden.value = document.getElementById('borrowerIdField').value; // main borrower = own ID
    searchWrap.style.display = 'none';
  } else if(val === 'Group-Co'){
    categoryHidden.value = 'Group';
    householdHidden.value = ''; // set once a main borrower is picked below
    searchWrap.style.display = '';
  } else { // Existing-Account
    categoryHidden.value = 'Individual';
    householdHidden.value = '';
    searchWrap.style.display = 'none';
    bonusWrap.style.display = '';
    setAcctFieldsHidden(true); // name/contact/cutoff come from the existing account
  }
  refreshLoanTypeOptionsForGroup();
});

document.getElementById('bonusBorrowerSearchInput').addEventListener('input', (e)=>{
  const q = e.target.value.trim().toLowerCase();
  document.getElementById('borrowerIdField').value = '';
  existingAccountId = null;
  document.getElementById('bonusBorrowerSelectedInfo').textContent = '';
  const resultsEl = document.getElementById('bonusBorrowerSearchResults');
  if(!q){ resultsEl.classList.remove('show'); return; }
  // One result per account (Borrower ID), listing the loans it already has.
  // The server does the authoritative eligibility check on save.
  const byId = new Map();
  (STATE?.borrowers||[]).forEach(b => {
    const idStr = String(b['Borrower ID']||'').toLowerCase();
    const nameStr = `${b['Last Name']||''} ${b['First Name']||''}`.toLowerCase();
    if(!(idStr.includes(q) || nameStr.includes(q))) return;
    const k = String(b['Borrower ID']);
    if(!byId.has(k)) byId.set(k, []);
    byId.get(k).push(b);
  });
  const matches = [...byId.values()].slice(0, 8);
  resultsEl.innerHTML = matches.length
    ? matches.map(rows => { const b = rows[0];
        const loans = rows.filter(r => r.status !== 'Paid' && r.status !== 'Renewed').map(r => r['Loan Type']).join(', ') || 'no active loan';
        return `<div class="item" onclick="selectBonusExistingBorrower(${b['Borrower ID']})">${b['Last Name']}, ${b['First Name']} — ID ${b['Borrower ID']} (${loans})</div>`; }).join('')
    : `<div class="item" style="color:var(--muted);cursor:default;">No matching account found</div>`;
  resultsEl.classList.add('show');
});

function selectBonusExistingBorrower(borrowerId){
  const rows = (STATE?.borrowers||[]).filter(x => String(x['Borrower ID']) === String(borrowerId));
  const b = rows[0];
  if(!b) return;
  const name = `${b['Last Name']}, ${b['First Name']}`;
  const active = rows.filter(r => r.status !== 'Paid' && r.status !== 'Renewed').map(r => r['Loan Type']);
  existingAccountId = b['Borrower ID'];
  document.getElementById('borrowerIdField').value = b['Borrower ID'];
  document.getElementById('bonusBorrowerSearchInput').value = name;
  document.getElementById('bonusBorrowerSelectedInfo').textContent =
    `New loan will be added to ${name}'s account (ID ${formatBorrowerId(b)}). Current active loans: ${active.join(', ') || 'none'}.`;
  document.getElementById('bonusBorrowerSearchResults').classList.remove('show');
  document.getElementById('loanCategoryHidden').value = b['Loan Category'] || 'Individual';
  document.getElementById('householdIdHidden').value = b['Household ID'] || '';
  const set = (n, v) => { const f = document.querySelector('#borrowerForm input[name="'+n+'"]'); if(f) f.value = v ?? ''; };
  set('Last Name', b['Last Name']); set('First Name', b['First Name']);
  set('Contact Number', b['Contact Number']); set('Address', b['Address']);
  const groupSel = document.getElementById('borrowerGroupSelect');
  if(groupSel) groupSel.value = b['Group'] || 'Teachers';
  const atm = document.getElementById('borrowerAtmOptionSelect');
  if(atm) atm.value = String(b['ATMOption']).trim().toLowerCase() === 'yes' ? 'Yes' : 'No';
  refreshLoanTypeOptionsForGroup();
}

document.getElementById('coBorrowerSearchInput').addEventListener('input', (e)=>{
  const q = e.target.value.trim().toLowerCase();
  document.getElementById('householdIdHidden').value = '';
  document.getElementById('coBorrowerSelectedInfo').textContent = '';
  const resultsEl = document.getElementById('coBorrowerSearchResults');
  if(!q){ resultsEl.classList.remove('show'); return; }
  // Only existing MAIN borrowers can be picked as the household anchor —
  // i.e. their own Borrower ID already equals their own Household ID (a
  // plain Individual loan) or they're already the anchor of a Group loan.
  const matches = (STATE?.borrowers||[]).filter(b => {
    const isMain = !b['Household ID'] || String(b['Household ID']) === String(b['Borrower ID']);
    if(!isMain) return false;
    const idStr = String(b['Borrower ID']||'').toLowerCase();
    const nameStr = `${b['Last Name']||''} ${b['First Name']||''}`.toLowerCase();
    return idStr.includes(q) || nameStr.includes(q);
  }).slice(0, 8);
  resultsEl.innerHTML = matches.length
    ? matches.map(b => `<div class="item" onclick="selectCoBorrowerHousehold(${b['Borrower ID']}, '${(b['Last Name']+', '+b['First Name']).replace(/'/g,"\\'")}')">${b['Last Name']}, ${b['First Name']} — ID ${b['Borrower ID']}</div>`).join('')
    : `<div class="item" style="color:var(--muted);cursor:default;">No matching borrower found</div>`;
  resultsEl.classList.add('show');
});

function selectCoBorrowerHousehold(borrowerId, name){
  document.getElementById('householdIdHidden').value = borrowerId;
  document.getElementById('coBorrowerSearchInput').value = name;
  document.getElementById('coBorrowerSelectedInfo').textContent = `Will be added under ${name}'s household.`;
  document.getElementById('coBorrowerSearchResults').classList.remove('show');
}

async function showSOA(id, loanType, row){
  let soa, cachedAt = null;
  if(!API_URL){
    const b = SAMPLE.borrowers.find(x=>x['Borrower ID']===id) || SAMPLE.borrowers[0];
    soa = {soaNo:'SOA-DEMO', dateGenerated: new Date().toISOString().slice(0,10), borrower:b, computed:b,
           payments: SAMPLE.payments.filter(p=>p['Borrower ID']===id)};
  } else {
    const query = { action: 'getSOA', id, loanType: loanType || '', row: row || '' };
    const got = await OFFLINE.fetchSOA(query, [id, loanType || '', row || ''].join('|'));
    if(got.missing){ alert('This Statement of Account is not saved on this device yet. Open it once while online and it will be available offline.'); return; }
    soa = got.soa;
    if(soa.auth){ sessionExpired(); return; }
    if(soa.error){ alert(soa.error); return; }
    cachedAt = got.cachedAt;
  }
  document.getElementById('soaContent').innerHTML =
    (cachedAt ? `<div class="note no-print">Offline — this is the copy saved on ${new Date(cachedAt).toLocaleString()}. It may not include recent entries.</div>` : '')
    + buildSOAHTML(soa);
  openModal('soaModal');
}

document.getElementById('borrowerSearchInput')?.addEventListener('input', (e)=>{
  borrowerSearchQuery = e.target.value;
  renderBorrowersTable();
});

document.getElementById('addPrincipalBtn')?.addEventListener('click', async e => {
  const amount = Number(document.getElementById('addPrincipalAmount').value);
  const date = document.getElementById('addPrincipalDate').value;
  const b = (STATE?.borrowers||[]).find(x => x._row === editingRow);
  if(!b || !(amount > 0) || !date){ alert('Enter the amount to add and the date.'); return; }
  if(!confirm(`Add ${fmt(amount)} to the principal of ${b['Last Name']}, ${b['First Name']}?`)) return;
  e.target.disabled = true;
  const out = await postAction('addPrincipal', { borrowerId: b['Borrower ID'], row: b._row, amount, date });
  e.target.disabled = false;
  if(out){ showToast('Principal added.'); closeModal('editModal'); loadData(); }
});
