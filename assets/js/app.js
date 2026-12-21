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
    if (!rows.length) { el.innerHTML = '<p class="empty-state">No resident records found.</p>'; return; }
    el.innerHTML = `<table class="data-table"><thead><tr><th>Name</th><th>Barangay</th><th>Sex / Age</th><th>Verification</th><th>Last Service Received</th><th>Eligibility</th>${canMark ? "<th>Action</th>" : ""}</tr></thead><tbody>${rows.map(r => `<tr>
      <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.civil_status||"")}</div></td>
      <td>${escapeHtml(r.barangay||"-")}</td><td>${escapeHtml(r.sex||"-")} / ${escapeHtml(String(r.age??"-"))}</td>
      <td><span class="badge ${r.verification === "Verified" ? "approved" : "pending"}">${escapeHtml(r.verification||"-")}</span></td>
      <td>${escapeHtml(r.last_service || "-")}</td>
      <td><span class="badge ${r.eligible === "Eligible" ? "approved" : "rejected"}">${escapeHtml(r.eligible||"Check")}</span></td>
      ${canMark ? `<td><button type="button" class="button button-muted" data-mark-service="${r.id}">Mark Assistance</button></td>` : ""}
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
    renderResidentTable("mayor-residents-table", rows);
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
    document.getElementById('open-resident-form')?.addEventListener('click', () => { showStep(1); showStatus('resident-form-status','', 'info'); });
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

      // auto-check sector hints
      const sector=q("sector_membership");
      // (no forced override; just leave as user choice)
    }

    function composeAddress(){
      const parts = [get('street'), get('barangay'), get('municipality')||'Agdangan', get('province')||'Quezon'].map(v=> (v||'').trim()).filter(Boolean);
      if(parts.length) setVal('current_address', parts.join(', '));
    }
    form.addEventListener("input", (e)=>{ if(["date_of_birth","date_started_residing","pregnancy_age"].includes(e.target.name)||e.target.classList.contains("hh-dob")) applyRules(); if(["street","barangay","municipality","province"].includes(e.target.name)) composeAddress(); });
    form.addEventListener("change", applyRules);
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
        // 21-A validation: if marked Yes, date required
        const svcPairs = [["svc_aics_medical","AICS - Medical"],["svc_aics_burial","AICS - Burial"],["svc_aics_transport","AICS - Transportation"],["svc_aics_food","AICS - Food"],["svc_aics_educ","AICS - Educational"],["svc_medicine","Libreng Gamot (Lingap sa Masa)"],["svc_lgu_burial","LGU Burial Assistance"],["svc_antirabies","Turok sa Alaga"],["svc_seeds","Seeds/Fertilizer"],["svc_relief","Relief Goods"]];
        for (const [prefix,label] of svcPairs) {
          const rec = (new FormData(form).get(prefix+"_received")||"").toString();
          const dt = (new FormData(form).get(prefix+"_date")||"").toString();
          if (rec === "Yes" && !dt) throw new Error(`Date Last Received is required for ${label} (marked Yes).`);
        }
        if (!db) throw new Error("Supabase is not connected. Set Supabase URL/anon key in assets/js/supabase-config.js.");
        const residentId = await rpc("upsert_resident_record", { p_payload: payload });
        let declWarning = "";
        try { await saveServiceDeclarations(residentId, form); } catch (de) { console.error("Declaration save error:", de); declWarning = " Resident saved, but service declarations (21-A) were not fully saved: " + (de.message||de); }
        showStatus("resident-form-status", "Resident record saved successfully." + declWarning, declWarning ? "warning" : "success");
        form.reset();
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
        showStatus("resident-form-status", err.message || "Save failed. Check Supabase setup/RLS.", "danger");
      } finally { if (btn) btn.disabled = false; }
    });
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
      const source = (fd.get(prefix + "_source") || "").toString().trim() || null;
      if (received || date || source) rows.push({ resident_id: residentId, service_code: code, received: received || !!date, date_last_received: date, office_source: source, details: null });
    }
    if (rows.length) {
      const { error } = await db.from("service_declarations").insert(rows);
      if (error) console.warn("Service declarations save warning:", error.message);
    }
  }

  function collectResidentForm(form) {
    const fd = new FormData(form);
    const get = (k) => (fd.get(k) || "").toString().trim();
    const getAll = (k) => fd.getAll(k).map(v => v.toString().trim()).filter(Boolean);
    const clean = (arr) => arr.filter(v => v.toLowerCase() !== "none");
    const age = get("age");
    return {
      last_name:get("last_name"), first_name:get("first_name"), middle_name:get("middle_name"), suffix:get("suffix")==="None"?"":get("suffix"),
      sex:get("sex"), date_of_birth:get("date_of_birth")||null, age: age?Number(age):null,
      place_of_birth:get("place_of_birth"), citizenship:get("citizenship")||"Filipino", religion:get("religion"),
      civil_status:get("civil_status"), household_no:get("household_no")?Number(get("household_no")):null,
      household_members: collectHouseholdMembers(),
      sector_membership:get("sector_membership"), organization_name:get("organization_name"), organization_type:get("organization_type"),
      current_address:get("current_address"), permanent_address:get("permanent_address")||get("current_address"),
      years_residing:get("years_residing")?Number(get("years_residing")):null, months_residing:get("months_residing")?Number(get("months_residing")):null,
      date_started_residing:get("date_started_residing")||null, previous_address:get("previous_address"),
      residency_status:get("residency_status"), housing_ownership:get("housing_ownership"), residency_classification:get("residency_classification"),
      proof_of_residency:get("proof_of_residency"), registered_voter:get("registered_voter"), voter_precinct:get("voter_precinct"),
      contact_no:get("contact_no"), email:get("resident_email"),
      philhealth_no:get("philhealth_no"), philhealth_category:get("philhealth_category"),
      pwd:get("pwd"), pwd_id_no:get("pwd_id_no"), pwd_member_name:get("pwd_member_name"), pwd_registration:get("pwd_registration"),
      disability_types: clean(getAll("disability_types")),
      senior_citizen:get("senior_citizen"), senior_id_no:get("senior_id_no"), senior_pension_source: clean(getAll("senior_pension_source")),
      solo_parent:get("solo_parent"), solo_parent_registered:get("solo_parent_registered"), solo_parent_id_no:get("solo_parent_id_no"),
      assistance_programs: clean(getAll("assistance_programs")),
      educational_attainment:get("educational_attainment"), enrolled:get("enrolled"), grade_year_level:get("grade_year_level"),
      school_name:get("school_name"), school_location:get("school_location"), school_type:get("school_type"),
      employment_status: get("employment_status")==="Retired" ? ("Retired - " + (get("retired_from")||"Unspecified")) : get("employment_status"),
      occupation:get("occupation"), workplace:get("workplace"), monthly_income:get("monthly_income"), financial_support_source: clean(getAll("financial_support_source")),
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
      verification_status:get("verification_status")||"Pending Verification", registration_status:get("registration_status")||"Pending Verification",
      municipal_id_no:get("municipal_id_no"), registration_reference_no:get("registration_reference_no"),
      registration_date:get("registration_date")||null, verified_by_name:get("verified_by_name"), verified_by_position:get("verified_by_position"),
      verification_date:get("verification_date")||null, remarks:get("remarks")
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
      <div class="field"><label>Relationship to Applicant</label><input name="hh_relation" type="text"></div>
      <div class="field"><label>Date of Birth</label><input name="hh_dob" type="date" class="hh-dob"></div>
      <div class="field"><label>Age</label><input name="hh_age" type="number" min="0" class="hh-age" readonly></div>
      <div class="field"><label>Sex</label><select name="hh_sex"><option value="">Select</option><option>Male</option><option>Female</option></select></div>`;
    wrap.appendChild(div);
  };

  async function initDeptDashboard(session, role) {
    const s = session || requireSession(); if (!s) return;
    let rows = [];
    if (db) {
      try { rows = normalizeResidents(await rpc("get_residents_overview")); } catch (e) { console.error(e); }
    } else { rows = []; showStatus("mayor-status","Supabase not connected.","warning"); }
    setText("stat-total-residents", String(rows.length));
    setText("stat-eligible", String(rows.filter(r => r.eligible === "Eligible").length));
    setText("stat-not-eligible", String(rows.filter(r => r.eligible !== "Eligible").length));
    renderResidentTable("dept-residents-table", rows, { canMark: role !== "mcr" });
    bindMarkButtons(role); bindReportFilters(rows, role);
  }
  function bindMarkButtons(role) {
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mark-service]"); if (!btn) return;
      openMarkModal(btn.getAttribute("data-mark-service"), role);
    });
  }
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
      renderResidentTable("dept-residents-table", filtered, { canMark: role !== "mcr" });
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
