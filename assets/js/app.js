(() => {
  const sessionKey = "agdangan_municipal_id_session";
  const db = window.supabase && window.SUPABASE_CONFIG?.url?.startsWith("http")
    ? window.supabase.createClient(window.SUPABASE_CONFIG.url, window.SUPABASE_CONFIG.anonKey)
    : null;

  const roleLabels = { mayor: "Mayor's Office", mcr: "MCR", mswdo: "MSWDO", mho: "MHO", agriculture: "Agriculture", mdrrmo: "MDRRMO" };
  const roleHome = { mayor: "/mayor-dashboard", mcr: "/mcr-dashboard", mswdo: "/mswdo-dashboard", mho: "/mho-dashboard", agriculture: "/agriculture-dashboard", mdrrmo: "/mdrrmo-dashboard" };
  const page = document.body.dataset.page;
  const protectedPages = { mayor: "mayor", mcr: "mcr", mswdo: "mswdo", mho: "mho", agriculture: "agriculture", mdrrmo: "mdrrmo", settings: "mayor" };

  document.addEventListener("DOMContentLoaded", () => {
    bindBurger(); bindLogin(); bindSignOut(); guardPage(); renderPage();
  });

  function bindBurger() {
    const burger = document.querySelector("[data-burger]");
    if (!burger) return;
    burger.addEventListener("click", () => {
      burger.closest(".site-header")?.classList.toggle("is-open");
      burger.classList.toggle("is-open");
    });
  }
  function getSession() { try { return JSON.parse(localStorage.getItem(sessionKey) || "null"); } catch { return null; } }
  function saveSession(s) { localStorage.setItem(sessionKey, JSON.stringify(s)); }
  function clearSession() { localStorage.removeItem(sessionKey); }
  function escapeHtml(v) { return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function setText(id, v) { const el = document.getElementById(id); if (el) el.textContent = v; }
  function showStatus(id, msg, type = "info") {
    const el = document.getElementById(id); if (!el) return;
    el.textContent = msg; el.className = `status-banner ${type}`; el.style.display = msg ? "block" : "none";
    if (msg) { el.scrollIntoView?.({behavior:'smooth', block:'center'}); }
  }
  async function rpc(name, args) {
    if (!db) throw new Error("Supabase is not connected. Set URL and anon key in assets/js/supabase-config.js.");
    const { data, error } = await db.rpc(name, args || {});
    if (error) throw error;
    return data;
  }

  function guardPage() {
    const required = protectedPages[page];
    if (!required) return;
    const session = getSession();
    if (!session) { window.location.replace("/login"); return; }
    if (session.role !== required) { window.location.replace(roleHome[session.role] || "/login"); }
  }

  function bindSignOut() {
    const btn = document.getElementById("sign-out-button"); if (!btn) return;
    btn.addEventListener("click", async () => { try { if (db) await db.auth.signOut(); } catch {} clearSession(); window.location.href = "/login"; });
  }

  function bindLogin() {
    const form = document.getElementById("login-form"); if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true; showStatus("config-status", "Signing in...", "info");
      try {
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;
        if (!db) throw new Error("Supabase is not connected. Add your Supabase URL and anon key in assets/js/supabase-config.js, then create accounts in Supabase Auth.");
        const { error: authError } = await db.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        const profile = await rpc("get_my_profile");
        const user = Array.isArray(profile) ? profile[0] : profile;
        if (!user || !user.is_active) {
          await db.auth.signOut();
          throw new Error("No active account profile found. Ask Mayor/Admin to add this user in public.profiles (UUID must match Auth user).");
        }
        saveSession({ role: user.role, user_id: user.id, email: user.email, display_name: user.full_name || roleLabels[user.role], office: user.office });
        window.location.href = roleHome[user.role] || "/";
      } catch (err) {
        console.error("Login error:", err);
        showStatus("config-status", err.message || "Login failed.", "danger");
      } finally { submit.disabled = false; }
    });
  }

  function requireSession() { const s = getSession(); if (!s) { window.location.replace("/login"); return null; } return s; }
  function renderPage() {
    const session = getSession();
    if (session) {
      setText("welcome-name", `Welcome, ${session.display_name || roleLabels[session.role] || "User"}`);
      setText("welcome-meta", `${roleLabels[session.role] || session.role}${session.office ? " | " + session.office : ""}`);
    }
    if (page === "mayor") initMayor(session);
    if (page === "mcr") initDeptDashboard(session, "mcr");
    if (["mswdo","mho","agriculture","mdrrmo"].includes(page)) initDeptDashboard(session, page);
    if (page === "settings") initSettings(session);
  }

  function sampleResidents() {
    return [
      { id: 1, name: "Dela Cruz, Juan Santos", barangay: "Poblacion", sex: "Male", age: 68, civil_status: "Married", verification: "Verified", registration: "Approved", last_service: "AICS - Medical (2026-03-10)", eligible: "Eligible" },
      { id: 2, name: "Reyes, Maria Clara", barangay: "Binagbag", sex: "Female", age: 34, civil_status: "Single", verification: "Pending Verification", registration: "Pending Verification", last_service: "Relief Goods (2026-01-15)", eligible: "Not Yet Eligible" }
    ];
  }
  function renderResidentTable(targetId, rows, options = {}) {
    const el = document.getElementById(targetId); if (!el) return;
    const canMark = options.canMark;
    const canEdit = options.canEdit; // Mayor
    const canVerify = options.canVerify; // MCR/Mayor
    const canReg = options.canReg; // Mayor
    const canCards = options.canCards;
    if (!rows.length) { el.innerHTML = '<p class="empty-state">No resident records found.</p>'; return; }
    el.innerHTML = `<table class="data-table"><thead><tr><th>Name</th><th>Barangay</th><th>Sex / Age</th><th>Verification</th><th>Registration</th><th>Last Service Received</th><th>Eligibility</th>${canCards ? "<th>ID Card</th>" : ""}${(canMark||canEdit||canVerify||canReg) ? "<th>Action</th>" : ""}</tr></thead><tbody>${rows.map(r => `<tr>
      <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.civil_status||"")}</div></td>
      <td>${escapeHtml(r.barangay||"-")}</td><td>${escapeHtml(r.sex||"-")} / ${escapeHtml(String(r.age??"-"))}</td>
      <td><span class="badge ${r.verification === "Verified" ? "approved" : "pending"}">${escapeHtml(r.verification||"-")}</span></td>
      <td><span class="badge ${r.registration === "Released" || r.registration==="Approved" ? "approved" : "pending"}">${escapeHtml(r.registration||"-")}</span></td>
      <td>${escapeHtml(r.last_service || "-")}</td>
      <td><span class="badge ${r.eligible === "Eligible" ? "approved" : "rejected"}">${escapeHtml(r.eligible||"Check")}</span></td>
      ${canCards ? `<td style="white-space:nowrap">${r.verification === "Verified" ? `<button type="button" class="button button-muted" data-id-card="${r.id}">View ID</button>` : `<span class="badge pending">Pending</span>`}</td>` : ""}
      ${(canMark||canEdit||canVerify||canReg) ? `<td style="white-space:nowrap">
        ${canEdit ? `<button type="button" class="button button-muted" data-edit-resident="${r.id}">Edit</button>` : ""}
        ${canVerify ? `<button type="button" class="button button-muted" data-verify-resident="${r.id}">Verify</button>` : ""}
        ${canReg ? `<button type="button" class="button button-muted" data-reg-resident="${r.id}">Status</button>` : ""}
        ${canMark ? `<button type="button" class="button button-muted" data-mark-service="${r.id}">Mark Assistance</button>` : ""}
      </td>` : ""}
    </tr>`).join("")}</tbody></table>`;
  }
  function normalizeResidents(data) {
    if (!Array.isArray(data)) return [];
    return data.map(r => ({
      id: r.id,
      name: r.full_name || [r.last_name, r.first_name, r.middle_name, r.suffix].filter(Boolean).join(", ") || "-",
      barangay: r.barangay || r.current_address || "-",
      sex: r.sex || "-", age: r.age ?? "-", civil_status: r.civil_status || "-",
      verification: r.verification_status || "Pending Verification",
      registration: r.registration_status || "Pending Verification",
      last_service: r.last_service || "-", eligible: r.eligible || "Check"
    }));
  }

  async function initMayor(session) {
    const s = session || requireSession(); if (!s) return;
    bindResidentForm();
    bindMarkButtons("mayor");
    await loadMayorResidents(s);
  }
  async function loadMayorResidents(s) {
    let rows = [];
    if (db) {
      try { rows = normalizeResidents(await rpc("get_residents_overview")); }
      catch (e) { console.error(e); showStatus("mayor-status", "Could not load residents: " + (e.message || e), "danger"); rows = []; }
    } else {
      showStatus("mayor-status", "Supabase not connected. Connect database to load/save real records.", "warning");
      rows = [];
    }
    setText("stat-total-residents", String(rows.length));
    setText("stat-verified", String(rows.filter(r => r.verification === "Verified").length));
    setText("stat-pending", String(rows.filter(r => r.verification !== "Verified").length));
    setText("stat-released", String(rows.filter(r => r.registration === "Released").length));
    renderResidentTable("mayor-residents-table", rows, { canEdit: true, canReg: true, canCards: true });
  }

  function bindResidentForm() {
    const form = document.getElementById("resident-form");
    if (!form) return;
    // wizard
    let currentStep = 1;
    const totalSteps = 6;
    const stepEls = () => Array.from(form.querySelectorAll('[data-form-step]'));
    const pills = () => Array.from(document.querySelectorAll('[data-step-pill]'));
    function showStep(n) {
      currentStep = Math.max(1, Math.min(totalSteps, n));
      stepEls().forEach(el => el.classList.toggle('active', Number(el.dataset.formStep) === currentStep));
      pills().forEach(p => { const s = Number(p.dataset.stepPill); p.classList.toggle('active', s===currentStep); p.classList.toggle('done', s<currentStep); });
      const prev = document.getElementById('wizard-prev'); const next = document.getElementById('wizard-next'); const submit = document.getElementById('wizard-submit');
      if (prev) prev.style.display = currentStep === 1 ? 'none' : '';
      if (next) next.style.display = currentStep === totalSteps ? 'none' : '';
      if (submit) submit.style.display = currentStep === totalSteps ? '' : 'none';
      const modal = document.querySelector('.admin-request-modal-content');
      if (modal) modal.scrollTop = 0;
    }
    function validateStep(n) {
      const step = form.querySelector(`[data-form-step="${n}"]`);
      if (!step) return true;
      // only validate visible required fields in this step
      const required = Array.from(step.querySelectorAll('[required]')).filter(el => el.offsetParent !== null);
      for (const el of required) {
        if (!el.value) { el.focus(); el.reportValidity(); return false; }
      }
      return true;
    }
    document.getElementById('wizard-prev')?.addEventListener('click', () => showStep(currentStep - 1));
    document.getElementById('wizard-next')?.addEventListener('click', () => { if (validateStep(currentStep)) showStep(currentStep + 1); });
    document.getElementById('open-resident-form')?.addEventListener('click', () => { showStep(1); showStatus('resident-form-status','', 'info'); syncHouseholdRows(); applyRules(); });
    // expose reset for successful save
    form._resetWizard = () => showStep(1);
    showStep(1);
    const q = (name) => form.elements.namedItem(name);
    const get = (name) => { const el=q(name); return el ? (el.value || "").toString() : ""; };
    const ageFromDob = (dobStr) => {
      if (!dobStr) return "";
      const dob = new Date(dobStr + "T00:00:00"); if (isNaN(dob)) return "";
      const t = new Date(); let age = t.getFullYear()-dob.getFullYear();
      const m=t.getMonth()-dob.getMonth(); if (m<0 || (m===0 && t.getDate()<dob.getDate())) age--; return age>=0?age:"";
    };
    const monthsBetween = (fromStr) => {
      if (!fromStr) return null; const from=new Date(fromStr+"T00:00:00"); if(isNaN(from)) return null;
      const now=new Date(); let months=(now.getFullYear()-from.getFullYear())*12+(now.getMonth()-from.getMonth());
      if (now.getDate()<from.getDate()) months--; return months>=0?months:0;
    };
    const setVal = (name,v) => { const el=q(name); if (el && String(el.value)!==String(v)) el.value = v; };
    const clearNames = (names) => names.forEach(n => form.querySelectorAll(`[name="${n}"]`).forEach(el => { if(el.type==="checkbox"||el.type==="radio") el.checked=false; else el.value=""; }));
    const show = (id, on) => { const el=document.getElementById(id); if(el) el.style.display = on?"":"none"; };
    const photoInput = document.getElementById("resident_photo_file");
    photoInput?.addEventListener("change", () => {
      const img=document.getElementById("photo-preview"); if(!img) return;
      const file=photoInput.files?.[0];
      if(!file){ img.style.display="none"; img.src=""; return; }
      const reader=new FileReader(); reader.onload=()=>{ img.src=reader.result; img.style.display="block"; }; reader.readAsDataURL(file);
    });
    document.getElementById('household-mode')?.addEventListener('change', (e)=>{
      const existing = e.target.value === 'existing';
      show('household-existing-wrap', existing);
      show('household-quick-add', existing && !!get('household_id'));
      if (!existing) { setVal('household_id',''); setVal('household_code',''); }
    });
    document.getElementById('is-household-head')?.addEventListener('change', (e)=>{
      if (e.target.checked) setVal('relationship_to_head','Head');
    });
    document.getElementById('household-search-button')?.addEventListener('click', async ()=>{
      const box=document.getElementById('household-search-results'); if(!box) return;
      const query=document.getElementById('household-search')?.value || '';
      box.textContent='Searching...';
      try {
        const rows = await rpc('search_households', { p_query: query });
        if (!rows.length) { box.textContent='No households found. Try a different search.'; return; }
        box.innerHTML = rows.map(h=>`<div style="padding:6px 0;border-bottom:1px solid #eef2eb"><button type="button" class="button button-muted" data-household-select="${h.id}" data-household-code="${escapeHtml(h.household_code)}" data-household-count="${Number(h.member_count||0)}">Use ${escapeHtml(h.household_code)}</button> <span>${escapeHtml(h.head_name)} · ${escapeHtml(h.address||'No address')} · ${Number(h.member_count||0)} members</span></div>`).join('');
      } catch(err) { console.error(err); box.textContent='Household search failed: ' + (err.message||err); }
    });
    document.getElementById('household-search-results')?.addEventListener('click', (e)=>{
      const btn=e.target.closest('[data-household-select]'); if(!btn) return;
      setVal('household_id', btn.getAttribute('data-household-select'));
      setVal('household_code', btn.getAttribute('data-household-code'));
      show('household-quick-add', true);
      const note=document.getElementById('household-count-note');
      if(note) note.textContent=`Linked household ${btn.getAttribute('data-household-code')}: ${btn.getAttribute('data-household-count')} encoded member(s). Add rows below only for unencoded members.`;
      showStatus('resident-form-status', `Household ${btn.getAttribute('data-household-code')} selected.`, 'info');
    });
    document.getElementById('add-quick-member')?.addEventListener('click', async ()=>{
      const st=document.getElementById('quick-member-status'); if(!st) return;
      const householdId=get('household_id'); if(!householdId){ st.textContent='Select a household first.'; return; }
      const fullName=document.getElementById('quick-member-name')?.value || '';
      if(!fullName.trim()){ st.textContent='Full name is required.'; return; }
      st.textContent='Adding member...';
      try {
        const dob=document.getElementById('quick-member-dob')?.value || null;
        const age=dob ? ageFromDob(dob) : null;
        await rpc('add_household_member', {
          p_household_id: Number(householdId), p_full_name: fullName.trim(),
          p_relation: document.getElementById('quick-member-relation')?.value || null,
          p_date_of_birth: dob, p_age: age ? Number(age) : null,
          p_sex: document.getElementById('quick-member-sex')?.value || null
        });
        st.textContent=`${fullName.trim()} added to household ${get('household_code')}.`;
        document.getElementById('quick-member-name').value='';
        document.getElementById('quick-member-relation').value='';
        document.getElementById('quick-member-dob').value='';
        document.getElementById('quick-member-sex').value='';
      } catch(err){ console.error(err); st.textContent='Add failed: ' + (err.message||err); }
    });

    function syncHouseholdRows() {
      const n = parseInt(get('household_no') || '1', 10);
      const needed = Math.max(0, (isNaN(n)?1:n) - 1); // excluding applicant
      const wrap = document.getElementById('household-members'); if(!wrap) return;
      let rows = Array.from(wrap.querySelectorAll('[data-household-row]'));
      while (rows.length < needed) { window.addHouseholdRow(); rows = Array.from(wrap.querySelectorAll('[data-household-row]')); }
      while (rows.length > needed && rows.length > 1) { rows.pop().remove(); rows = Array.from(wrap.querySelectorAll('[data-household-row]')); }
      const note = document.getElementById('household-count-note'); if (note) note.textContent = `Household member rows below: ${rows.length} (total household count including applicant = ${rows.length + 1}).`;
      const noEl = q('household_no'); if (noEl) noEl.value = String(rows.length + 1);
    }
    function addPwdRow() {
      const wrap = document.getElementById('pwd-members-list'); if(!wrap) return;
      const div=document.createElement('div'); div.className='field-grid'; div.setAttribute('data-pwd-row',''); div.style.marginTop='8px';
      div.innerHTML = `<div class="field"><label>Name of PWD Household Member</label><input name="pwd_member_name_entry" type="text"></div>
        <div class="field"><label>PWD ID Number (if registered)</label><input name="pwd_id_no_entry" type="text"></div>
        <div class="field"><label>PWD Registration Status</label><select name="pwd_registration_entry"><option value="">Select</option><option>Registered PWD</option><option>Not Yet Registered</option></select></div>`;
      wrap.appendChild(div);
    }
    document.getElementById('add-pwd-row')?.addEventListener('click', addPwdRow);

    function applyRules() {
      const sex=get("sex"), dob=get("date_of_birth"), age=ageFromDob(dob);
      if (dob) setVal("age", age);
      const ageNum = age===""?null:Number(age);
      const isMale=sex==="Male", isFemale=sex==="Female", isLgbt=sex==="LGBTQIA+";
      const showPreg = (isFemale && ageNum!==null && ageNum>=10 && ageNum<=49) || (isLgbt && (ageNum===null || (ageNum>=10 && ageNum<=60)));
      show("pregnancy-wrap", showPreg);
      if (!showPreg) clearNames(["pregnancy_status","pregnancy_age","pregnancy_category","lactating_status","lmp","edc","prenatal_checkups"]);
      form.querySelectorAll("[data-female-only]").forEach(el=>{ el.style.display=isMale?"none":""; const i=el.querySelector("input"); if(isMale && i) i.checked=false; });
      const womenOpt = form.querySelector('select[name="sector_membership"] option[value="Women\'s Sector"]');
      if (womenOpt){ womenOpt.hidden = !!isMale; if(isMale && get("sector_membership")==="Women's Sector") setVal("sector_membership",""); }
      const pregOpt = form.querySelector('input[name="special_evacuation"][value="Pregnant Woman"]');
      if (pregOpt){ pregOpt.closest("label").style.display = isMale?"none":""; if(isMale) pregOpt.checked=false; }
      const womenEvac = form.querySelector('input[name="special_evacuation"][value="Women"]');
      if (womenEvac){ womenEvac.closest("label").style.display = isMale?"none":""; if(isMale) womenEvac.checked=false; }

      show("senior-wrap", ageNum!==null && ageNum>=60);
      if (!(ageNum!==null && ageNum>=60)) clearNames(["senior_citizen","senior_id_no","senior_pension_source"]);
      show("employment-wrap", ageNum===null || ageNum>=15);
      if (ageNum!==null && ageNum<15) clearNames(["employment_status","occupation","workplace","monthly_income","financial_support_source","retired_from"]);

      show("enrollment-details", get("enrolled")==="Enrolled");
      if (get("enrolled")!=="Enrolled") clearNames(["grade_year_level","school_name","school_location","school_type"]);
      show("pwd-details", get("pwd")==="Yes");
      if (get("pwd")!=="Yes") clearNames(["pwd_id_no","pwd_member_name","pwd_registration","disability_types"]);
      show("solo-parent-details", get("solo_parent")==="Yes");
      if (get("solo_parent")!=="Yes") clearNames(["solo_parent_registered","solo_parent_id_no"]);
      show("financial-support-wrap", get("monthly_income")==="No Income");
      if (get("monthly_income")!=="No Income") clearNames(["financial_support_source"]);
      show("functional-difficulty-details", get("functional_difficulty_has")==="Yes");
      if (get("functional_difficulty_has")!=="Yes") clearNames(["functional_difficulty"]);
      show("disaster-assistance-details", get("disaster_assistance_needed")==="Yes");
      if (get("disaster_assistance_needed")!=="Yes") clearNames(["disaster_assistance"]);

      if (showPreg && ageNum!==null) setVal("pregnancy_age", ageNum);
      const pregStatus=get("pregnancy_status");
      show("pregnancy-category-wrap", pregStatus==="Pregnant");
      if (pregStatus==="Pregnant" && ageNum!==null) {
        if (ageNum<=19) setVal("pregnancy_category","Teenage Pregnancy");
        else if (!get("pregnancy_category") || get("pregnancy_category")==="Teenage Pregnancy") setVal("pregnancy_category","Normal / Low-Risk Pregnancy");
      } else { clearNames(["pregnancy_category"]); }
      if (pregStatus!=="Pregnant") { clearNames(["pregnancy_age","lactating_status","lmp","edc","prenatal_checkups"]); }

      const emp=get("employment_status"); const showWork=["Employed","Self-employed","Retired"].includes(emp);
      show("occupation-wrap", showWork); show("workplace-wrap", showWork);
      const wl=document.getElementById("workplace-label"); if(wl) wl.textContent = emp==="Self-employed" ? "28. Place of Work / Business" : "28. Place of Work / Business / Employer";
      if(!showWork) clearNames(["occupation","workplace","retired_from"]);
      show("retired-from-wrap", emp==="Retired"); if(emp!=="Retired") clearNames(["retired_from"]);

      const started=get("date_started_residing"); const m=monthsBetween(started);
      if(m!==null){ setVal("years_residing", Math.floor(m/12)); setVal("months_residing", m%12);
        setVal("residency_classification", m>=6 ? "Resident (Living in the barangay for 6 months or more)" : (m>=1 ? "Migrant / Temporary Resident (Living in the barangay for 1 month up to 6 months)" : "Transient (Staying in the barangay for less than 1 month)"));
      }
      show("gov-id-number-wrap", !!get("gov_id_type") && get("gov_id_type")!=="None");
      if(!get("gov_id_type") || get("gov_id_type")==="None") clearNames(["gov_id_number"]);

      // religion other
      const rel=get('religion'); const relOther=document.getElementById('religion-other');
      if(relOther){ relOther.style.display = rel==='Other' ? '' : 'none'; if(rel!=='Other') relOther.value=''; }
      // proof other
      const por=get('proof_of_residency'); const porOther=document.getElementById('proof-of-residency-other');
      if(porOther){ porOther.style.display = por==='Other' ? '' : 'none'; if(por!=='Other') porOther.value=''; }
      // occupation other
      const occ=get('occupation'); const occOther=document.getElementById('occupation-other');
      if(occOther){ occOther.style.display = occ==='Other' ? '' : 'none'; if(occ!=='Other') occOther.value=''; }
      // philhealth
      const hasPhil=get('has_philhealth');
      show('philhealth-no-wrap', hasPhil==='Yes'); show('philhealth-category-wrap', hasPhil==='Yes');
      if(hasPhil!=='Yes') clearNames(['philhealth_no','philhealth_category']);
      // BMI auto
      const h=parseFloat(get('height_cm')); const w=parseFloat(get('weight_kg'));
      if(h>0 && w>0){ const bmi = w / Math.pow(h/100,2); setVal('bmi', bmi.toFixed(2)); }

      // auto-check sector hints
      const sector=q("sector_membership");
      // (no forced override; just leave as user choice)
    }

    function composeAddress(){
      const parts = [get('street'), get('barangay'), get('municipality')||'Agdangan', get('province')||'Quezon'].map(v=> (v||'').trim()).filter(Boolean);
      if(parts.length) setVal('current_address', parts.join(', '));
    }
    form.addEventListener("input", (e)=>{ if(["date_of_birth","date_started_residing","pregnancy_age","height_cm","weight_kg"].includes(e.target.name)||e.target.classList.contains("hh-dob")) applyRules(); if(["street","barangay","municipality","province"].includes(e.target.name)) composeAddress(); if(e.target.name==='household_no') syncHouseholdRows(); });
    form.addEventListener("change", (e)=>{ applyRules(); if(["street","barangay","municipality","province"].includes(e.target.name)) composeAddress(); });
    // household DOB -> age
    form.addEventListener("change", (e)=>{
      if(e.target.classList.contains("hh-dob")){
        const row=e.target.closest("[data-household-row]"); const ageEl=row?.querySelector(".hh-age");
        if(ageEl) ageEl.value = ageFromDob(e.target.value);
      }
    });
    applyRules();

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      showStatus("resident-form-status", "Saving resident record...", "info");
      try {
        const payload = collectResidentForm(form);
        if (!payload.first_name || !payload.last_name) throw new Error("First name and last name are required.");
        if (!payload.sex) throw new Error("Sex is required.");
        if (!payload.date_of_birth) throw new Error("Date of Birth is required.");
        // auto IDs
        const yr = new Date().getFullYear();
        const rand = Math.random().toString(36).slice(2,8).toUpperCase();
        const seq = Date.now().toString().slice(-6);
        if (!payload.municipal_id_no) payload.municipal_id_no = `AGD-${yr}-${seq}`;
        if (!payload.registration_reference_no) payload.registration_reference_no = `MUNREG-${yr}-${rand}${seq.slice(-2)}`;
        if (!payload.registration_date) payload.registration_date = new Date().toISOString().slice(0,10);
        // 21-A validation: if marked Yes, date required
        const svcPairs = [["svc_aics_medical","AICS - Medical"],["svc_aics_burial","AICS - Burial"],["svc_aics_transport","AICS - Transportation"],["svc_aics_food","AICS - Food"],["svc_aics_educ","AICS - Educational"],["svc_medicine","Libreng Gamot (Lingap sa Masa)"],["svc_lgu_burial","LGU Burial Assistance"],["svc_antirabies","Turok sa Alaga"],["svc_seeds","Seeds/Fertilizer"],["svc_relief","Relief Goods"]];
        for (const [prefix,label] of svcPairs) {
          const rec = (new FormData(form).get(prefix+"_received")||"").toString();
          const dt = (new FormData(form).get(prefix+"_date")||"").toString();
          if (rec === "Yes" && !dt) throw new Error(`Date Last Received is required for ${label} (marked Yes).`);
        }
        if (!db) throw new Error("Supabase is not connected. Set Supabase URL/anon key in assets/js/supabase-config.js.");
        const residentId = await rpc("upsert_resident_record", { p_payload: payload });
        const idField = form.querySelector('#resident_id'); if (idField) idField.value = residentId;
        let warn = "";
        const householdMode = get('household_mode') || 'new';
        let householdId = get('household_id') ? Number(get('household_id')) : null;
        if (householdMode === 'existing' && !householdId) throw new Error("Select an existing household before saving.");
        if (householdMode === 'new' && !householdId) {
          const household = await rpc('create_or_get_household', {
            p_household_code: null,
            p_head_resident_id: (document.getElementById('is-household-head')?.checked ? residentId : null),
            p_address: payload.current_address || null,
            p_barangay: document.querySelector('[name="barangay"]')?.value || null
          });
          const hh = Array.isArray(household) ? household[0] : household;
          householdId = hh?.id || null;
          setVal('household_id', householdId || '');
          setVal('household_code', hh?.household_code || '');
        }
        if (householdId) {
          await rpc('link_resident_to_household', {
            p_resident_id: Number(residentId), p_household_id: Number(householdId),
            p_relationship_to_head: get('relationship_to_head') || null,
            p_is_household_head: !!document.getElementById('is-household-head')?.checked
          });
        }
        try { await saveServiceDeclarations(residentId, form); } catch (de) { console.error("Declaration save error:", de); warn += " 21-A declarations not fully saved: " + (de.message||de); }
        try { warn += await uploadResidentDocuments(residentId, form); } catch (ue) { console.error("Upload error:", ue); warn += " File upload skipped: " + (ue.message||ue); }
        const idMsg = ` Municipal ID: ${payload.municipal_id_no} | Ref: ${payload.registration_reference_no}${get('household_code') ? ` | Household: ${get('household_code')}` : ''}.`;
        showStatus("resident-form-status", "Resident record saved successfully." + idMsg + warn, warn ? "warning" : "success");
        const keepHouseholdId = householdId, keepHouseholdCode = get('household_code');
        form.reset();
        const photoPreview=document.getElementById('photo-preview'); if(photoPreview){ photoPreview.style.display='none'; photoPreview.src=''; }
        setVal('household_mode', keepHouseholdId ? 'existing' : 'new'); show('household-existing-wrap', !!keepHouseholdId); show('household-quick-add', !!keepHouseholdId); setVal('household_id', keepHouseholdId || ''); setVal('household_code', keepHouseholdCode || '');
        // reset household rows
        const wrap=document.getElementById("household-members");
        if(wrap){ const rows=wrap.querySelectorAll("[data-household-row]"); rows.forEach((r,i)=>{ if(i>0) r.remove(); else r.querySelectorAll("input,select").forEach(i=>i.value=""); }); }
        applyRules();
        if (typeof form._resetWizard === 'function') form._resetWizard();
        document.getElementById('resident-modal')?.classList.add('hidden');
        document.body.classList.remove('modal-open');
        await loadMayorResidents(getSession());
      } catch (err) {
        console.error("Save resident error:", err);
        const msg = (err && (err.message || err.error_description || err.details)) ? (err.message || err.error_description || err.details) : "Save failed.";
      const hint = (err && err.hint) ? ` (${err.hint})` : "";
      const code = (err && err.code) ? ` [${err.code}]` : "";
      showStatus("resident-form-status", `Save failed${code}: ${msg}${hint}. Check Supabase URL/key, SQL 001-007 setup, and that this account has a Mayor profile row.`, "danger");
      } finally { if (btn) btn.disabled = false; }
    });
  }

  async function uploadResidentDocuments(residentId, form) {
    if (!db) return "";
    const bucket = "resident-documents";
    const fd = new FormData(form);
    const files = [
      ["resident_photo_file", "resident-photo", "p_photo_path"],
      ["proof_of_residency_file", "proof-of-residency", "p_proof_path"],
      ["government_id_file", "government-id", "p_government_id_path"]
    ];
    let warn = "";
    const paths = {};
    for (const [field, label, key] of files) {
      const file = fd.get(field);
      if (!(file instanceof File) || !file.name || file.size === 0) continue;
      const ext = (file.name.split('.').pop() || 'bin').toLowerCase();
      const path = `${residentId}/${label}-${Date.now()}.${ext}`;
      const { error } = await db.storage.from(bucket).upload(path, file, { upsert: true });
      if (error) warn += ` ${label} upload failed: ${error.message}.`;
      else paths[key] = path;
    }
    if (Object.keys(paths).length) {
      try { await rpc("save_resident_document_paths", { p_resident_id: Number(residentId), ...paths }); }
      catch (e) { warn += ` Uploaded files saved to storage but path save failed: ${e.message || e}.`; }
    }
    return warn;
  }

  async function saveServiceDeclarations(residentId, form) {
    if (!db || !residentId) return;
    const fd = new FormData(form);
    const items = [
      ["svc_aics_medical","aics_medical"],["svc_aics_burial","aics_burial"],["svc_aics_transport","aics_transportation"],
      ["svc_aics_food","aics_food"],["svc_aics_educ","aics_educational"],["svc_medicine","lingap_masa_medicine"],
      ["svc_lgu_burial","lgu_burial"],["svc_antirabies","turok_alaga"],["svc_seeds","seeds_fertilizer"],["svc_relief","relief_goods"]
    ];
    await db.from("service_declarations").delete().eq("resident_id", residentId);
    const rows = [];
    for (const [prefix, code] of items) {
      const received = (fd.get(prefix + "_received") || "").toString() === "Yes";
      const date = (fd.get(prefix + "_date") || "").toString() || null;
      const source = (fd.get(prefix + "_source") || "").toString().trim() || "";
      const detail = (fd.get(prefix + "_source_detail") || "").toString().trim() || "";
      const officeSource = [source, detail].filter(Boolean).join(" - ") || null;
      if (received || date || officeSource) rows.push({ resident_id: residentId, service_code: code, received: received || !!date, date_last_received: date, office_source: officeSource, details: null });
    }
    if (rows.length) {
      const { error } = await db.from("service_declarations").insert(rows);
      if (error) throw error;
    }
  }

  function collectResidentForm(form) {
    const fd = new FormData(form);
    const get = (k) => (fd.get(k) || "").toString().trim();
    const getAll = (k) => fd.getAll(k).map(v => v.toString().trim()).filter(Boolean);
    const clean = (arr) => arr.filter(v => v.toLowerCase() !== "none");
    const age = get("age");
    const religion = get("religion") === "Other" ? (get("religion_other") || "Other") : get("religion");
    const proof = get("proof_of_residency") === "Other" ? (get("proof_of_residency_other") || "Other") : get("proof_of_residency");
    const occupation = get("occupation") === "Other" ? (get("occupation_other") || "Other") : get("occupation");
    const pwdNames = getAll("pwd_member_name_entry");
    const pwdIds = getAll("pwd_id_no_entry");
    const pwdRegs = getAll("pwd_registration_entry");
    const pwdMembers = pwdNames.map((n,i)=>({name:n,id:(pwdIds[i]||""),registration:(pwdRegs[i]||"")})).filter(x=>x.name||x.id);
    return {
      id: get("resident_id") ? Number(get("resident_id")) : null,
      last_name:get("last_name"), first_name:get("first_name"), middle_name:get("middle_name"), suffix:get("suffix")==="None"?"":get("suffix"),
      sex:get("sex"), date_of_birth:get("date_of_birth")||null, age: age?Number(age):null,
      place_of_birth:get("place_of_birth"), citizenship:get("citizenship")||"Filipino", religion,
      civil_status:get("civil_status"), household_no:get("household_no")?Number(get("household_no")):null,
      household_members: collectHouseholdMembers(),
      sector_membership:get("sector_membership"), organization_name:get("organization_name"), organization_type:get("organization_type"),
      current_address:get("current_address"), permanent_address:get("permanent_address")||get("current_address"),
      years_residing:get("years_residing")?Number(get("years_residing")):null, months_residing:get("months_residing")?Number(get("months_residing")):null,
      date_started_residing:get("date_started_residing")||null, previous_address:get("previous_address"),
      residency_status:get("residency_status"), housing_ownership:get("housing_ownership"), residency_classification:get("residency_classification"),
      proof_of_residency: proof, registered_voter:get("registered_voter"),
      contact_no:get("contact_no"), email:get("resident_email"),
      philhealth_no:get("has_philhealth")==="Yes" ? get("philhealth_no") : "", philhealth_category:get("has_philhealth")==="Yes" ? get("philhealth_category") : "",
      pwd:get("pwd"), pwd_id_no: pwdMembers.map(x=>x.id).filter(Boolean).join("; "), pwd_member_name: pwdMembers.map(x=>x.name).filter(Boolean).join("; "),
      pwd_registration: pwdMembers.map(x=>x.registration).filter(Boolean).join("; "), disability_types: clean(getAll("disability_types")),
      senior_citizen:get("senior_citizen"), senior_id_no:get("senior_id_no"), senior_pension_source: clean(getAll("senior_pension_source")),
      solo_parent:get("solo_parent"), solo_parent_registered:get("solo_parent_registered"), solo_parent_id_no:get("solo_parent_id_no"),
      assistance_programs: clean(getAll("assistance_programs")),
      educational_attainment:get("educational_attainment"), enrolled:get("enrolled"), grade_year_level:get("grade_year_level"),
      school_name:get("school_name"), school_location:get("school_location"), school_type:get("school_type"),
      employment_status: get("employment_status")==="Retired" ? ("Retired - " + (get("retired_from")||"Unspecified")) : get("employment_status"),
      occupation, workplace:get("workplace"), monthly_income:get("monthly_income"), financial_support_source: clean(getAll("financial_support_source")),
      blood_type:get("blood_type"), functional_difficulty: get("functional_difficulty_has")==="Yes" ? clean(getAll("functional_difficulty")).join("; ") : (get("functional_difficulty_has")||""),
      pregnancy_status:get("pregnancy_status"), pregnancy_age:get("pregnancy_age")?Number(get("pregnancy_age")):null, pregnancy_category:get("pregnancy_category"),
      lactating_status:get("lactating_status"), lmp:get("lmp")||null, edc:get("edc")||null, prenatal_checkups:get("prenatal_checkups"),
      nutrition_status:get("nutrition_status"), height_cm:get("height_cm")||null, weight_kg:get("weight_kg")||null, bmi:get("bmi")||null,
      disaster_assistance_needed:get("disaster_assistance_needed"), evacuation_accessible:get("evacuation_accessible"),
      disaster_assistance: clean(getAll("disaster_assistance")), special_evacuation: clean(getAll("special_evacuation")),
      emergency_contact_name:get("emergency_contact_name"), emergency_contact_relation:get("emergency_contact_relation"), emergency_contact_no:get("emergency_contact_no"),
      wall_material:get("wall_material"), roof_material:get("roof_material"), floor_material:get("floor_material"),
      cooking_fuel:get("cooking_fuel"), water_source:get("water_source"),
      gov_id_type:get("gov_id_type"), gov_id_number:get("gov_id_number"),
      registration_status:get("registration_status")||"Pending Verification",
      registration_date:get("registration_date")||null, remarks:get("remarks")
    };
  }

  function collectHouseholdMembers() {
    return Array.from(document.querySelectorAll("[data-household-row]")).map(row => ({
      full_name: row.querySelector('[name="hh_name"]')?.value.trim() || "",
      relation: row.querySelector('[name="hh_relation"]')?.value.trim() || "",
      date_of_birth: row.querySelector('[name="hh_dob"]')?.value || null,
      age: row.querySelector('[name="hh_age"]')?.value ? Number(row.querySelector('[name="hh_age"]').value) : null,
      sex: row.querySelector('[name="hh_sex"]')?.value || ""
    })).filter(m => m.full_name);
  }
  window.addHouseholdRow = function () {
    const wrap = document.getElementById("household-members"); if (!wrap) return;
    const div = document.createElement("div"); div.className = "field-grid"; div.setAttribute("data-household-row",""); div.style.marginTop="8px";
    div.innerHTML = `
      <div class="field"><label>Full Name</label><input name="hh_name" type="text"></div>
      <div class="field"><label>Relationship to Applicant</label>
        <select name="hh_relation">
          <option value="">Select</option><option>Spouse</option><option>Son</option><option>Daughter</option><option>Father</option><option>Mother</option><option>Brother</option><option>Sister</option><option>Grandfather</option><option>Grandmother</option><option>Grandson</option><option>Granddaughter</option><option>Uncle</option><option>Aunt</option><option>Nephew</option><option>Niece</option><option>Cousin</option><option>Guardian</option><option>Other Relative</option><option>Non-Relative</option>
        </select>
      </div>
      <div class="field"><label>Date of Birth</label><input name="hh_dob" type="date" class="hh-dob"></div>
      <div class="field"><label>Age</label><input name="hh_age" type="number" min="0" class="hh-age" readonly></div>
      <div class="field"><label>Sex</label><select name="hh_sex"><option value="">Select</option><option>Male</option><option>Female</option></select></div>`;
    wrap.appendChild(div);
  };

  async function initDeptDashboard(session, role) {
    const s = session || requireSession(); if (!s) return;
    let rows = [];
    if (db) {
      try { rows = normalizeResidents(await rpc("get_residents_overview")); }
      catch (e) { console.error(e); showStatus("dept-status", "Could not load residents: " + (e.message || e), "danger"); showStatus("mayor-status", "Could not load residents: " + (e.message || e), "danger"); }
    } else { rows = []; showStatus("dept-status","Supabase not connected.","warning"); showStatus("mayor-status","Supabase not connected.","warning"); }
    setText("stat-total-residents", String(rows.length));
    setText("stat-eligible", String(rows.filter(r => r.eligible === "Eligible").length));
    setText("stat-not-eligible", String(rows.filter(r => r.eligible !== "Eligible").length));
    renderResidentTable("dept-residents-table", rows, { canMark: role !== "mcr", canVerify: role === "mcr" });
    bindMarkButtons(role); bindReportFilters(rows, role);
  }
  function bindMarkButtons(role) {
    document.addEventListener("click", async (e) => {
      const markBtn = e.target.closest("[data-mark-service]");
      if (markBtn) { openMarkModal(markBtn.getAttribute("data-mark-service"), role); return; }
      const editBtn = e.target.closest("[data-edit-resident]");
      if (editBtn) { await openResidentEditor(editBtn.getAttribute("data-edit-resident")); return; }
      const verifyBtn = e.target.closest("[data-verify-resident]");
      if (verifyBtn) { await promptVerifyResident(verifyBtn.getAttribute("data-verify-resident")); return; }
      const regBtn = e.target.closest("[data-reg-resident]");
      if (regBtn) { await promptRegistrationStatus(regBtn.getAttribute("data-reg-resident")); return; }
      const idCardBtn = e.target.closest("[data-id-card]");
      if (idCardBtn) { await openIdCards(idCardBtn.getAttribute("data-id-card")); return; }
    });
  }

  async function openResidentEditor(id) {
    try {
      if (!db) throw new Error("Supabase not connected.");
      showStatus("mayor-status", "Loading resident record...", "info");
      const rec = await rpc("get_resident_by_id", { p_id: Number(id) });
      const form = document.getElementById("resident-form");
      if (!form || !rec) throw new Error("Record not found.");
      form.reset();
      form.querySelector("#resident_id").value = rec.id || "";
      const set = (name, val) => { const el=form.elements.namedItem(name); if(!el) return; if(el.type==="checkbox"||el.type==="radio") return; el.value = val ?? ""; };
      ["first_name","middle_name","last_name","suffix","sex","date_of_birth","age","place_of_birth","citizenship","religion","civil_status","household_no","relationship_to_head","sector_membership","organization_name","organization_type","current_address","permanent_address","years_residing","months_residing","date_started_residing","previous_address","residency_status","housing_ownership","residency_classification","proof_of_residency","registered_voter","contact_no","email","philhealth_no","philhealth_category","pwd","pwd_id_no","pwd_member_name","pwd_registration","senior_citizen","senior_id_no","solo_parent","solo_parent_registered","solo_parent_id_no","educational_attainment","enrolled","grade_year_level","school_name","school_location","school_type","employment_status","occupation","workplace","monthly_income","blood_type","pregnancy_status","pregnancy_age","pregnancy_category","lactating_status","lmp","edc","prenatal_checkups","nutrition_status","height_cm","weight_kg","bmi","disaster_assistance_needed","evacuation_accessible","emergency_contact_name","emergency_contact_relation","emergency_contact_no","wall_material","roof_material","floor_material","cooking_fuel","water_source","gov_id_type","gov_id_number","municipal_id_no","registration_reference_no","registration_date","registration_status","remarks"].forEach(k=>set(k, rec[k]));
      set("resident_email", rec.email);
      const headCheck = document.getElementById("is-household-head"); if (headCheck) headCheck.checked = !!rec.is_household_head;
      set("household_id", rec.household_id || "");
      if (rec.household_id) {
        try {
          const hh = await rpc("get_household_by_id", { p_household_id: Number(rec.household_id) });
          const household = Array.isArray(hh) ? hh[0] : hh;
          set("household_code", household?.household_code || "");
          set("household_mode", "existing");
          show("household-existing-wrap", true); show("household-quick-add", true);
          set("household-search", `${household?.household_code || ""} ${household?.head_name || ""}`.trim());
        } catch (e) { console.warn("Could not load household", e); }
      } else {
        set("household_mode", "new"); show("household-existing-wrap", false); show("household-quick-add", false);
      }
      if (rec.photo_path && db) {
        try {
          const { data: signed, error: signedError } = await db.storage.from("resident-documents").createSignedUrl(rec.photo_path, 3600);
          const img = document.getElementById("photo-preview");
          if (!signedError && signed?.signedUrl && img) { img.src = signed.signedUrl; img.style.display = "block"; }
        } catch (e) { console.warn("Could not preview photo", e); }
      }
      // checkboxes
      const setChecks = (name, arr) => { const vals = Array.isArray(arr)?arr:[]; form.querySelectorAll(`[name="${name}"]`).forEach(el=>{ el.checked = vals.includes(el.value); }); };
      setChecks("disability_types", rec.disability_types); setChecks("senior_pension_source", rec.senior_pension_source); setChecks("assistance_programs", rec.assistance_programs);
      setChecks("financial_support_source", rec.financial_support_source); setChecks("disaster_assistance", rec.disaster_assistance); setChecks("special_evacuation", rec.special_evacuation);
      // household members
      const wrap=document.getElementById("household-members");
      if(wrap){ wrap.innerHTML=""; const members=Array.isArray(rec.household_members)?rec.household_members:[]; (members.length?members:[{}]).forEach(m=>{ window.addHouseholdRow(); const row=wrap.querySelectorAll("[data-household-row]"); const r=row[row.length-1]; r.querySelector('[name="hh_name"]').value=m.full_name||""; r.querySelector('[name="hh_relation"]').value=m.relation||""; r.querySelector('[name="hh_dob"]').value=m.date_of_birth||""; r.querySelector('[name="hh_age"]').value=m.age??""; r.querySelector('[name="hh_sex"]').value=m.sex||""; }); }
      // 21-A declarations
      try {
        const { data: decls } = await db.from("service_declarations").select("*").eq("resident_id", rec.id);
        const map = {aics_medical:"svc_aics_medical",aics_burial:"svc_aics_burial",aics_transportation:"svc_aics_transport",aics_food:"svc_aics_food",aics_educational:"svc_aics_educ",lingap_masa_medicine:"svc_medicine",lgu_burial:"svc_lgu_burial",turok_alaga:"svc_antirabies",seeds_fertilizer:"svc_seeds",relief_goods:"svc_relief"};
        (decls||[]).forEach(d=>{ const p=map[d.service_code]; if(!p) return; set(p+"_received", d.received?"Yes":"No"); set(p+"_date", d.date_last_received||""); const src=(d.office_source||""); const sel=form.elements.namedItem(p+"_source"); if(sel){ const opts=Array.from(sel.options||[]).map(o=>o.value); if(opts.includes(src)) sel.value=src; else { sel.value = src?"Other":""; const det=form.elements.namedItem(p+"_source_detail"); if(det) det.value=src; } } });
      } catch(e) { console.warn("Could not load 21-A declarations", e); }
      document.getElementById("resident-modal")?.classList.remove("hidden"); document.body.classList.add("modal-open");
      if (typeof form._resetWizard === "function") form._resetWizard();
      showStatus("resident-form-status", `Editing resident record #${rec.id}. Make changes then save.`, "info");
      showStatus("mayor-status", "", "info");
      form.dispatchEvent(new Event("change"));
    } catch (err) {
      console.error(err);
      showStatus("mayor-status", "Could not load record: " + (err.message || err), "danger");
    }
  }

  async function promptVerifyResident(id) {
    try {
      if (!db) throw new Error("Supabase not connected.");
      const status = prompt("Verification status (Verified / Pending Verification / For Correction / For Further Validation / Rejected):", "Verified");
      if (!status) return;
      const remarks = prompt("Remarks (optional):", "") || "";
      await rpc("verify_resident_record", { p_resident_id: Number(id), p_verification_status: status, p_remarks: remarks });
      showStatus("mayor-status", "Verification updated.", "success");
      showStatus("dept-status", "Verification updated.", "success");
      if (page === "mayor") await loadMayorResidents(getSession());
      else location.reload();
    } catch (err) {
      console.error(err);
      alert("Verification failed: " + (err.message || err));
    }
  }

  async function promptRegistrationStatus(id) {
    try {
      if (!db) throw new Error("Supabase not connected.");
      const status = prompt("Registration status (Pending Verification / Verified / Approved / Released):", "Approved");
      if (!status) return;
      const remarks = prompt("Remarks (optional):", "") || "";
      await rpc("update_resident_registration_status", { p_resident_id: Number(id), p_registration_status: status, p_remarks: remarks });
      showStatus("mayor-status", "Registration status updated.", "success");
      await loadMayorResidents(getSession());
    } catch (err) {
      console.error(err);
      alert("Update failed: " + (err.message || err));
    }
  }
  function formatCardDate(value) {
    if (!value) return "-";
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value).toUpperCase();
    return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }).toUpperCase();
  }
  function cardValue(value) { return escapeHtml(value || "-"); }
  function idCardInitials(card) { return `${card.first_name?.[0] || ""}${card.last_name?.[0] || ""}`.toUpperCase() || "ID"; }
  function idCardMarkup(card) {
    const idNo = card.municipal_id_no || `AGD-${new Date().getFullYear()}-${String(card.id).padStart(5, "0")}`;
    const photo = card.photo_url
      ? `<img src="${escapeHtml(card.photo_url)}" alt="Resident photo">`
      : `<span class="id-card-photo-initials">${escapeHtml(idCardInitials(card))}</span>`;
    return `<section class="id-card-page" data-id-card-page="${card.id}">
      <article class="id-card id-card-front">
        <div class="id-card-top">
          <img class="id-card-seal" src="/assets/images/agdangan-seal.webp" alt="Agdangan seal">
          <div class="id-card-office">
            <span>REPUBLIKA NG PILIPINAS</span>
            <span>Lalawigan ng Quezon</span>
            <strong>PAMBAYANG PAGKAKAKILANLAN</strong>
            <strong>Bayan ng Agdangan</strong>
          </div>
          <img class="id-card-seal" src="/assets/images/agdangan-seal.webp" alt="Agdangan seal">
        </div>
        <div class="id-card-number"><span>I.D. No.</span><strong>${cardValue(idNo)}</strong></div>
        <div class="id-card-front-body">
          <div class="id-card-photo">${photo}</div>
          <div class="id-card-fields">
            <p><span>Last Name / Apelyido:</span><strong>${cardValue(card.last_name)}</strong></p>
            <p><span>First Name / Pangalan:</span><strong>${cardValue(card.first_name)}</strong></p>
            <p><span>Middle Name / Gitnang Pangalan:</span><strong>${cardValue(card.middle_name)}</strong></p>
            <p><span>Address / Tirahan:</span><strong>${cardValue(card.current_address)}</strong></p>
            <p><span>Birthdate / Petsa ng Kapanganakan:</span><strong>${formatCardDate(card.date_of_birth)}</strong></p>
          </div>
        </div>
        <div class="id-card-signature"><span>${cardValue(`${card.first_name || ""} ${card.last_name || ""}`.trim())}</span><small>Signature</small></div>
      </article>
      <article class="id-card id-card-back">
        <div class="id-card-back-heading">
          <strong>AGDANGAN</strong>
          <span>If found, please return to the nearest LGU Office.</span>
          <small>www.agdmids.gov.ph</small>
        </div>
        <div class="id-card-back-grid">
          <p><span>Blood Type / Uri ng Dugo:</span><strong>${cardValue(card.blood_type)}</strong></p>
          <p><span>Place of Birth / Lugar ng Kapanganakan:</span><strong>${cardValue(card.place_of_birth)}</strong></p>
          <p><span>Marital Status / Kalagayang Marital:</span><strong>${cardValue(card.civil_status)}</strong></p>
          <p><span>Sex / Kasarian:</span><strong>${cardValue(card.sex)}</strong></p>
          <p><span>Citizenship / Pagkamamamayan:</span><strong>${cardValue(card.citizenship)}</strong></p>
          <p><span>Household ID Number:</span><strong>${cardValue(card.household_id_number)}</strong></p>
          <p><span>Emergency Contact:</span><strong>${cardValue(card.emergency_contact_name)} ${cardValue(card.emergency_contact_no)}</strong></p>
          <p><span>Date Issuance / Petsa ng Pagpapalabas:</span><strong>${formatCardDate(card.date_issuance)}</strong></p>
        </div>
        <div class="id-card-back-footer">AGDANGAN &nbsp; AGDANGAN &nbsp; AGDANGAN</div>
      </article>
    </section>`;
  }
  async function openIdCards(residentId) {
    const modal = document.getElementById("id-card-modal");
    const output = document.getElementById("id-card-print");
    if (!modal || !output) return;
    modal.classList.remove("hidden");
    document.body.classList.add("modal-open");
    output.innerHTML = "";
    showStatus("id-card-status", "Preparing verified municipal ID cards...", "info");
    try {
      if (!db) throw new Error("Supabase is not connected.");
      const data = await rpc("get_verified_id_cards", residentId ? { p_resident_id: Number(residentId) } : {});
      const cards = Array.isArray(data) ? data : data ? [data] : [];
      if (!cards.length) {
        showStatus("id-card-status", "No verified residents are available for ID card generation.", "warning");
        return;
      }
      await Promise.all(cards.map(async (card) => {
        if (!card.photo_path) return;
        try {
          const { data: signed, error } = await db.storage.from("resident-documents").createSignedUrl(card.photo_path, 3600);
          if (!error && signed?.signedUrl) card.photo_url = signed.signedUrl;
        } catch (e) { console.warn("Could not load ID photo", e); }
      }));
      output.innerHTML = cards.map(idCardMarkup).join("");
      showStatus("id-card-status", `${cards.length} verified municipal ID card${cards.length === 1 ? "" : "s"} generated. Use Print to save as PDF.`, "success");
    } catch (err) {
      console.error(err);
      showStatus("id-card-status", "Could not generate ID cards: " + (err.message || err), "danger");
    }
  }
  window.openIdCards = openIdCards;
  window.closeIdCardModal = function () {
    document.getElementById("id-card-modal")?.classList.add("hidden");
    document.body.classList.remove("modal-open");
  };
  window.printIdCards = function () { window.print(); };

  function openMarkModal(residentId) {
    const modal = document.getElementById("mark-modal");
    if (!modal) { alert("Connect Supabase to mark assistance distribution."); return; }
    modal.classList.remove("hidden"); modal.dataset.residentId = residentId;
    const idEl = document.getElementById("mark-resident-id"); if (idEl) idEl.value = residentId;
  }
  window.closeMarkModal = function () { document.getElementById("mark-modal")?.classList.add("hidden"); };
  function bindReportFilters(rows, role) {
    const form = document.getElementById("report-filter-form"); if (!form) return;
    form.addEventListener("submit", (e) => {
      e.preventDefault(); const fd = new FormData(form);
      const barangay=(fd.get("barangay")||"").toString().toLowerCase();
      const sex=(fd.get("sex")||"").toString(); const status=(fd.get("verification_status")||"").toString();
      const ageGroup=(fd.get("age_group")||"").toString(); const civil=(fd.get("civil_status")||"").toString();
      const filtered = rows.filter(r => {
        const age=Number(r.age);
        const ageOk=!ageGroup || (ageGroup==="0-17"&&age<18)||(ageGroup==="18-30"&&age>=18&&age<=30)||(ageGroup==="31-59"&&age>=31&&age<=59)||(ageGroup==="60+"&&age>=60);
        return (!barangay || (r.barangay||"").toLowerCase().includes(barangay)) && (!sex||r.sex===sex) && (!status||r.verification===status) && (!civil||r.civil_status===civil) && ageOk;
      });
      renderResidentTable("dept-residents-table", filtered, { canMark: role !== "mcr", canVerify: role === "mcr" });
      setText("report-count", String(filtered.length));
    });
  }
  async function initSettings() {
    const s = requireSession(); if (!s) return;
    const defaults = [
      { service:"AICS - Medical", interval:"Every 3 months" },{ service:"AICS - Burial", interval:"Every 3 months" },
      { service:"AICS - Transportation", interval:"Every 3 months" },{ service:"AICS - Food", interval:"Every 3 months" },
      { service:"AICS - Educational", interval:"Every 3 months" },{ service:"Free Medicines (Lingap sa Masa)", interval:"Every 3 months (blocked if same medicine via AICS Medical)" },
      { service:"LGU Burial Assistance", interval:"Once per deceased relative" },{ service:"Turok sa Alaga (Anti-Rabies)", interval:"Once every 12 months per animal" },
      { service:"Seeds/Fertilizer Assistance", interval:"Once per season" },{ service:"Relief Goods", interval:"Once per disaster" }
    ];
    const el = document.getElementById("settings-table");
    if (el) el.innerHTML = `<table class="data-table"><thead><tr><th>Service</th><th>Interval / Rule</th></tr></thead><tbody>${defaults.map(d=>`<tr><td><strong>${escapeHtml(d.service)}</strong></td><td>${escapeHtml(d.interval)}</td></tr>`).join("")}</tbody></table>`;
    if (!db) showStatus("settings-status", "Supabase not connected. Connect database to enable real settings.", "warning");
  }
})();
