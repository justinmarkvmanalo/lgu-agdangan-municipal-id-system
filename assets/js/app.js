(() => {
  const sessionKey = "agdangan_municipal_id_session";
  const db = window.supabase && window.SUPABASE_CONFIG?.url?.startsWith("http")
    ? window.supabase.createClient(window.SUPABASE_CONFIG.url, window.SUPABASE_CONFIG.anonKey)
    : null;

  const roleLabels = {
    mayor: "Mayor's Office (Super Admin)",
    mcr: "MCR (Verifier)",
    mswdo: "MSWDO",
    mho: "MHO (Health)",
    agriculture: "Agriculture",
    mdrrmo: "MDRRMO"
  };
  const roleHome = {
    mayor: "/mayor-dashboard",
    mcr: "/mcr-dashboard",
    mswdo: "/mswdo-dashboard",
    mho: "/mho-dashboard",
    agriculture: "/agriculture-dashboard",
    mdrrmo: "/mdrrmo-dashboard"
  };
  const ALL_SERVICES = [
    { code: "aics_medical", name: "AICS – Medical", office: "mswdo" },
    { code: "aics_burial", name: "AICS – Burial", office: "mswdo" },
    { code: "aics_transportation", name: "AICS – Transportation", office: "mswdo" },
    { code: "aics_food", name: "AICS – Food", office: "mswdo" },
    { code: "aics_educational", name: "AICS – Educational", office: "mswdo" },
    { code: "scholarship", name: "Scholarship / Educational Assistance", office: "mswdo" },
    { code: "lgu_burial", name: "LGU Burial Assistance", office: "mswdo" },
    { code: "lingap_masa_medicine", name: "Free Medicines (Lingap sa Masa)", office: "mho" },
    { code: "turok_alaga", name: "Turok sa Alaga (Pet Anti-Rabies Vaccination)", office: "agriculture" },
    { code: "seeds_fertilizer", name: "Seeds/Fertilizer Assistance", office: "agriculture" },
    { code: "relief_goods", name: "Relief Goods", office: "mdrrmo" }
  ];
  const AGDANGAN_BARANGAYS = [
    "Binagbag", "Dayap", "Ibabang Kinagunan", "Ilayang Kinagunan",
    "Kanlurang Calutan", "Kanlurang Maligaya", "Poblacion I", "Poblacion II",
    "Salvacion", "Silangang Calutan", "Silangang Maligaya", "Sildora"
  ];
  const SVC_PREFIX_MAP = {
    aics_medical: "svc_aics_medical",
    aics_burial: "svc_aics_burial",
    aics_transportation: "svc_aics_transport",
    aics_food: "svc_aics_food",
    aics_educational: "svc_aics_educ",
    lingap_masa_medicine: "svc_medicine",
    lgu_burial: "svc_lgu_burial",
    turok_alaga: "svc_antirabies",
    seeds_fertilizer: "svc_seeds",
    relief_goods: "svc_relief"
  };

  const page = document.body.dataset.page;
  const protectedPages = {
    mayor: "mayor",
    mcr: "mcr",
    mswdo: "mswdo",
    mho: "mho",
    agriculture: "agriculture",
    mdrrmo: "mdrrmo",
    settings: "mayor"
  };

  // Shared state
  let currentResidents = [];
  let currentRole = page;
  let lastSavedHousehold = null;
  let selectedHouseholdExistingCount = null;
  let cameraStream = null;
  let cameraFacing = "user";
  let capturedPhotoFile = null;
  let latestDupMatches = [];
  let householdMemberLookup = [];
  let dupTimer = null;

  function householdNameKey(value) {
    return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/u).filter(Boolean).sort().join(" ");
  }

  function householdNamesMatch(left, right) {
    const a = householdNameKey(left).split(" ").filter(Boolean);
    const b = householdNameKey(right).split(" ").filter(Boolean);
    return a.length > 0 && a.length === b.length && a.every((word, i) => {
      const other = b[i];
      return word === other || (word.length === 1 && other.startsWith(word)) || (other.length === 1 && word.startsWith(other));
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindBurger();
    bindLogin();
    bindSignOut();
    guardPage();
    renderPage();
  });

  function bindBurger() {
    const burger = document.querySelector("[data-burger]");
    if (!burger) return;
    burger.addEventListener("click", () => {
      burger.closest(".site-header")?.classList.toggle("is-open");
      burger.classList.toggle("is-open");
    });
  }
  function getSession() {
    try { return JSON.parse(localStorage.getItem(sessionKey) || "null"); } catch { return null; }
  }
  function saveSession(s) { localStorage.setItem(sessionKey, JSON.stringify(s)); }
  function clearSession() { localStorage.removeItem(sessionKey); }
  function escapeHtml(v) {
    return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function setText(id, v) { const el = document.getElementById(id); if (el) el.textContent = v; }
  function showEl(id, on) { const el = document.getElementById(id); if (el) el.style.display = on ? "" : "none"; }
  function showStatus(id, msg, type = "info") {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = msg;
    el.className = `status-banner ${type}`;
    el.style.display = msg ? "block" : "none";
  }
  function showStatusHtml(id, html, type = "info") {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = html;
    el.className = `status-banner ${type}`;
    el.style.display = html ? "block" : "none";
  }
  function fmtDate(val) {
    if (!val) return "-";
    return String(val).slice(0, 10);
  }
  function fmtArr(val) {
    if (!val) return "-";
    if (Array.isArray(val)) return val.length ? val.join(", ") : "-";
    return String(val) || "-";
  }
  function extractBarangay(addr, stored) {
    if (stored && String(stored).trim()) return String(stored).trim();
    const s = String(addr || "").trim();
    if (!s) return "-";
    const lower = s.toLowerCase();
    for (const b of AGDANGAN_BARANGAYS) {
      if (lower.includes(b.toLowerCase())) return b;
    }
    const parts = s.split(",").map(p => p.trim()).filter(Boolean);
    for (const p of parts) {
      if (!["agdangan", "quezon"].includes(p.toLowerCase())) return p;
    }
    return "-";
  }
  function serviceName(code) {
    return ALL_SERVICES.find(s => s.code === code)?.name || code || "-";
  }
  function ageFromDob(dobStr) {
    if (!dobStr) return "";
    const dob = new Date(dobStr + "T00:00:00");
    if (isNaN(dob)) return "";
    const t = new Date();
    let age = t.getFullYear() - dob.getFullYear();
    const m = t.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && t.getDate() < dob.getDate())) age--;
    return age >= 0 ? age : "";
  }
  function monthsBetween(fromStr) {
    if (!fromStr) return null;
    const from = new Date(fromStr + "T00:00:00");
    if (isNaN(from)) return null;
    const now = new Date();
    let months = (now.getFullYear() - from.getFullYear()) * 12 + (now.getMonth() - from.getMonth());
    if (now.getDate() < from.getDate()) months--;
    return months >= 0 ? months : 0;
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
    const btn = document.getElementById("sign-out-button");
    if (!btn) return;
    btn.addEventListener("click", async () => {
      stopCamera();
      try { if (db) await db.auth.signOut(); } catch {}
      clearSession();
      window.location.href = "/login";
    });
  }

  function bindLogin() {
    const form = document.getElementById("login-form");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      showStatus("config-status", "Signing in...", "info");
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
        saveSession({
          role: user.role,
          user_id: user.id,
          email: user.email,
          display_name: user.full_name || roleLabels[user.role],
          office: user.office
        });
        window.location.href = roleHome[user.role] || "/";
      } catch (err) {
        console.error("Login error:", err);
        showStatus("config-status", err.message || "Login failed.", "danger");
      } finally {
        submit.disabled = false;
      }
    });
  }

  function requireSession() {
    const s = getSession();
    if (!s) { window.location.replace("/login"); return null; }
    return s;
  }

  function renderPage() {
    const session = getSession();
    if (session) {
      setText("welcome-name", `Welcome, ${session.display_name || roleLabels[session.role] || "User"}`);
      setText("welcome-meta", `${roleLabels[session.role] || session.role}${session.office ? " | " + session.office : ""}`);
    }
    if (page === "mayor") initMayor(session);
    if (page === "mcr") initDeptDashboard(session, "mcr");
    if (["mswdo", "mho", "agriculture", "mdrrmo"].includes(page)) initDeptDashboard(session, page);
    if (page === "settings") initSettings(session);
  }

  // =========================
  // Load role-scoped residents (uses 009 RPC, falls back to overview)
  // =========================
  async function fetchRoleResidents(statusId) {
    if (!db) {
      showStatus(statusId, "Supabase is not connected. Set URL and anon key to load real records.", "warning");
      return [];
    }
    try {
      const data = await rpc("get_role_residents");
      return normalizeRoleRows(Array.isArray(data) ? data : []);
    } catch (e) {
      console.warn("get_role_residents unavailable, falling back to get_residents_overview:", e.message || e);
      try {
        const data = await rpc("get_residents_overview");
        showStatus(statusId, `Loaded basic resident overview because get_role_residents failed: ${e.message || e}. If this RPC is missing, run database/009_fixes_and_features.sql in Supabase SQL Editor; otherwise check the RPC permissions and database error.`, "warning");
        return normalizeRoleRows(Array.isArray(data) ? data : []);
      } catch (e2) {
        console.error(e2);
        showStatus(statusId, "Could not load residents: " + (e2.message || e2), "danger");
        return [];
      }
    }
  }

  function normalizeRoleRows(data) {
    return (Array.isArray(data) ? data : []).map(r => ({
      ...r,
      id: r.id,
      name: r.full_name || [r.last_name, r.first_name, r.middle_name, r.suffix].filter(Boolean).join(", ") || "-",
      barangay: extractBarangay(r.current_address, r.barangay),
      sex: r.sex || "-",
      age: r.age ?? "-",
      civil_status: r.civil_status || "-",
      verification: r.verification_status || "Pending Verification",
      registration: r.registration_status || "Pending Verification",
      household_no: Math.max(1, Number(r.household_no || 1)),
      household_member_count: Number(r.household_member_count || r.member_count || 0) || null,
      possible_duplicate: !!r.possible_duplicate,
      last_service: r.last_service || "-"
    }));
  }

  // =========================
  // Badges & Role-Scoped Tables
  // =========================
  function verBadge(v) {
    const cls = v === "Verified" ? "approved" : (v === "Rejected" ? "rejected" : (v === "For Correction" ? "warning" : "pending"));
    return `<span class="badge ${cls}">${escapeHtml(v || "-")}</span>`;
  }
  function regBadge(v) {
    const cls = (v === "Released" || v === "Approved" || v === "Verified") ? "approved" : "pending";
    return `<span class="badge ${cls}">${escapeHtml(v || "-")}</span>`;
  }
  function hhCell(r, clickable) {
    const code = r.household_code || "";
    const memberCount = Number(r.household_member_count || r.household_no || 1);
    const isSolo = memberCount <= 1;
    const tag = isSolo ? `<span class="badge solo" style="margin-top:3px">Solo (1)</span>` : `<div class="muted">${memberCount} members</div>`;
    if (clickable && r.household_id && code) {
      return `<button type="button" class="button button-muted" style="padding:4px 8px;font-size:0.78rem" data-view-household="${r.household_id}">${escapeHtml(code)}</button>${tag}`;
    }
    return `${code ? `<strong>${escapeHtml(code)}</strong>` : "<span class=\"muted\">Unlinked</span>"}${tag}`;
  }
  function dupCell(r) {
    if (!r.possible_duplicate) return `<span class="muted">Clear</span>`;
    return `<span class="badge duplicate" title="${escapeHtml(r.duplicate_flag_reason || "Possible duplicate entry")}">Duplicate</span>${r.duplicate_flag_reason ? `<div class="muted" style="font-size:0.75rem;max-width:200px">${escapeHtml(r.duplicate_flag_reason)}</div>` : ""}`;
  }

  function renderResidentTable(targetId, rows, role) {
    const el = document.getElementById(targetId);
    if (!el) return;
    if (!rows.length) {
      el.innerHTML = '<p class="empty-state">No resident records found.</p>';
      return;
    }

    if (role === "mayor") {
      el.innerHTML = `<table class="data-table"><thead><tr>
        <th>Resident</th><th>Barangay</th><th>Sex / Age</th><th>Household</th><th>Duplicate Check</th><th>Verification</th><th>Registration</th><th>Last Service</th><th>ID Card</th><th>Actions</th>
      </tr></thead><tbody>${rows.map(r => `<tr>
        <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.municipal_id_no || "-")} · ${escapeHtml(r.civil_status || "-")}</div></td>
        <td>${escapeHtml(r.barangay)}</td>
        <td>${escapeHtml(r.sex)} / ${escapeHtml(String(r.age))}</td>
        <td>${hhCell(r, true)}</td>
        <td>${dupCell(r)}</td>
        <td>${verBadge(r.verification)}</td>
        <td>${regBadge(r.registration)}</td>
        <td>${escapeHtml(r.last_service)}</td>
        <td style="white-space:nowrap">${r.verification === "Verified" ? `<button type="button" class="button button-muted" data-id-card="${r.id}">View ID</button>` : `<span class="badge pending">Pending</span>`}</td>
        <td style="white-space:nowrap"><div style="display:flex;flex-wrap:wrap;gap:4px">
          <button type="button" class="button button-muted" data-view-detail="${r.id}">Details</button>
          <button type="button" class="button button-muted" data-edit-resident="${r.id}">Edit</button>
          <button type="button" class="button button-muted" data-verify-resident="${r.id}">Verify</button>
          <button type="button" class="button button-muted" data-reg-resident="${r.id}">Status</button>
          <button type="button" class="button button-muted" data-mark-service="${r.id}">Mark Asst.</button>
        </div></td>
      </tr>`).join("")}</tbody></table>`;
      return;
    }

    if (role === "mcr") {
      el.innerHTML = `<table class="data-table"><thead><tr>
        <th>Resident / ID</th><th>Barangay</th><th>DOB / Sex / Age</th><th>Household</th><th>Gov ID</th><th>Duplicate Check</th><th>Verification</th><th>Registration</th><th>Actions</th>
      </tr></thead><tbody>${rows.map(r => `<tr>
        <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.municipal_id_no || "-")} · ${escapeHtml(r.civil_status || "-")}</div></td>
        <td>${escapeHtml(r.barangay)}</td>
        <td>${escapeHtml(fmtDate(r.date_of_birth))}<div class="muted">${escapeHtml(r.sex)} / ${escapeHtml(String(r.age))}</div></td>
        <td>${hhCell(r, true)}</td>
        <td>${escapeHtml(r.gov_id_type || "-")}<div class="muted">${escapeHtml(r.gov_id_number || "")}</div></td>
        <td>${dupCell(r)}</td>
        <td>${verBadge(r.verification)}</td>
        <td>${regBadge(r.registration)}</td>
        <td style="white-space:nowrap"><div style="display:flex;flex-wrap:wrap;gap:4px">
          <button type="button" class="button button-muted" data-view-detail="${r.id}">Review</button>
          <button type="button" class="button button-primary" data-verify-resident="${r.id}">Verify</button>
          ${r.verification === "Verified" && r.registration !== "Approved" && r.registration !== "Released" ? `<button type="button" class="button button-muted" data-approve-resident="${r.id}">Approve</button>` : ""}
        </div></td>
      </tr>`).join("")}</tbody></table>`;
      return;
    }

    if (role === "mho") {
      el.innerHTML = `<table class="data-table"><thead><tr>
        <th>Resident</th><th>Barangay</th><th>Sex / Age</th><th>Blood Type</th><th>PhilHealth</th><th>Maternal / Lactating</th><th>Nutrition / BMI</th><th>PWD</th><th>Last Health Service</th><th>Actions</th>
      </tr></thead><tbody>${rows.map(r => {
        const maternal = r.pregnancy_status === "Pregnant"
          ? `<span class="badge warning">Pregnant${r.pregnancy_category ? " · " + escapeHtml(r.pregnancy_category) : ""}</span>`
          : (r.lactating_status === "Yes" ? `<span class="badge info">Lactating</span>` : (r.sex === "Male" ? `<span class="muted">N/A</span>` : escapeHtml(r.pregnancy_status || "-")));
        const nut = r.nutrition_status || (r.bmi ? `BMI ${r.bmi}` : "-");
        return `<tr>
          <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.municipal_id_no || "-")}</div></td>
          <td>${escapeHtml(r.barangay)}</td>
          <td>${escapeHtml(r.sex)} / ${escapeHtml(String(r.age))}</td>
          <td><strong>${escapeHtml(r.blood_type || "-")}</strong></td>
          <td>${r.philhealth_no ? `${escapeHtml(r.philhealth_no)}<div class="muted">${escapeHtml(r.philhealth_category || "")}</div>` : `<span class="muted">None</span>`}</td>
          <td>${maternal}</td>
          <td>${escapeHtml(nut)}${r.bmi && r.nutrition_status ? `<div class="muted">BMI ${escapeHtml(String(r.bmi))}</div>` : ""}</td>
          <td>${r.pwd === "Yes" ? `<span class="badge info">Yes</span>` : `<span class="muted">${escapeHtml(r.pwd || "No")}</span>`}</td>
          <td>${escapeHtml(r.last_service)}</td>
          <td style="white-space:nowrap"><div style="display:flex;flex-wrap:wrap;gap:4px">
            <button type="button" class="button button-muted" data-view-detail="${r.id}">Health Details</button>
            <button type="button" class="button button-primary" data-mark-service="${r.id}">Mark Asst.</button>
          </div></td>
        </tr>`;
      }).join("")}</tbody></table>`;
      return;
    }

    if (role === "mswdo") {
      el.innerHTML = `<table class="data-table"><thead><tr>
        <th>Resident</th><th>Barangay</th><th>Sex / Age</th><th>Household</th><th>Priority Group</th><th>Programs</th><th>Income</th><th>Last MSWDO Service</th><th>Actions</th>
      </tr></thead><tbody>${rows.map(r => {
        const groups = [];
        if (r.pwd === "Yes") groups.push("PWD");
        if (r.senior_citizen && r.senior_citizen.startsWith("Member")) groups.push("Senior");
        else if (Number(r.age) >= 60) groups.push("60+");
        if (r.solo_parent === "Yes") groups.push("Solo Parent");
        return `<tr>
          <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.municipal_id_no || "-")}</div></td>
          <td>${escapeHtml(r.barangay)}</td>
          <td>${escapeHtml(r.sex)} / ${escapeHtml(String(r.age))}</td>
          <td>${hhCell(r, false)}</td>
          <td>${groups.length ? groups.map(g => `<span class="badge info" style="margin:1px">${escapeHtml(g)}</span>`).join(" ") : `<span class="muted">-</span>`}</td>
          <td style="max-width:200px">${escapeHtml(fmtArr(r.assistance_programs))}</td>
          <td>${escapeHtml(r.monthly_income || "-")}</td>
          <td>${escapeHtml(r.last_service)}</td>
          <td style="white-space:nowrap"><div style="display:flex;flex-wrap:wrap;gap:4px">
            <button type="button" class="button button-muted" data-view-detail="${r.id}">Details</button>
            <button type="button" class="button button-primary" data-mark-service="${r.id}">Mark Asst.</button>
          </div></td>
        </tr>`;
      }).join("")}</tbody></table>`;
      return;
    }

    if (role === "agriculture") {
      el.innerHTML = `<table class="data-table"><thead><tr>
        <th>Resident</th><th>Barangay</th><th>Sex / Age</th><th>Sector</th><th>Occupation / Workplace</th><th>Organization</th><th>Income</th><th>Last Agri Service</th><th>Actions</th>
      </tr></thead><tbody>${rows.map(r => `<tr>
        <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.municipal_id_no || "-")}</div></td>
        <td>${escapeHtml(r.barangay)}</td>
        <td>${escapeHtml(r.sex)} / ${escapeHtml(String(r.age))}</td>
        <td>${escapeHtml(r.sector_membership || "-")}</td>
        <td>${escapeHtml(r.occupation || "-")}<div class="muted">${escapeHtml(r.workplace || "")}</div></td>
        <td>${escapeHtml(r.organization_name || "-")}<div class="muted">${escapeHtml(r.organization_type || "")}</div></td>
        <td>${escapeHtml(r.monthly_income || "-")}</td>
        <td>${escapeHtml(r.last_service)}</td>
        <td style="white-space:nowrap"><div style="display:flex;flex-wrap:wrap;gap:4px">
          <button type="button" class="button button-muted" data-view-detail="${r.id}">Details</button>
          <button type="button" class="button button-primary" data-mark-service="${r.id}">Mark Asst.</button>
        </div></td>
      </tr>`).join("")}</tbody></table>`;
      return;
    }

    if (role === "mdrrmo") {
      el.innerHTML = `<table class="data-table"><thead><tr>
        <th>Resident</th><th>Barangay</th><th>Household</th><th>Needs Assistance</th><th>Special Evacuation</th><th>Emergency Contact</th><th>Housing (W/R/F)</th><th>Last Relief</th><th>Actions</th>
      </tr></thead><tbody>${rows.map(r => {
        const vuln = Array.isArray(r.special_evacuation) ? [...r.special_evacuation] : [];
        if (r.is_pregnant && !vuln.includes("Pregnant Woman")) vuln.push("Pregnant Woman");
        return `<tr>
          <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.sex)} / ${escapeHtml(String(r.age))}</div></td>
          <td>${escapeHtml(r.barangay)}</td>
          <td>${hhCell(r, false)}</td>
          <td>${r.disaster_assistance_needed === "Yes" ? `<span class="badge warning">Yes</span>` : `<span class="muted">${escapeHtml(r.disaster_assistance_needed || "-")}</span>`}</td>
          <td style="max-width:190px">${escapeHtml(vuln.length ? vuln.join(", ") : "-")}</td>
          <td>${escapeHtml(r.emergency_contact_name || "-")}<div class="muted">${escapeHtml(r.emergency_contact_no || "")}</div></td>
          <td style="max-width:180px">${escapeHtml([r.wall_material, r.roof_material, r.floor_material].filter(Boolean).join(" / ") || "-")}</td>
          <td>${escapeHtml(r.last_service)}</td>
          <td style="white-space:nowrap"><div style="display:flex;flex-wrap:wrap;gap:4px">
            <button type="button" class="button button-muted" data-view-detail="${r.id}">Details</button>
            <button type="button" class="button button-primary" data-mark-service="${r.id}">Mark Asst.</button>
          </div></td>
        </tr>`;
      }).join("")}</tbody></table>`;
    }
  }

  // =========================
  // Mayor (Super Admin) Dashboard
  // =========================
  async function initMayor(session) {
    const s = session || requireSession();
    if (!s) return;
    currentRole = "mayor";
    bindResidentForm();
    bindGlobalActions("mayor");
    bindVerifyModal();
    bindMarkModal("mayor");
    bindHouseholdBrowser();
    document.getElementById("open-audit-log")?.addEventListener("click", openAuditModal);
    document.getElementById("mayor-filter-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      applyMayorFilter();
    });
    await loadMayorResidents();
  }

  async function loadMayorResidents() {
    currentResidents = await fetchRoleResidents("mayor-status");
    const dupCount = currentResidents.filter(r => r.possible_duplicate).length;
    setText("stat-total-residents", String(currentResidents.length));
    setText("stat-verified", String(currentResidents.filter(r => r.verification === "Verified").length));
    setText("stat-pending", String(currentResidents.filter(r => r.verification !== "Verified").length));
    setText("stat-released", String(currentResidents.filter(r => r.registration === "Released").length));
    if (dupCount > 0) {
      showStatus("mayor-status", `Attention: ${dupCount} resident record(s) are flagged as possible duplicates. Filter by "Possible Duplicates Only" to review.`, "warning");
    }
    applyMayorFilter();
  }

  function applyMayorFilter() {
    const q = (document.getElementById("mayor-search")?.value || "").trim().toLowerCase();
    const brgy = (document.getElementById("mayor-filter-barangay")?.value || "").trim().toLowerCase();
    const ver = (document.getElementById("mayor-filter-verification")?.value || "").trim();
    const flag = (document.getElementById("mayor-filter-flag")?.value || "").trim();
    const filtered = currentResidents.filter(r => {
      const qOk = !q || [r.name, r.municipal_id_no, r.household_code, r.registration_reference_no].some(v => String(v || "").toLowerCase().includes(q));
      const bOk = !brgy || String(r.barangay || "").toLowerCase().includes(brgy);
      const vOk = !ver || r.verification === ver;
      const fOk = !flag || (flag === "duplicates" && r.possible_duplicate) || (flag === "solo" && Number(r.household_no || 1) === 1);
      return qOk && bOk && vOk && fOk;
    });
    renderResidentTable("mayor-residents-table", filtered, "mayor");
  }

  // =========================
  // Department Dashboards (MCR, MHO, MSWDO, Agriculture, MDRRMO)
  // =========================
  async function initDeptDashboard(session, role) {
    const s = session || requireSession();
    if (!s) return;
    currentRole = role;
    bindGlobalActions(role);
    if (role === "mcr") {
      bindVerifyModal();
      bindHouseholdBrowser();
    } else {
      bindMarkModal(role);
    }
    currentResidents = await fetchRoleResidents("dept-status");
    setText("stat-total-residents", String(currentResidents.length));

    if (role === "mcr") {
      const verified = currentResidents.filter(r => r.verification === "Verified").length;
      const pending = currentResidents.filter(r => r.verification !== "Verified").length;
      const dups = currentResidents.filter(r => r.possible_duplicate).length;
      setText("stat-eligible", String(verified));
      setText("stat-not-eligible", String(pending));
      setText("stat-duplicates", String(dups));
      if (dups > 0) showStatus("dept-status", `${dups} possible duplicate record(s) flagged for verifier review.`, "warning");
      renderResidentTable("dept-residents-table", currentResidents, role);
      setText("report-count", String(currentResidents.length));
      bindMcrReports();
    } else if (role === "mho") {
      setText("stat-eligible", String(currentResidents.filter(r => r.pregnancy_status === "Pregnant" || r.lactating_status === "Yes").length));
      setText("stat-not-eligible", String(currentResidents.filter(r => r.pwd === "Yes" || (r.nutrition_status && r.nutrition_status !== "Normal Nutritional Status")).length));
      setText("report-count", String(currentResidents.length));
      renderResidentTable("dept-residents-table", currentResidents, role);
      bindDeptFilters(role);
    } else if (role === "mswdo") {
      setText("stat-eligible", String(currentResidents.filter(r => r.pwd === "Yes" || r.solo_parent === "Yes" || Number(r.age) >= 60).length));
      setText("stat-not-eligible", String(currentResidents.filter(r => Array.isArray(r.assistance_programs) && r.assistance_programs.length > 0).length));
      setText("report-count", String(currentResidents.length));
      renderResidentTable("dept-residents-table", currentResidents, role);
      bindDeptFilters(role);
    } else if (role === "agriculture") {
      setText("stat-eligible", String(currentResidents.filter(r => /farmer|fisher/i.test(`${r.sector_membership || ""} ${r.occupation || ""}`)).length));
      setText("stat-not-eligible", String(currentResidents.filter(r => r.last_service && r.last_service !== "-").length));
      setText("report-count", String(currentResidents.length));
      renderResidentTable("dept-residents-table", currentResidents, role);
      bindDeptFilters(role);
    } else if (role === "mdrrmo") {
      setText("stat-eligible", String(currentResidents.filter(r => r.disaster_assistance_needed === "Yes").length));
      setText("stat-not-eligible", String(currentResidents.filter(r => (Array.isArray(r.special_evacuation) && r.special_evacuation.length > 0) || r.is_pregnant).length));
      setText("report-count", String(currentResidents.length));
      renderResidentTable("dept-residents-table", currentResidents, role);
      bindDeptFilters(role);
    }
  }

  function bindDeptFilters(role) {
    const form = document.getElementById("report-filter-form");
    if (!form) return;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const get = (k) => (fd.get(k) || "").toString().trim();
      const barangay = get("barangay").toLowerCase();
      const sex = get("sex");
      const status = get("verification_status");
      const filtered = currentResidents.filter(r => {
        if (barangay && !String(r.barangay || "").toLowerCase().includes(barangay)) return false;
        if (sex && r.sex !== sex) return false;
        if (status && r.verification !== status) return false;
        if (role === "mho") {
          const focus = get("health_focus");
          const bt = get("blood_type");
          if (bt && r.blood_type !== bt) return false;
          if (focus === "pregnant" && r.pregnancy_status !== "Pregnant") return false;
          if (focus === "lactating" && r.lactating_status !== "Yes") return false;
          if (focus === "pwd" && r.pwd !== "Yes") return false;
          if (focus === "malnutrition" && (!r.nutrition_status || r.nutrition_status === "Normal Nutritional Status")) return false;
          if (focus === "philhealth" && !r.philhealth_no) return false;
          if (focus === "no_philhealth" && r.philhealth_no) return false;
        }
        if (role === "mswdo") {
          const grp = get("social_group");
          if (grp === "pwd" && r.pwd !== "Yes") return false;
          if (grp === "senior" && Number(r.age) < 60 && !(r.senior_citizen || "").startsWith("Member")) return false;
          if (grp === "solo_parent" && r.solo_parent !== "Yes") return false;
          if (grp === "4ps" && !(Array.isArray(r.assistance_programs) && r.assistance_programs.includes("4Ps"))) return false;
          if (grp === "no_income" && r.monthly_income !== "No Income") return false;
        }
        if (role === "agriculture") {
          const sector = get("sector");
          if (sector && !`${r.sector_membership || ""} ${r.occupation || ""}`.toLowerCase().includes(sector.toLowerCase())) return false;
        }
        if (role === "mdrrmo") {
          const focus = get("disaster_focus");
          const event = get("disaster_event").toLowerCase();
          if (focus === "needs_assistance" && r.disaster_assistance_needed !== "Yes") return false;
          if (focus === "special_evac" && !(Array.isArray(r.special_evacuation) && r.special_evacuation.length > 0)) return false;
          if (focus === "pregnant" && !r.is_pregnant) return false;
          if (focus === "pwd" && r.pwd !== "Yes") return false;
          if (focus === "senior" && Number(r.age) < 60) return false;
          if (focus === "no_evac" && r.evacuation_accessible !== "No") return false;
          if (event && !(Array.isArray(r.service_history) && r.service_history.some(t => String(t.disaster_name || "").toLowerCase().includes(event)))) return false;
        }
        return true;
      });
      renderResidentTable("dept-residents-table", filtered, role);
      setText("report-count", String(filtered.length));
    });
  }

  // =========================
  // MCR Reports (all 10 report types)
  // =========================
  function bindMcrReports() {
    const form = document.getElementById("report-filter-form");
    if (!form) return;
    const run = () => {
      const fd = new FormData(form);
      const get = (k) => (fd.get(k) || "").toString().trim();
      const reportType = get("report_type");
      const barangay = get("barangay").toLowerCase();
      const sex = get("sex");
      const ageGroup = get("age_group");
      const civil = get("civil_status");
      const ver = get("verification_status");
      const flag = get("flag_filter");
      const dFrom = get("date_from");
      const dTo = get("date_to");

      const filtered = currentResidents.filter(r => {
        const age = Number(r.age);
        const ageOk = !ageGroup
          || (ageGroup === "0-17" && !isNaN(age) && age < 18)
          || (ageGroup === "18-30" && !isNaN(age) && age >= 18 && age <= 30)
          || (ageGroup === "31-59" && !isNaN(age) && age >= 31 && age <= 59)
          || (ageGroup === "60+" && !isNaN(age) && age >= 60);
        const regDate = r.registration_date ? String(r.registration_date).slice(0, 10) : "";
        const dateOk = (!dFrom || (regDate && regDate >= dFrom)) && (!dTo || (regDate && regDate <= dTo));
        const flagOk = !flag || (flag === "duplicates" && r.possible_duplicate) || (flag === "solo" && Number(r.household_no || 1) === 1);
        return (!barangay || String(r.barangay || "").toLowerCase().includes(barangay))
          && (!sex || r.sex === sex)
          && (!ver || r.verification === ver)
          && (!civil || r.civil_status === civil)
          && ageOk && dateOk && flagOk;
      });
      setText("report-count", String(filtered.length));
      renderMcrSummary(reportType, filtered);
      renderResidentTable("dept-residents-table", filtered, "mcr");
    };
    form.addEventListener("submit", (e) => { e.preventDefault(); run(); });
    run();
  }

  function renderMcrSummary(reportType, rows) {
    const el = document.getElementById("mcr-report-summary");
    if (!el) return;
    if (!rows.length) { el.innerHTML = '<p class="empty-state">No records match the current filter.</p>'; return; }

    const countBy = (items, keyFn) => {
      const m = new Map();
      items.forEach(item => {
        const k = keyFn(item) || "Unspecified";
        m.set(k, (m.get(k) || 0) + 1);
      });
      return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    };
    const crossTable = (rowLabel, colLabel, keyFn, cols) => {
      const map = new Map();
      rows.forEach(r => {
        const rk = keyFn(r) || "Unspecified";
        if (!map.has(rk)) map.set(rk, {});
        const bucket = map.get(rk);
        const ck = cols(r) || "Unspecified";
        bucket[ck] = (bucket[ck] || 0) + 1;
      });
      const colNames = Array.from(new Set(rows.map(r => cols(r) || "Unspecified"))).sort();
      const body = Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([rk, b]) => {
        const total = colNames.reduce((sum, c) => sum + (b[c] || 0), 0);
        return `<tr><td><strong>${escapeHtml(rk)}</strong></td>${colNames.map(c => `<td>${b[c] || 0}</td>`).join("")}<td><strong>${total}</strong></td></tr>`;
      }).join("");
      return `<div class="report-summary-wrap"><h4>${escapeHtml(reportType)}</h4><table class="data-table"><thead><tr><th>${escapeHtml(rowLabel)}</th>${colNames.map(c => `<th>${escapeHtml(c)}</th>`).join("")}<th>Total</th></tr></thead><tbody>${body}</tbody></table></div>`;
    };

    const ageBucket = (r) => {
      const a = Number(r.age);
      if (isNaN(a)) return "Unknown";
      if (a < 18) return "0–17";
      if (a <= 30) return "18–30";
      if (a <= 59) return "31–59";
      return "60+";
    };
    const simpleTable = (label, pairs) => `<div class="report-summary-wrap"><h4>${escapeHtml(reportType)}</h4><table class="data-table"><thead><tr><th>${escapeHtml(label)}</th><th>Count</th></tr></thead><tbody>${pairs.map(([k, v]) => `<tr><td><strong>${escapeHtml(k)}</strong></td><td>${v}</td></tr>`).join("")}</tbody></table></div>`;

    if (reportType.includes("Barangay and Sex")) {
      el.innerHTML = crossTable("Barangay", "Sex", r => r.barangay, r => r.sex);
    } else if (reportType.includes("Age Group and Sex")) {
      el.innerHTML = crossTable("Age Group", "Sex", ageBucket, r => r.sex);
    } else if (reportType.includes("Civil Status")) {
      el.innerHTML = simpleTable("Civil Status", countBy(rows, r => r.civil_status));
    } else if (reportType.includes("Place of Birth")) {
      el.innerHTML = simpleTable("Place of Birth", countBy(rows, r => r.place_of_birth));
    } else if (reportType.includes("Household Members")) {
      const members = [];
      rows.forEach(r => {
        if (r.is_household_head) members.push("Head (Encoded)");
        else if (r.relationship_to_head) members.push(`${r.relationship_to_head} (Encoded)`);
        (Array.isArray(r.household_members) ? r.household_members : []).forEach(m => members.push(m.relation || "Unspecified"));
      });
      el.innerHTML = simpleTable("Relationship", countBy(members, x => x));
    } else if (reportType.includes("Length of Residency")) {
      el.innerHTML = simpleTable("Residency Classification", countBy(rows, r => r.residency_classification || (Number(r.months_residing || 0) >= 6 || Number(r.years_residing || 0) > 0 ? "6+ Months" : "Unspecified")));
    } else if (reportType.includes("PhilSys")) {
      el.innerHTML = simpleTable("PhilSys National ID", countBy(rows, r => /philsys|ephilid|digital national/i.test(r.gov_id_type || "") ? "PhilSys Presented/Recorded" : "Not PhilSys / None"));
    } else if (reportType.includes("With and Without Government ID")) {
      el.innerHTML = simpleTable("Government ID Status", countBy(rows, r => r.gov_id_type && r.gov_id_type !== "None" ? "With Government ID" : "Without Government ID"));
    } else if (reportType.includes("Verification Status")) {
      el.innerHTML = simpleTable("Verification Status", countBy(rows, r => r.verification));
    } else {
      el.innerHTML = crossTable("Barangay", "Registration Status", r => r.barangay, r => r.registration);
    }
  }

  // =========================
  // Global Delegated Click Actions
  // =========================
  let actionsBound = false;
  function bindGlobalActions(role) {
    if (actionsBound) return;
    actionsBound = true;
    document.addEventListener("click", async (e) => {
      const markBtn = e.target.closest("[data-mark-service]");
      if (markBtn) { await openMarkModal(markBtn.getAttribute("data-mark-service"), currentRole); return; }
      const editBtn = e.target.closest("[data-edit-resident]");
      if (editBtn) { await openResidentEditor(editBtn.getAttribute("data-edit-resident")); return; }
      const verifyBtn = e.target.closest("[data-verify-resident]");
      if (verifyBtn) { openVerifyModal(verifyBtn.getAttribute("data-verify-resident"), "verify"); return; }
      const approveBtn = e.target.closest("[data-approve-resident]");
      if (approveBtn) { await quickApproveResident(approveBtn.getAttribute("data-approve-resident")); return; }
      const regBtn = e.target.closest("[data-reg-resident]");
      if (regBtn) { openVerifyModal(regBtn.getAttribute("data-reg-resident"), "reg"); return; }
      const idCardBtn = e.target.closest("[data-id-card]");
      if (idCardBtn) { await openIdCards(idCardBtn.getAttribute("data-id-card")); return; }
      const detailBtn = e.target.closest("[data-view-detail]");
      if (detailBtn) { await openDetailModal(detailBtn.getAttribute("data-view-detail"), currentRole); return; }
      const hhBtn = e.target.closest("[data-view-household]");
      if (hhBtn) { await openHouseholdDetailModal(hhBtn.getAttribute("data-view-household")); return; }
      const removeHhRow = e.target.closest("[data-remove-hh-row]");
      if (removeHhRow) {
        removeHhRow.closest("[data-household-row]")?.remove();
        document.getElementById("resident-form")?.dispatchEvent(new CustomEvent("hh-sync"));
        return;
      }
      const removePwdRow = e.target.closest("[data-remove-pwd-row]");
      if (removePwdRow) {
        removePwdRow.closest("[data-pwd-row]")?.remove();
      }
    });
  }

  // =========================
  // Role-Scoped Detail Modal
  // =========================
  function detailSection(title, pairs) {
    const visible = pairs.filter(([, v]) => v !== undefined);
    if (!visible.length) return "";
    return `<h4 class="detail-section-title">${escapeHtml(title)}</h4><div class="detail-grid">${visible.map(([k, v]) => `<div class="detail-item"><span>${escapeHtml(k)}</span><strong>${escapeHtml(v === null || v === "" ? "-" : String(v))}</strong></div>`).join("")}</div>`;
  }

  async function openDetailModal(id, role) {
    const modal = document.getElementById("detail-modal");
    const body = document.getElementById("detail-modal-body");
    if (!modal || !body) return;
    modal.classList.remove("hidden");
    document.body.classList.add("modal-open");
    body.innerHTML = '<p class="empty-state">Loading details...</p>';
    const row = currentResidents.find(r => String(r.id) === String(id));
    if (!row) { body.innerHTML = '<p class="empty-state">Resident record not found.</p>'; return; }
    setText("detail-modal-title", row.name);

    try {
      let html = "";
      if (role === "mayor" || role === "mcr") {
        let full = row;
        if (db) {
          try { full = await rpc("get_resident_by_id", { p_id: Number(id) }) || row; } catch (e) { console.warn(e); }
        }
        if (full.possible_duplicate) {
          html += `<div class="duplicate-alert high"><strong>Possible Duplicate Flag:</strong> ${escapeHtml(full.duplicate_flag_reason || "Flagged as possible duplicate entry.")}</div>`;
        }
        html += detailSection("Identity & Registration", [
          ["Municipal ID No.", full.municipal_id_no],
          ["Reference No.", full.registration_reference_no],
          ["Registration Date", fmtDate(full.registration_date)],
          ["Verification Status", full.verification_status],
          ["Registration Status", full.registration_status],
          ["Sex", full.sex],
          ["Date of Birth", fmtDate(full.date_of_birth)],
          ["Age", full.age],
          ["Place of Birth", full.place_of_birth],
          ["Citizenship", full.citizenship],
          ["Religion", full.religion],
          ["Civil Status", full.civil_status],
          ["Contact No.", full.contact_no],
          ["Email", full.email],
          ["Remarks", full.remarks]
        ]);
        html += detailSection("Household & Residency", [
          ["Household ID", full.household_code || "Unlinked"],
          ["Household Size", `${full.household_no || 1}${Number(full.household_no || 1) === 1 ? " (Solo Household)" : ""}`],
          ["Head of Household", full.is_household_head ? "Yes" : "No"],
          ["Relationship to Head", full.relationship_to_head],
          ["Barangay", extractBarangay(full.current_address, full.barangay)],
          ["Current Address", full.current_address],
          ["Permanent Address", full.permanent_address],
          ["Residency Length", `${full.years_residing ?? 0} yr(s), ${full.months_residing ?? 0} mo(s)`],
          ["Residency Classification", full.residency_classification],
          ["Housing Ownership", full.housing_ownership],
          ["Proof of Residency", full.proof_of_residency],
          ["Registered Voter", full.registered_voter]
        ]);
        html += detailSection("Government ID & Accountability", [
          ["Gov ID Type", full.gov_id_type],
          ["Gov ID Number", full.gov_id_number],
          ["Encoded By", full.encoded_by_name],
          ["Verified By", full.verified_by_name ? `${full.verified_by_name} (${fmtDate(full.verification_date)})` : "-"],
          ["Approved By", full.approved_by_name ? `${full.approved_by_name} (${fmtDate(full.approved_at)})` : "-"],
          ["Released By", full.released_by_name ? `${full.released_by_name} (${fmtDate(full.released_at)})` : "-"]
        ]);
        if (role === "mayor") {
          html += detailSection("Health, Social & Disaster (Super Admin View)", [
            ["Blood Type", full.blood_type],
            ["PhilHealth", full.philhealth_no ? `${full.philhealth_no} (${full.philhealth_category || "-"})` : "None"],
            ["PWD", full.pwd],
            ["Disability Types", fmtArr(full.disability_types)],
            ["Senior Citizen", full.senior_citizen],
            ["Solo Parent", full.solo_parent],
            ["Assistance Programs", fmtArr(full.assistance_programs)],
            ["Employment / Occupation", [full.employment_status, full.occupation].filter(Boolean).join(" / ") || "-"],
            ["Monthly Income", full.monthly_income],
            ["Pregnancy Status", full.pregnancy_status],
            ["Lactating Status", full.lactating_status],
            ["Nutrition / BMI", [full.nutrition_status, full.bmi ? `BMI ${full.bmi}` : ""].filter(Boolean).join(" · ") || "-"],
            ["Disaster Asst. Needed", full.disaster_assistance_needed],
            ["Special Evacuation", fmtArr(full.special_evacuation)],
            ["Emergency Contact", [full.emergency_contact_name, full.emergency_contact_no].filter(Boolean).join(" · ") || "-"]
          ]);
        }
        // Uploaded verification documents (read-only signed URLs)
        const docLinks = [];
        if (db) {
          for (const [field, label] of [["photo_path", "Resident Photo"], ["proof_of_residency_path", "Proof of Residency"], ["government_id_path", "Government ID"], ["signature_path", "Signature"]]) {
            if (!full[field]) continue;
            try {
              const { data: signed } = await db.storage.from("resident-documents").createSignedUrl(full[field], 3600);
              if (signed?.signedUrl) {
                docLinks.push(`<a class="button button-muted" href="${escapeHtml(signed.signedUrl)}" target="_blank" rel="noopener">View ${escapeHtml(label)}</a>`);
              }
            } catch {}
          }
        }
        if (docLinks.length) {
          html += `<h4 class="detail-section-title">Uploaded Documents</h4><div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">${docLinks.join("")}</div>`;
        }
        if (Array.isArray(full.household_members) && full.household_members.length) {
          html += `<h4 class="detail-section-title">Listed Household Members</h4><table class="data-table"><thead><tr><th>Name</th><th>Relationship</th><th>Age</th><th>Sex</th></tr></thead><tbody>${full.household_members.map(m => `<tr><td>${escapeHtml(m.full_name)}</td><td>${escapeHtml(m.relation || "-")}</td><td>${escapeHtml(m.age ?? "-")}</td><td>${escapeHtml(m.sex || "-")}</td></tr>`).join("")}</tbody></table>`;
        }
        if (full.household_id) {
          html += `<div style="margin-top:14px"><button type="button" class="button button-muted" data-view-household="${full.household_id}">Open Full Household Group (${escapeHtml(full.household_code || "HH")})</button></div>`;
        }
      } else if (role === "mho") {
        html += detailSection("Resident Identity (Health Office)", [
          ["Municipal ID No.", row.municipal_id_no],
          ["Barangay", row.barangay],
          ["Address", row.current_address],
          ["Sex / Age", `${row.sex} / ${row.age}`],
          ["Date of Birth", fmtDate(row.date_of_birth)],
          ["Contact No.", row.contact_no],
          ["Household", `${row.household_code || "-"} (${row.household_no || 1} member(s))`]
        ]);
        html += detailSection("Health, PhilHealth & Disability", [
          ["Blood Type", row.blood_type],
          ["PhilHealth No.", row.philhealth_no || "None"],
          ["PhilHealth Category", row.philhealth_category],
          ["PWD", row.pwd],
          ["PWD ID No.", row.pwd_id_no],
          ["PWD Member Name(s)", row.pwd_member_name],
          ["Disability Types", fmtArr(row.disability_types)],
          ["Functional Difficulty", row.functional_difficulty],
          ["Senior Citizen", row.senior_citizen]
        ]);
        if (row.sex !== "Male") {
          html += detailSection("Maternal Health", [
            ["Pregnancy Status", row.pregnancy_status],
            ["Pregnancy Age", row.pregnancy_age],
            ["Pregnancy Category", row.pregnancy_category],
            ["Lactating Status", row.lactating_status],
            ["LMP", fmtDate(row.lmp)],
            ["EDC", fmtDate(row.edc)],
            ["Prenatal Checkups", row.prenatal_checkups]
          ]);
        }
        html += detailSection("Nutrition & Emergency Contact", [
          ["Nutrition Status", row.nutrition_status],
          ["Height (cm)", row.height_cm],
          ["Weight (kg)", row.weight_kg],
          ["BMI", row.bmi],
          ["Emergency Contact", row.emergency_contact_name],
          ["Relationship", row.emergency_contact_relation],
          ["Emergency No.", row.emergency_contact_no]
        ]);
        html += renderServiceHistoryHtml(row.service_history, row.service_declarations);
      } else if (role === "mswdo") {
        html += detailSection("Resident Identity (MSWDO)", [
          ["Municipal ID No.", row.municipal_id_no],
          ["Barangay", row.barangay],
          ["Address", row.current_address],
          ["Sex / Age", `${row.sex} / ${row.age}`],
          ["Civil Status", row.civil_status],
          ["Contact No.", row.contact_no],
          ["Household", `${row.household_code || "-"} (${row.household_no || 1} member(s))`]
        ]);
        html += detailSection("Social Welfare & Protection", [
          ["PhilHealth", row.philhealth_no ? `${row.philhealth_no} (${row.philhealth_category || "-"})` : "None"],
          ["PWD", row.pwd], ["PWD ID No.", row.pwd_id_no], ["Disability Types", fmtArr(row.disability_types)],
          ["Senior Citizen", row.senior_citizen], ["Senior ID No.", row.senior_id_no], ["Senior Pension Source", fmtArr(row.senior_pension_source)],
          ["Solo Parent", row.solo_parent], ["Solo Parent Reg.", row.solo_parent_registered], ["Solo Parent ID No.", row.solo_parent_id_no],
          ["Assistance Programs", fmtArr(row.assistance_programs)]
        ]);
        html += detailSection("Education & Livelihood Support", [
          ["Educational Attainment", row.educational_attainment], ["Enrollment", row.enrolled],
          ["Grade / Year", row.grade_year_level], ["School", row.school_name], ["School Type", row.school_type],
          ["Employment Status", row.employment_status], ["Monthly Income", row.monthly_income],
          ["Financial Support Source", fmtArr(row.financial_support_source)]
        ]);
        html += renderServiceHistoryHtml(row.service_history, row.service_declarations);
      } else if (role === "agriculture") {
        html += detailSection("Resident Identity (Agriculture Office)", [
          ["Municipal ID No.", row.municipal_id_no],
          ["Barangay", row.barangay],
          ["Address", row.current_address],
          ["Sex / Age", `${row.sex} / ${row.age}`],
          ["Contact No.", row.contact_no],
          ["Household", `${row.household_code || "-"} (${row.household_no || 1} member(s))`]
        ]);
        html += detailSection("Agriculture, Sector & Livelihood", [
          ["Sector Membership", row.sector_membership],
          ["Organization", row.organization_name],
          ["Organization Type", row.organization_type],
          ["Employment Status", row.employment_status],
          ["Primary Occupation", row.occupation],
          ["Place of Work / Farm", row.workplace],
          ["Monthly Income", row.monthly_income],
          ["Financial Support Source", fmtArr(row.financial_support_source)]
        ]);
        html += renderServiceHistoryHtml(row.service_history, row.service_declarations);
      } else if (role === "mdrrmo") {
        html += detailSection("Resident Identity (MDRRMO)", [
          ["Municipal ID No.", row.municipal_id_no],
          ["Barangay", row.barangay],
          ["Address", row.current_address],
          ["Sex / Age", `${row.sex} / ${row.age}`],
          ["Contact No.", row.contact_no],
          ["Household", `${row.household_code || "-"} (${row.household_no || 1} member(s))`]
        ]);
        html += detailSection("Disaster & Vulnerability", [
          ["Needs Disaster Assistance", row.disaster_assistance_needed],
          ["Evacuation Center Accessible", row.evacuation_accessible],
          ["Assistance Needed", fmtArr(row.disaster_assistance)],
          ["Special Evacuation Need", fmtArr(row.special_evacuation)],
          ["Pregnant Woman Flag", row.is_pregnant ? "Yes" : "No"],
          ["PWD", row.pwd],
          ["Senior Citizen", row.senior_citizen],
          ["Functional Difficulty", row.functional_difficulty]
        ]);
        html += detailSection("Emergency Contact & Housing Safety", [
          ["Emergency Contact", row.emergency_contact_name],
          ["Relationship", row.emergency_contact_relation],
          ["Contact Number", row.emergency_contact_no],
          ["Outer Wall Material", row.wall_material],
          ["Roof Material", row.roof_material],
          ["Floor Material", row.floor_material],
          ["Cooking Fuel", row.cooking_fuel],
          ["Drinking Water Source", row.water_source]
        ]);
        html += renderServiceHistoryHtml(row.service_history, row.service_declarations);
      }
      body.innerHTML = html || '<p class="empty-state">No details available.</p>';
    } catch (err) {
      body.innerHTML = `<p class="empty-state">Failed to load details: ${escapeHtml(err.message || err)}</p>`;
    }
  }

  function renderServiceHistoryHtml(history, decls) {
    let h = "";
    if (Array.isArray(decls) && decls.length) {
      h += `<h4 class="detail-section-title">Declared Prior History (Form 21-A)</h4><table class="data-table"><thead><tr><th>Service</th><th>Received</th><th>Date Last Received</th><th>Source</th></tr></thead><tbody>${decls.map(d => `<tr><td>${escapeHtml(serviceName(d.service_code))}</td><td>${d.received ? "Yes" : "No"}</td><td>${escapeHtml(fmtDate(d.date_last_received))}</td><td>${escapeHtml(d.office_source || "-")}</td></tr>`).join("")}</tbody></table>`;
    }
    if (Array.isArray(history) && history.length) {
      h += `<h4 class="detail-section-title">Service Transactions</h4><table class="data-table"><thead><tr><th>Service</th><th>Status</th><th>Date</th><th>Details / Remarks</th></tr></thead><tbody>${history.map(t => `<tr><td>${escapeHtml(serviceName(t.service_code))}</td><td>${escapeHtml(t.status)}</td><td>${escapeHtml(fmtDate(t.service_date))}</td><td>${escapeHtml([t.medicine_name, t.deceased_relative_name, t.animal_description, t.season, t.disaster_name, t.remarks].filter(Boolean).join(" · ") || "-")}</td></tr>`).join("")}</tbody></table>`;
    }
    return h;
  }

  window.closeDetailModal = function () {
    document.getElementById("detail-modal")?.classList.add("hidden");
    document.body.classList.remove("modal-open");
  };

  // =========================
  // Household Browser & Group Modal
  // =========================
  function bindHouseholdBrowser() {
    document.getElementById("open-households-browser")?.addEventListener("click", async () => {
      document.getElementById("household-modal")?.classList.remove("hidden");
      document.body.classList.add("modal-open");
      await runHouseholdBrowserSearch("");
    });
    document.getElementById("household-browser-search-btn")?.addEventListener("click", async () => {
      const q = document.getElementById("household-browser-query")?.value || "";
      await runHouseholdBrowserSearch(q);
    });
  }

  async function runHouseholdBrowserSearch(query) {
    const body = document.getElementById("household-modal-body");
    if (!body) return;
    body.innerHTML = '<p class="empty-state">Searching households...</p>';
    try {
      const rows = await rpc("search_households", { p_query: query });
      if (!rows.length) { body.innerHTML = '<p class="empty-state">No households found.</p>'; return; }
      body.innerHTML = `<table class="data-table"><thead><tr><th>Household ID</th><th>Head of Household</th><th>Barangay / Address</th><th>Members</th><th>Type</th><th>Action</th></tr></thead><tbody>${rows.map(h => `<tr>
        <td><strong>${escapeHtml(h.household_code)}</strong></td>
        <td>${escapeHtml(h.head_name)}</td>
        <td>${escapeHtml(h.barangay || extractBarangay(h.address))} <div class="muted">${escapeHtml(h.address || "-")}</div></td>
        <td>${Number(h.member_count || 1)}</td>
        <td>${h.is_solo || Number(h.member_count || 1) <= 1 ? '<span class="badge solo">Solo Household</span>' : '<span class="badge info">Family Group</span>'}</td>
        <td><button type="button" class="button button-muted" data-view-household="${h.id}">View Group</button></td>
      </tr>`).join("")}</tbody></table>`;
    } catch (e) {
      body.innerHTML = `<p class="empty-state">Household search failed: ${escapeHtml(e.message || e)}</p>`;
    }
  }

  async function openHouseholdDetailModal(householdId) {
    const modal = document.getElementById("household-modal");
    const body = document.getElementById("household-modal-body");
    if (!modal || !body) return;
    modal.classList.remove("hidden");
    document.body.classList.add("modal-open");
    body.innerHTML = '<p class="empty-state">Loading household group...</p>';
    try {
      const raw = await rpc("get_household_by_id", { p_household_id: Number(householdId) });
      const hh = Array.isArray(raw) ? raw[0] : raw;
      if (!hh) throw new Error("Household not found.");
      const residents = Array.isArray(hh.residents) ? hh.residents : [];
      const others = Array.isArray(hh.other_members) ? hh.other_members : [];
      const total = Number(hh.total_member_count || (residents.length + others.length) || 1);
      const isSolo = !!hh.is_solo || total <= 1;
      setText("household-modal-title", `Household ${hh.household_code}`);
      body.innerHTML = `
        <div class="detail-grid">
          <div class="detail-item"><span>Household ID</span><strong>${escapeHtml(hh.household_code)}</strong></div>
          <div class="detail-item"><span>Household Type</span><strong>${isSolo ? "Solo Household (Only 1 Member)" : `Family Household (${total} Members)`}</strong></div>
          <div class="detail-item"><span>Head of Household</span><strong>${escapeHtml(hh.head_name)}</strong></div>
          <div class="detail-item"><span>Barangay / Address</span><strong>${escapeHtml(hh.barangay || "-")} — ${escapeHtml(hh.address || "-")}</strong></div>
        </div>
        <h4 class="detail-section-title">Encoded Residents (${residents.length})</h4>
        ${residents.length ? `<table class="data-table"><thead><tr><th>Name</th><th>Municipal ID</th><th>Relationship</th><th>Role</th><th>Age / Sex</th><th>Status</th></tr></thead><tbody>${residents.map(r => `<tr>
          <td><strong>${escapeHtml(r.name)}</strong></td>
          <td>${escapeHtml(r.municipal_id_no || "-")}</td>
          <td>${escapeHtml(r.relationship_to_head || "-")}</td>
          <td>${r.is_household_head ? '<span class="badge approved">Head</span>' : '<span class="muted">Member</span>'}</td>
          <td>${escapeHtml(r.age ?? "-")} / ${escapeHtml(r.sex || "-")}</td>
          <td>${verBadge(r.verification_status)}</td>
        </tr>`).join("")}</tbody></table>` : '<p class="empty-state">No encoded residents linked yet.</p>'}
        <h4 class="detail-section-title">Unencoded Household Members (${others.length})</h4>
        ${others.length ? `<p class="subtle" style="margin:0 0 8px">These members were listed but do not have a full resident record yet. Click <strong>Encode</strong> to open the registration form with their details pre-filled.</p><table class="data-table"><thead><tr><th>Full Name</th><th>Relationship</th><th>Date of Birth</th><th>Age</th><th>Sex</th><th>Action</th></tr></thead><tbody>${others.map((m, idx) => `<tr>
          <td>${escapeHtml(m.full_name)}</td><td>${escapeHtml(m.relation || "-")}</td><td>${escapeHtml(fmtDate(m.date_of_birth))}</td><td>${escapeHtml(m.age ?? "-")}</td><td>${escapeHtml(m.sex || "-")}</td>
          <td><button type="button" class="button button-primary" data-encode-hh-member="${idx}" style="padding:4px 10px;font-size:0.78rem">Encode</button></td>
        </tr>`).join("")}</tbody></table>` : `<p class="empty-state">${isSolo ? "Solo resident - no other family members." : "No additional unencoded members. All listed members are encoded."}</p>`}
      `;
      body.querySelectorAll('[data-encode-hh-member]').forEach(btn => {
        btn.addEventListener('click', () => {
          const m = others[Number(btn.getAttribute('data-encode-hh-member'))];
          if (!m) return;
          openResidentFormForHouseholdMember(hh, m);
        });
      });;
    } catch (e) {
      body.innerHTML = `<p class="empty-state">Could not load household: ${escapeHtml(e.message || e)}</p>`;
    }
  }

  window.closeHouseholdModal = function () {
    document.getElementById("household-modal")?.classList.add("hidden");
    document.body.classList.remove("modal-open");
  };

  // =========================
  // Verify / Approve / Status Modal (Mayor & MCR)
  // =========================
  function openVerifyModal(id, mode) {
    const modal = document.getElementById("verify-modal");
    const row = currentResidents.find(r => String(r.id) === String(id));
    if (!modal) return;
    document.getElementById("verify-resident-id").value = id;
    document.getElementById("verify-mode").value = mode;
    document.getElementById("verify-remarks").value = row?.remarks || "";
    const isReg = mode === "reg";
    showEl("verify-status-wrap", !isReg);
    showEl("reg-status-wrap", isReg);
    setText("verify-modal-title", `${isReg ? "Update Registration Status" : "Verify Resident"} — ${row?.name || "#" + id}`);
    if (!isReg) document.getElementById("verify-status-select").value = row?.verification || "Verified";
    else document.getElementById("reg-status-select").value = row?.registration || "Approved";
    modal.classList.remove("hidden");
    document.body.classList.add("modal-open");
  }
  window.closeVerifyModal = function () {
    document.getElementById("verify-modal")?.classList.add("hidden");
    document.body.classList.remove("modal-open");
  };
  function bindVerifyModal() {
    const form = document.getElementById("verify-form");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = Number(document.getElementById("verify-resident-id").value);
      const mode = document.getElementById("verify-mode").value;
      const remarks = document.getElementById("verify-remarks").value.trim();
      const btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      try {
        if (mode === "reg") {
          const st = document.getElementById("reg-status-select").value;
          await rpc("update_resident_registration_status", { p_resident_id: id, p_registration_status: st, p_remarks: remarks || null });
        } else {
          const st = document.getElementById("verify-status-select").value;
          await rpc("verify_resident_record", { p_resident_id: id, p_verification_status: st, p_remarks: remarks || null });
        }
        window.closeVerifyModal();
        showStatus("mayor-status", "Status updated successfully.", "success");
        showStatus("dept-status", "Verification updated successfully.", "success");
        if (page === "mayor") await loadMayorResidents();
        else await initDeptDashboard(getSession(), currentRole);
      } catch (err) {
        alert("Update failed: " + (err.message || err));
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }
  async function quickApproveResident(id) {
    try {
      await rpc("approve_resident_record", { p_resident_id: Number(id), p_remarks: null });
      showStatus("dept-status", "Resident record approved.", "success");
      await initDeptDashboard(getSession(), currentRole);
    } catch (err) {
      alert("Approval failed: " + (err.message || err));
    }
  }

  // =========================
  // Mark Assistance Modal (wired to Supabase for ALL departments + Mayor Super Admin)
  // =========================
  function syncMarkModalFields() {
    const code = document.getElementById("mark-service-code")?.value || "";
    showEl("mark-medicine-wrap", ["lingap_masa_medicine", "aics_medical"].includes(code));
    showEl("mark-relative-wrap", code === "lgu_burial");
    showEl("mark-animal-wrap", code === "turok_alaga");
    showEl("mark-season-wrap", code === "seeds_fertilizer");
    showEl("mark-disaster-wrap", code === "relief_goods");
    const ov = document.getElementById("mark-is-override");
    showEl("mark-override-reason-wrap", !!ov?.checked);
  }
  async function openMarkModal(residentId, role) {
    const modal = document.getElementById("mark-modal");
    if (!modal) return;
    const row = currentResidents.find(r => String(r.id) === String(residentId));
    document.getElementById("mark-resident-id").value = residentId;
    setText("mark-modal-title", `Mark Assistance — ${row?.name || "#" + residentId}`);
    const dateEl = document.getElementById("mark-service-date");
    if (dateEl && !dateEl.value) dateEl.value = new Date().toISOString().slice(0, 10);
    const select = document.getElementById("mark-service-code");
    if (select) {
      select.innerHTML = ALL_SERVICES.filter(s => role === "mayor" || s.office === role)
        .map(s => `<option value="${s.code}">${escapeHtml(s.name)}${role === "mayor" ? ` (${s.office.toUpperCase()})` : ""}</option>`).join("");
    }
    syncMarkModalFields();
    modal.classList.remove("hidden");
    document.body.classList.add("modal-open");
    await checkMarkEligibility();
  }
  async function checkMarkEligibility() {
    const residentId = document.getElementById("mark-resident-id")?.value;
    const code = document.getElementById("mark-service-code")?.value;
    if (!db || !residentId || !code) return;
    try {
      const res = await rpc("check_service_eligibility", { p_resident_id: Number(residentId), p_service_code: code });
      if (!res) return;
      const msg = `${res.eligible ? "Eligible" : "Not Yet Eligible"} · Times received: ${res.times_received || 0}${res.last_received ? ` · Last: ${res.last_received}` : ""}${res.next_eligible_date ? ` · Next eligible: ${res.next_eligible_date}` : ""}${res.reason ? ` · Note: ${res.reason}` : ""}`;
      showStatus("mark-eligibility-banner", msg, res.eligible ? "success" : "warning");
    } catch {
      showStatus("mark-eligibility-banner", "", "info");
    }
  }
  window.closeMarkModal = function () {
    document.getElementById("mark-modal")?.classList.add("hidden");
    document.body.classList.remove("modal-open");
  };
  function bindMarkModal(role) {
    const form = document.getElementById("mark-form");
    if (!form) return;
    document.getElementById("mark-service-code")?.addEventListener("change", () => {
      syncMarkModalFields();
      checkMarkEligibility();
    });
    document.getElementById("mark-is-override")?.addEventListener("change", syncMarkModalFields);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const get = (k) => (fd.get(k) || "").toString().trim();
      const btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      try {
        const isOverride = !!document.getElementById("mark-is-override")?.checked;
        const payload = {
          resident_id: Number(get("resident_id")),
          service_code: get("service_code"),
          status: get("status") || "received",
          service_date: get("service_date") || new Date().toISOString().slice(0, 10),
          medicine_name: get("medicine_name") || null,
          deceased_relative_name: get("deceased_relative_name") || null,
          animal_description: get("animal_description") || null,
          season: get("season") || null,
          disaster_name: get("disaster_name") || null,
          remarks: get("remarks") || null,
          is_override: role === "mayor" ? isOverride : false,
          override_reason: isOverride ? (get("override_reason") || null) : null
        };
        await rpc("record_service_transaction", { p_payload: payload });
        form.reset();
        window.closeMarkModal();
        showStatus("mayor-status", "Assistance transaction saved and audited.", "success");
        showStatus("dept-status", "Assistance transaction saved and audited.", "success");
        if (role === "mayor") await loadMayorResidents();
        else await initDeptDashboard(getSession(), role);
      } catch (err) {
        alert("Could not save assistance record: " + (err.message || err));
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  // =========================
  // Audit Log Modal (Mayor Super Admin)
  // =========================
  async function openAuditModal() {
    const modal = document.getElementById("audit-modal");
    const body = document.getElementById("audit-modal-body");
    if (!modal || !body) return;
    modal.classList.remove("hidden");
    document.body.classList.add("modal-open");
    body.innerHTML = '<p class="empty-state">Loading audit log...</p>';
    try {
      const rows = await rpc("get_audit_log", { p_limit: 100 });
      if (!Array.isArray(rows) || !rows.length) {
        body.innerHTML = '<p class="empty-state">No audit log entries yet.</p>';
        return;
      }
      body.innerHTML = `<table class="data-table"><thead><tr><th>Date/Time</th><th>Actor</th><th>Action</th><th>Table / ID</th><th>Reason / Notes</th></tr></thead><tbody>${rows.map(a => `<tr>
        <td>${escapeHtml(String(a.created_at || "").replace("T", " ").slice(0, 19))}</td>
        <td>${escapeHtml(a.actor_email || "-")}<div class="muted">${escapeHtml(a.actor_role || "")}</div></td>
        <td><span class="badge ${String(a.action || "").includes("DUPLICATE") ? "duplicate" : "info"}">${escapeHtml(a.action)}</span></td>
        <td>${escapeHtml(a.table_name)} #${escapeHtml(a.record_id || "-")}</td>
        <td>${escapeHtml(a.reason || "-")}</td>
      </tr>`).join("")}</tbody></table>`;
    } catch (e) {
      body.innerHTML = `<p class="empty-state">Could not load audit log: ${escapeHtml(e.message || e)}</p>`;
    }
  }
  window.closeAuditModal = function () {
    document.getElementById("audit-modal")?.classList.add("hidden");
    document.body.classList.remove("modal-open");
  };

  // =========================
  // Camera Capture (Web-first priority over file upload)
  // =========================
  function stopCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach(t => t.stop());
      cameraStream = null;
    }
    const video = document.getElementById("camera-video");
    if (video) video.srcObject = null;
    showEl("camera-container", false);
  }
  async function startCamera() {
    const status = document.getElementById("camera-status");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (status) status.textContent = "Live camera is not supported in this browser (requires HTTPS or localhost). Use the upload option below instead.";
      return;
    }
    stopCamera();
    if (status) status.textContent = "Opening camera...";
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: cameraFacing, width: { ideal: 640 }, height: { ideal: 640 } },
        audio: false
      });
      const video = document.getElementById("camera-video");
      if (video) {
        video.srcObject = cameraStream;
        await video.play();
      }
      showEl("camera-container", true);
      if (status) status.textContent = "Center the resident's face inside the oval guide, then click Capture Photo.";
    } catch (err) {
      console.warn("Camera error:", err);
      if (status) status.textContent = `Camera unavailable (${err.message || "permission denied"}). Allow camera permission or use the upload field below.`;
    }
  }
  function capturePhotoFromCamera() {
    const video = document.getElementById("camera-video");
    const canvas = document.getElementById("camera-canvas");
    const preview = document.getElementById("photo-preview");
    const badge = document.getElementById("photo-source-badge");
    const startBtn = document.getElementById("start-camera-btn");
    const clearBtn = document.getElementById("clear-photo-btn");
    if (!video || !canvas || !video.videoWidth) return;
    const size = Math.min(video.videoWidth, video.videoHeight);
    const sx = (video.videoWidth - size) / 2;
    const sy = (video.videoHeight - size) / 2;
    canvas.width = 600;
    canvas.height = 600;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, sx, sy, size, size, 0, 0, 600, 600);
    canvas.toBlob((blob) => {
      if (!blob) return;
      capturedPhotoFile = new File([blob], `camera-photo-${Date.now()}.jpg`, { type: "image/jpeg" });
      const fileInput = document.getElementById("resident_photo_file");
      if (fileInput) fileInput.value = "";
      if (preview) { preview.src = canvas.toDataURL("image/jpeg", 0.9); preview.style.display = "block"; }
      if (badge) { badge.textContent = "Photo captured from live camera (ready to save)."; badge.style.display = "block"; }
      if (startBtn) startBtn.textContent = "Retake Photo with Camera";
      if (clearBtn) clearBtn.style.display = "";
      const status = document.getElementById("camera-status");
      if (status) status.textContent = "";
      stopCamera();
    }, "image/jpeg", 0.9);
  }
  function clearPhotoSelection() {
    capturedPhotoFile = null;
    const fileInput = document.getElementById("resident_photo_file");
    if (fileInput) fileInput.value = "";
    const preview = document.getElementById("photo-preview");
    if (preview) { preview.style.display = "none"; preview.src = ""; }
    const badge = document.getElementById("photo-source-badge");
    if (badge) { badge.style.display = "none"; badge.textContent = ""; }
    const startBtn = document.getElementById("start-camera-btn");
    if (startBtn) startBtn.textContent = "Take Photo with Camera";
    showEl("clear-photo-btn", false);
    stopCamera();
  }

  // =========================
  // Household Member Card Builder
  // =========================
  window.addHouseholdRow = function (memberData = null) {
    const wrap = document.getElementById("household-members");
    if (!wrap) return;
    const idx = wrap.querySelectorAll("[data-household-row]").length + 1;
    const div = document.createElement("div");
    div.className = "household-member-card";
    div.setAttribute("data-household-row", "");
    div.innerHTML = `
      <div class="household-member-card-head">
        <span>Household Member #${idx}</span>
        <button type="button" class="button button-muted" data-remove-hh-row style="padding:4px 10px;font-size:0.78rem">Remove</button>
      </div>
      <div class="field-grid">
        <div class="field field-full"><label>Copy basic information from a listed household member (optional)</label><select name="hh_existing_member"><option value="">Select an existing household member</option>${householdMemberLookup.map((m, i) => `<option value="${i}">${escapeHtml(m.full_name)}${m.age !== null && m.age !== undefined && m.age !== "" ? ` · Age ${escapeHtml(m.age)}` : ""}</option>`).join("")}</select><p class="subtle">Copies the saved name and birth details. Relationship to the applicant stays editable.</p></div>
        <div class="field"><label>Full Name</label><input name="hh_name" type="text" value="${escapeHtml(memberData?.full_name || "")}"></div>
        <div class="field"><label>Relationship to Applicant</label>
          <select name="hh_relation">
            <option value="">Select</option><option>Spouse</option><option>Son</option><option>Daughter</option><option>Father</option><option>Mother</option><option>Brother</option><option>Sister</option><option>Grandfather</option><option>Grandmother</option><option>Grandson</option><option>Granddaughter</option><option>Uncle</option><option>Aunt</option><option>Nephew</option><option>Niece</option><option>Cousin</option><option>Guardian</option><option>Other Relative</option><option>Non-Relative</option>
          </select>
        </div>
        <div class="field"><label>Date of Birth</label><input name="hh_dob" type="date" class="hh-dob" value="${escapeHtml(memberData?.date_of_birth || "")}"></div>
        <div class="field"><label>Age</label><input name="hh_age" type="number" min="0" class="hh-age" readonly value="${escapeHtml(memberData?.age ?? "")}"></div>
        <div class="field"><label>Sex</label><select name="hh_sex"><option value="">Select</option><option>Male</option><option>Female</option><option>LGBTQIA+</option></select></div>
      </div>`;
    if (memberData?.relation) div.querySelector('[name="hh_relation"]').value = memberData.relation;
    if (memberData?.sex) div.querySelector('[name="hh_sex"]').value = memberData.sex;
    div.querySelector('[name="hh_existing_member"]')?.addEventListener("change", (e) => {
      const source = householdMemberLookup[Number(e.target.value)];
      if (!source) return;
      div.querySelector('[name="hh_name"]').value = source.full_name || "";
      div.querySelector('[name="hh_dob"]').value = source.date_of_birth || "";
      div.querySelector('[name="hh_age"]').value = source.date_of_birth ? ageFromDob(source.date_of_birth) : (source.age ?? "");
      div.querySelector('[name="hh_sex"]').value = source.sex || "";
    });
    wrap.appendChild(div);
  };

  async function loadHouseholdMemberLookup(householdId, excludeResidentId = null) {
    if (!householdId) { householdMemberLookup = []; return; }
    const raw = await rpc("get_household_by_id", { p_household_id: Number(householdId) });
    const household = Array.isArray(raw) ? raw[0] : raw;
    const encoded = (household?.residents || [])
      .filter(r => String(r.id) !== String(excludeResidentId || ""))
      .map(r => ({ full_name: r.full_name || r.name || "", date_of_birth: r.date_of_birth || "", age: r.age, sex: r.sex, is_encoded: true }));
    const unencoded = (household?.other_members || [])
      .map(m => ({ full_name: m.full_name || "", date_of_birth: m.date_of_birth || "", age: m.age, sex: m.sex, is_encoded: false }));
    const seen = [];
    householdMemberLookup = [...encoded, ...unencoded].filter(m => {
      const key = householdNameKey(m.full_name);
      if (!key || seen.some(name => householdNamesMatch(name, m.full_name))) return false;
      seen.push(m.full_name);
      return true;
    });
    document.querySelectorAll('[data-household-row] select[name="hh_existing_member"]').forEach(select => {
      const previous = select.value;
      select.innerHTML = `<option value="">Select an existing household member</option>${householdMemberLookup.map((m, i) => `<option value="${i}">${escapeHtml(m.full_name)}${m.age !== null && m.age !== undefined && m.age !== "" ? ` · Age ${escapeHtml(m.age)}` : ""}</option>`).join("")}`;
      if (previous && Number(previous) < householdMemberLookup.length) select.value = previous;
    });
    return Number(household?.total_member_count || (encoded.length + unencoded.length) || 1);
  }

  function addPwdRow(data = null) {
    const wrap = document.getElementById("pwd-members-list");
    if (!wrap) return;
    const div = document.createElement("div");
    div.className = "field-grid";
    div.setAttribute("data-pwd-row", "");
    div.style.marginTop = "8px";
    div.innerHTML = `
      <div class="field"><label>Name of PWD Household Member</label><input name="pwd_member_name_entry" type="text" value="${escapeHtml(data?.name || "")}"></div>
      <div class="field"><label>PWD ID Number (if registered)</label><input name="pwd_id_no_entry" type="text" value="${escapeHtml(data?.id || "")}"></div>
      <div class="field"><label>PWD Registration Status</label>
        <div style="display:flex;gap:6px;align-items:center">
          <select name="pwd_registration_entry"><option value="">Select</option><option>Registered PWD</option><option>Not Yet Registered</option></select>
          <button type="button" class="button button-muted" data-remove-pwd-row style="padding:8px 10px">Remove</button>
        </div>
      </div>`;
    if (data?.registration) div.querySelector('[name="pwd_registration_entry"]').value = data.registration;
    wrap.appendChild(div);
  }

  // =========================
  // Resident Encoding Form (Mayor Super Admin)
  // =========================
  function bindResidentForm() {
    const form = document.getElementById("resident-form");
    if (!form) return;
    let currentStep = 1;
    const totalSteps = 6;
    const stepEls = () => Array.from(form.querySelectorAll("[data-form-step]"));
    const pills = () => Array.from(document.querySelectorAll("[data-step-pill]"));
    const q = (name) => form.elements.namedItem(name);
    const get = (name) => { const el = q(name); return el ? (el.value || "").toString() : ""; };
    const setVal = (name, v) => { const el = q(name); if (el && String(el.value) !== String(v)) el.value = v; };
    const clearNames = (names) => names.forEach(n => form.querySelectorAll(`[name="${n}"]`).forEach(el => {
      if (el.type === "checkbox" || el.type === "radio") el.checked = false;
      else el.value = "";
    }));

    function showStep(n) {
      currentStep = Math.max(1, Math.min(totalSteps, n));
      if (currentStep !== 6) stopCamera();
      stepEls().forEach(el => el.classList.toggle("active", Number(el.dataset.formStep) === currentStep));
      pills().forEach(p => {
        const s = Number(p.dataset.stepPill);
        p.classList.toggle("active", s === currentStep);
        p.classList.toggle("done", s < currentStep);
      });
      const prev = document.getElementById("wizard-prev");
      const next = document.getElementById("wizard-next");
      const submit = document.getElementById("wizard-submit");
      if (prev) prev.style.display = currentStep === 1 ? "none" : "";
      if (next) next.style.display = currentStep === totalSteps ? "none" : "";
      if (submit) submit.style.display = currentStep === totalSteps ? "" : "none";
      const modal = document.querySelector("#resident-modal .admin-request-modal-content");
      if (modal) modal.scrollTop = 0;
    }

    function validateStep(n) {
      const step = form.querySelector(`[data-form-step="${n}"]`);
      if (!step) return true;
      const required = Array.from(step.querySelectorAll("[required]")).filter(el => el.offsetParent !== null);
      for (const el of required) {
        if (!el.value) { el.focus(); el.reportValidity(); return false; }
      }
      if (n === 1) {
        const hasHigh = latestDupMatches.some(m => m.severity === "high");
        const ack = !!document.getElementById("allow-duplicate-checkbox")?.checked;
        if (hasHigh && !ack) {
          document.getElementById("duplicate-warning-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
          showStatus("resident-form-status", "Possible duplicate detected. Review the matching record(s) and check the confirmation box if this is a different resident.", "warning");
          return false;
        }
      }
      return true;
    }

    function resetFreshForm(presetHousehold = null) {
      form.reset();
      householdMemberLookup = [];
      selectedHouseholdExistingCount = null;
      clearPhotoSelection();
      const hft = document.getElementById("height_ft"); if (hft) hft.value = "";
      const sameAddr = document.getElementById("same-as-current-address"); if (sameAddr) sameAddr.checked = false;
      latestDupMatches = [];
      showEl("duplicate-warning-box", false);
      showEl("duplicate-confirm-wrap", false);
      const idEl = document.getElementById("resident_id");
      if (idEl) idEl.value = "";
      const wrap = document.getElementById("household-members");
      if (wrap) wrap.innerHTML = "";
      const pwdWrap = document.getElementById("pwd-members-list");
      if (pwdWrap) {
        const rows = pwdWrap.querySelectorAll("[data-pwd-row]");
        rows.forEach((r, i) => { if (i > 0) r.remove(); else r.querySelectorAll("input,select").forEach(x => x.value = ""); });
      }
      if (presetHousehold?.id) {
        setVal("household_mode", "existing");
        setVal("household_id", presetHousehold.id);
        setVal("household_code", presetHousehold.code || "");
        const solo = document.getElementById("is-solo-household"); if (solo) solo.checked = false;
        const head = document.getElementById("is-household-head"); if (head) head.checked = false;
        setVal("household_no", "2");
        showEl("household-existing-wrap", true);
        showEl("household-quick-add", true);
      } else {
        setVal("household_mode", "new");
        setVal("household_id", "");
        setVal("household_code", "");
        const solo = document.getElementById("is-solo-household"); if (solo) solo.checked = true;
        const head = document.getElementById("is-household-head"); if (head) head.checked = true;
        setVal("relationship_to_head", "Head");
        setVal("household_no", "1");
        showEl("household-existing-wrap", false);
        showEl("household-quick-add", false);
      }
      showStatus("resident-form-status", "", "info");
      syncHouseholdRows();
      applyRules();
      showStep(1);
    }

    document.getElementById("wizard-prev")?.addEventListener("click", () => showStep(currentStep - 1));
    document.getElementById("wizard-next")?.addEventListener("click", () => { if (validateStep(currentStep)) showStep(currentStep + 1); });
    document.getElementById("open-resident-form")?.addEventListener("click", () => {
      resetFreshForm(null);
      document.getElementById("resident-modal")?.classList.remove("hidden");
      document.body.classList.add("modal-open");
    });

    // Stop camera whenever modal closes
    document.querySelectorAll("#resident-modal .admin-request-modal-backdrop, #resident-modal .admin-request-modal-header button, #resident-modal .wizard-actions button").forEach(btn => {
      if (btn.textContent?.includes("Close") || btn.textContent?.includes("Cancel") || btn.classList.contains("admin-request-modal-backdrop")) {
        btn.addEventListener("click", stopCamera);
      }
    });

    form._resetWizard = () => showStep(1);
    form._stopCamera = stopCamera;
    form._applyRules = applyRules;
    form._syncHouseholdRows = syncHouseholdRows;
    form._clearPhoto = clearPhotoSelection;
    showStep(1);

    // Camera buttons
    document.getElementById("start-camera-btn")?.addEventListener("click", startCamera);
    document.getElementById("capture-photo-btn")?.addEventListener("click", capturePhotoFromCamera);
    document.getElementById("stop-camera-btn")?.addEventListener("click", stopCamera);
    document.getElementById("clear-photo-btn")?.addEventListener("click", clearPhotoSelection);
    document.getElementById("switch-camera-btn")?.addEventListener("click", () => {
      cameraFacing = cameraFacing === "user" ? "environment" : "user";
      startCamera();
    });
    const photoInput = document.getElementById("resident_photo_file");
    photoInput?.addEventListener("change", () => {
      const img = document.getElementById("photo-preview");
      const badge = document.getElementById("photo-source-badge");
      const file = photoInput.files?.[0];
      if (!file) { if (!capturedPhotoFile) clearPhotoSelection(); return; }
      capturedPhotoFile = null; // user explicitly chose file upload
      const reader = new FileReader();
      reader.onload = () => {
        if (img) { img.src = reader.result; img.style.display = "block"; }
        if (badge) { badge.textContent = `Uploaded file: ${file.name}`; badge.style.display = "block"; }
        showEl("clear-photo-btn", true);
      };
      reader.readAsDataURL(file);
    });

    // Real-time duplicate check
    async function runDuplicateCheck() {
      const box = document.getElementById("duplicate-warning-box");
      const confirmWrap = document.getElementById("duplicate-confirm-wrap");
      const fn = get("first_name").trim();
      const ln = get("last_name").trim();
      const dob = get("date_of_birth").trim();
      const govId = get("gov_id_number").trim();
      const ph = get("philhealth_no").trim();
      if (!db || (!fn && !ln && !govId && !ph) || (fn.length < 2 && ln.length < 2 && govId.length < 4 && ph.length < 4)) {
        latestDupMatches = [];
        if (box) { box.style.display = "none"; box.innerHTML = ""; }
        if (confirmWrap) confirmWrap.style.display = "none";
        return;
      }
      try {
        const excludeId = get("resident_id") ? Number(get("resident_id")) : null;
        const matches = await rpc("check_duplicate_residents", {
          p_first_name: fn || "",
          p_middle_name: get("middle_name").trim() || null,
          p_last_name: ln || "",
          p_date_of_birth: dob || null,
          p_exclude_id: excludeId,
          p_contact_no: get("contact_no").trim() || null,
          p_gov_id_number: govId || null,
          p_philhealth_no: ph || null
        });
        latestDupMatches = Array.isArray(matches) ? matches : [];
        if (!latestDupMatches.length) {
          if (box) { box.style.display = "none"; box.innerHTML = ""; }
          if (confirmWrap) confirmWrap.style.display = "none";
          return;
        }
        const hasHigh = latestDupMatches.some(m => m.severity === "high");
        if (box) {
          box.className = `duplicate-alert ${hasHigh ? "high" : ""}`;
          box.innerHTML = `<strong>${hasHigh ? "Possible Duplicate Entry Detected!" : "Similar Existing Record Found"}</strong>
            <ul>${latestDupMatches.map(m => `<li><strong>${escapeHtml(m.full_name)}</strong> (${escapeHtml(m.municipal_id_no || "#" + m.id)}) · DOB: ${escapeHtml(fmtDate(m.date_of_birth))} · Brgy: ${escapeHtml(m.barangay || "-")} · Status: ${escapeHtml(m.verification_status)} — <em>${escapeHtml((m.match_reasons || []).join(", "))}</em></li>`).join("")}</ul>
            <span>${hasHigh ? "Check the confirmation box below only if you verified this is a different person (the record will be flagged for review)." : "This record will be saved with a duplicate review flag."}</span>`;
          box.style.display = "block";
        }
        if (confirmWrap) confirmWrap.style.display = hasHigh ? "block" : "none";
      } catch (e) {
        console.warn("Duplicate check skipped:", e.message || e);
      }
    }
    const scheduleDupCheck = () => {
      clearTimeout(dupTimer);
      dupTimer = setTimeout(runDuplicateCheck, 450);
    };

    // Solo / Household grouping handlers
    document.getElementById("is-solo-household")?.addEventListener("change", (e) => {
      const solo = e.target.checked;
      if (solo) {
        setVal("household_no", "1");
        const head = document.getElementById("is-household-head"); if (head) head.checked = true;
        setVal("relationship_to_head", "Head");
        const wrap = document.getElementById("household-members");
        if (wrap) wrap.innerHTML = "";
      } else if (Number(get("household_no") || 1) < 2) {
        setVal("household_no", "2");
        const head = document.getElementById("is-household-head"); if (head) head.checked = false;
        if (get("relationship_to_head") === "Head") setVal("relationship_to_head", "");
      }
      syncHouseholdRows();
      applyRules();
    });
    document.getElementById("add-household-row-btn")?.addEventListener("click", () => {
      const solo = document.getElementById("is-solo-household");
      if (solo) solo.checked = false;
      const head = document.getElementById("is-household-head"); if (head) head.checked = false;
      if (get("relationship_to_head") === "Head") setVal("relationship_to_head", "");
      window.addHouseholdRow();
      const rows = document.querySelectorAll("[data-household-row]").length;
      setVal("household_no", String(rows + 1));
      syncHouseholdRows();
      applyRules();
    });
    document.getElementById("household-mode")?.addEventListener("change", (e) => {
      const existing = e.target.value === "existing";
      showEl("household-existing-wrap", existing);
      showEl("household-quick-add", existing && !!get("household_id"));
      if (!existing) {
        setVal("household_id", ""); setVal("household_code", "");
        householdMemberLookup = [];
        selectedHouseholdExistingCount = null;
        document.querySelectorAll('[data-household-row] select[name="hh_existing_member"]').forEach(select => {
          select.innerHTML = '<option value="">Select an existing household member</option>';
        });
      }
    });
    document.getElementById("is-household-head")?.addEventListener("change", (e) => {
      if (e.target.checked) setVal("relationship_to_head", "Head");
      else if (get("relationship_to_head") === "Head") setVal("relationship_to_head", "");
    });
    document.getElementById("household-search-button")?.addEventListener("click", async () => {
      const box = document.getElementById("household-search-results");
      if (!box) return;
      const query = document.getElementById("household-search")?.value || "";
      box.textContent = "Searching...";
      try {
        const rows = await rpc("search_households", { p_query: query });
        if (!rows.length) { box.textContent = "No households found. Try a different search."; return; }
        box.innerHTML = rows.map(h => `<div style="padding:6px 0;border-bottom:1px solid #eef2eb"><button type="button" class="button button-muted" data-household-select="${h.id}" data-household-code="${escapeHtml(h.household_code)}" data-household-count="${Number(h.member_count || 1)}">Use ${escapeHtml(h.household_code)}</button> <span>${escapeHtml(h.head_name)} · ${escapeHtml(h.address || "No address")} · ${Number(h.member_count || 1)} member(s)${h.is_solo ? " (Solo)" : ""}</span></div>`).join("");
      } catch (err) {
        box.textContent = "Household search failed: " + (err.message || err);
      }
    });
    document.getElementById("household-search-results")?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-household-select]");
      if (!btn) return;
      setVal("household_mode", "existing");
      setVal("household_id", btn.getAttribute("data-household-select"));
      setVal("household_code", btn.getAttribute("data-household-code"));
      const solo = document.getElementById("is-solo-household"); if (solo) solo.checked = false;
      const head = document.getElementById("is-household-head"); if (head) head.checked = false;
      if (get("relationship_to_head") === "Head") setVal("relationship_to_head", "");
      const existingCount = Number(btn.getAttribute("data-household-count") || 1);
      selectedHouseholdExistingCount = existingCount;
      try { selectedHouseholdExistingCount = await loadHouseholdMemberLookup(get("household_id")); }
      catch (err) { console.warn("Could not load existing household member details:", err.message || err); }
      updateSelectedHouseholdSize();
      showEl("household-quick-add", true);
      const note = document.getElementById("household-count-note");
      if (note) note.textContent = `Linked to household ${btn.getAttribute("data-household-code")} (${selectedHouseholdExistingCount} existing member(s)). Existing encoded members are counted; add rows only for unencoded members.`;
      showStatus("resident-form-status", `Household ${btn.getAttribute("data-household-code")} selected.`, "info");
    });
    document.getElementById("add-quick-member")?.addEventListener("click", async () => {
      const st = document.getElementById("quick-member-status");
      if (!st) return;
      const householdId = get("household_id");
      if (!householdId) { st.textContent = "Select a household first."; return; }
      const fullName = document.getElementById("quick-member-name")?.value || "";
      if (!fullName.trim()) { st.textContent = "Full name is required."; return; }
      st.textContent = "Adding member...";
      try {
        const dob = document.getElementById("quick-member-dob")?.value || null;
        const age = dob ? ageFromDob(dob) : null;
        await rpc("add_household_member", {
          p_household_id: Number(householdId),
          p_full_name: fullName.trim(),
          p_relation: document.getElementById("quick-member-relation")?.value || null,
          p_date_of_birth: dob,
          p_age: age !== "" && age !== null ? Number(age) : null,
          p_sex: document.getElementById("quick-member-sex")?.value || null
        });
        st.textContent = `${fullName.trim()} added to household ${get("household_code")}.`;
        await loadHouseholdMemberLookup(householdId);
        document.getElementById("quick-member-name").value = "";
        document.getElementById("quick-member-relation").value = "";
        document.getElementById("quick-member-dob").value = "";
        document.getElementById("quick-member-sex").value = "";
      } catch (err) {
        st.textContent = "Add failed: " + (err.message || err);
      }
    });
    document.getElementById("add-pwd-row")?.addEventListener("click", () => addPwdRow());

    function syncHouseholdRows() {
      const noEl = q("household_no");
      const raw = parseInt(get("household_no") || "1", 10);
      const n = Math.max(1, isNaN(raw) ? 1 : raw);
      const soloChk = document.getElementById("is-solo-household");
      const wrap = document.getElementById("household-members");
      if (!wrap) return;
      const modeExisting = get("household_mode") === "existing" && !!get("household_id");
      const needed = modeExisting ? wrap.querySelectorAll("[data-household-row]").length : Math.max(0, n - 1);
      let rows = Array.from(wrap.querySelectorAll("[data-household-row]"));
      if (!modeExisting) {
        while (rows.length < needed) { window.addHouseholdRow(); rows = Array.from(wrap.querySelectorAll("[data-household-row]")); }
        while (rows.length > needed) { rows.pop().remove(); rows = Array.from(wrap.querySelectorAll("[data-household-row]")); }
      }
      // Update numbering labels
      rows.forEach((r, i) => {
        const span = r.querySelector(".household-member-card-head span");
        if (span) span.textContent = `Household Member #${i + 1}`;
      });
      const isSolo = n === 1 && rows.length === 0 && !modeExisting;
      if (soloChk) soloChk.checked = isSolo;
      showEl("solo-household-note", isSolo);
      if (noEl && !modeExisting) noEl.value = String(n);
      if (isSolo) {
        const head = document.getElementById("is-household-head"); if (head) head.checked = true;
        setVal("relationship_to_head", "Head");
      }
      const note = document.getElementById("household-count-note");
      if (note) {
        if (modeExisting) {
          note.textContent = `Joining existing household ${get("household_code")}. Unencoded member rows below: ${rows.length}.`;
        } else if (isSolo) {
          note.textContent = "Solo household: 1 member total (the applicant is the head of this household).";
        } else {
          note.textContent = `Household member rows below: ${rows.length} (total household count including applicant = ${rows.length + 1}).`;
        }
      }
    }

    function updateSelectedHouseholdSize() {
      if (selectedHouseholdExistingCount === null || get("household_mode") !== "existing") return;
      const nameKey = householdNameKey([get("first_name"), get("middle_name"), get("last_name"), get("suffix")].join(" "));
      const replacesListedMember = !!nameKey && householdMemberLookup.some(m => !m.is_encoded && householdNamesMatch(m.full_name, nameKey));
      setVal("household_no", String(selectedHouseholdExistingCount + (replacesListedMember ? 0 : 1)));
      syncHouseholdRows();
    }

    function filterSelectOption(selectEl, predicate) {
      if (!selectEl) return;
      Array.from(selectEl.options).forEach(opt => {
        if (!opt.value) return;
        const allowed = predicate(opt.value);
        opt.hidden = !allowed;
        opt.disabled = !allowed;
        if (!allowed && selectEl.value === opt.value) selectEl.value = "";
      });
    }

    function applyRules() {
      const sex = get("sex");
      const dob = get("date_of_birth");
      const age = ageFromDob(dob);
      if (dob) setVal("age", age);
      const ageNum = age === "" ? null : Number(age);
      const isMale = sex === "Male";
      const isFemale = sex === "Female";
      const isLgbt = sex === "LGBTQIA+";
      const isChildUnder15 = ageNum !== null && ageNum < 15;
      const isMinorUnder18 = ageNum !== null && ageNum < 18;
      const isSenior = ageNum !== null && ageNum >= 60;
      const isSolo = Number(get("household_no") || 1) === 1;

      Object.values(SVC_PREFIX_MAP).forEach(prefix => {
        const details = form.querySelector(`[data-service-details="${prefix}"]`);
        if (!details) return;
        const received = get(`${prefix}_received`) === "Yes";
        details.style.display = received ? "" : "none";
        if (!received) details.querySelectorAll("input, select, textarea").forEach(field => { field.value = ""; });
      });

      // 1) Civil status: hide for child under 15 (auto Single)
      showEl("civil-status-wrap", !isChildUnder15);
      showEl("civil-status-note", isChildUnder15);
      if (isChildUnder15) setVal("civil_status", "Single");

      // 2) Section B sector membership age & gender rules
      const sectorSel = q("sector_membership");
      filterSelectOption(sectorSel, (val) => {
        if (val === "Women's Sector") return !isMale && (ageNum === null || ageNum >= 18);
        if (val === "Youth Sector") return ageNum === null || (ageNum >= 15 && ageNum <= 30);
        if (val === "Senior Citizens Sector") return isSenior;
        if (val === "Farmers Sector" || val === "Fisherfolk Sector") return !isChildUnder15;
        return true;
      });
      const affNote = document.getElementById("affiliation-note");
      if (affNote) {
        if (isChildUnder15) affNote.textContent = "Applicant is under 15: adult sectors (Farmers, Fisherfolk, Women's, Youth 15–30, Senior 60+) are hidden. Only PWD Sector / None / Other apply.";
        else affNote.textContent = "Age 15–30: Youth Sector may apply. Age 60+: Senior Citizens Sector may apply. PWD Sector applies only if the applicant is the PWD.";
      }

      // 3) Registered voter: age 18+ only
      showEl("registered-voter-wrap", !isMinorUnder18);
      showEl("registered-voter-note", isMinorUnder18);
      if (isMinorUnder18) clearNames(["registered_voter"]);

      // 4) Contact labels clarify parent/guardian for children under 12
      const contactLbl = document.getElementById("contact-no-label");
      const emailLbl = document.getElementById("resident-email-label");
      if (contactLbl) contactLbl.textContent = (ageNum !== null && ageNum < 12) ? "Contact Number (Parent / Guardian)" : "Contact Number";
      if (emailLbl) emailLbl.textContent = (ageNum !== null && ageNum < 12) ? "Email Address (Optional / Guardian)" : "Email Address";

      // 5) Senior citizen: 60+ only; pension source only for Non-Member
      showEl("senior-wrap", isSenior);
      if (!isSenior) clearNames(["senior_citizen", "senior_id_no", "senior_pension_source"]);
      showEl("senior-nonmember-wrap", isSenior && get("senior_citizen") === "Non-Member");
      if (get("senior_citizen") !== "Non-Member") clearNames(["senior_pension_source"]);

      // 6) Solo parent: 15+ only
      showEl("solo-parent-wrap", !isChildUnder15);
      if (isChildUnder15) clearNames(["solo_parent", "solo_parent_registered", "solo_parent_id_no"]);
      showEl("solo-parent-details", !isChildUnder15 && get("solo_parent") === "Yes");
      if (get("solo_parent") !== "Yes") clearNames(["solo_parent_registered", "solo_parent_id_no"]);

      // 7) Assistance program checkboxes (hide irrelevant ages)
      const hideCheck = (selector, shouldHide) => {
        const inp = form.querySelector(selector);
        if (!inp) return;
        const lbl = inp.closest("label");
        if (lbl) lbl.style.display = shouldHide ? "none" : "";
        if (shouldHide) inp.checked = false;
      };
      hideCheck('input[name="assistance_programs"][value="Social Pension"]', !isSenior);
      hideCheck('input[name="assistance_programs"][value="Solo Parent Assistance"]', isChildUnder15);
      hideCheck('input[name="assistance_programs"][value="Livelihood/SLP"]', isChildUnder15);

      // 8) 21-A adult-only services
      showEl("svc-aics-burial-wrap", !isChildUnder15);
      showEl("svc-lgu-burial-wrap", !isChildUnder15);
      showEl("svc-seeds-wrap", !isChildUnder15);
      if (isChildUnder15) {
        clearNames(["svc_aics_burial_received", "svc_aics_burial_date", "svc_aics_burial_source", "svc_aics_burial_source_detail",
          "svc_lgu_burial_received", "svc_lgu_burial_date", "svc_lgu_burial_source", "svc_lgu_burial_source_detail",
          "svc_seeds_received", "svc_seeds_date", "svc_seeds_source", "svc_seeds_source_detail"]);
      }

      // 9) Education age-appropriate options
      filterSelectOption(q("educational_attainment"), (val) => {
        if (ageNum !== null && ageNum < 12 && ["College", "Vocational / Technical", "Postgraduate", "Senior High School", "Junior High School"].includes(val)) return false;
        return true;
      });
      showEl("enrollment-details", get("enrolled") === "Enrolled");
      if (get("enrolled") !== "Enrolled") clearNames(["grade_year_level", "school_name", "school_location", "school_type"]);
      filterSelectOption(q("grade_year_level"), (val) => {
        if (ageNum !== null && ageNum < 12 && /College|Vocational|Master|Doctoral|Grade (7|8|9|10|11|12)/i.test(val)) return false;
        return true;
      });

      // 10) PWD / PhilHealth
      showEl("pwd-details", get("pwd") === "Yes");
      if (get("pwd") !== "Yes") clearNames(["pwd_id_no_entry", "pwd_member_name_entry", "pwd_registration_entry", "disability_types"]);
      const hasPhil = get("has_philhealth");
      showEl("philhealth-no-wrap", hasPhil === "Yes");
      showEl("philhealth-category-wrap", hasPhil === "Yes");
      if (hasPhil !== "Yes") clearNames(["philhealth_no", "philhealth_category"]);

      // 11) Employment & Livelihood (hidden under 15)
      showEl("employment-wrap", !isChildUnder15);
      showEl("employment-child-note", isChildUnder15);
      if (isChildUnder15) {
        clearNames(["employment_status", "occupation", "occupation_other", "workplace", "monthly_income", "financial_support_source", "retired_from"]);
      }
      filterSelectOption(q("employment_status"), (val) => {
        if (val === "Retired" && ageNum !== null && ageNum < 40) return false;
        return true;
      });
      const emp = get("employment_status");
      const showWork = ["Employed", "Self-employed", "Retired", "Freelance Worker"].includes(emp);
      showEl("occupation-wrap", !isChildUnder15 && showWork);
      showEl("workplace-wrap", !isChildUnder15 && showWork);
      const wl = document.getElementById("workplace-label");
      if (wl) wl.textContent = emp === "Self-employed" ? "28. Place of Work / Business" : "28. Place of Work / Business / Employer";
      if (!showWork) clearNames(["occupation", "occupation_other", "workplace", "retired_from"]);
      showEl("retired-from-wrap", emp === "Retired");
      if (emp !== "Retired") clearNames(["retired_from"]);
      showEl("financial-support-wrap", !isChildUnder15 && get("monthly_income") === "No Income");
      if (get("monthly_income") !== "No Income") clearNames(["financial_support_source"]);

      // 12) Functional difficulty & Disaster assistance
      showEl("functional-difficulty-details", get("functional_difficulty_has") === "Yes");
      if (get("functional_difficulty_has") !== "Yes") clearNames(["functional_difficulty"]);
      showEl("disaster-assistance-details", get("disaster_assistance_needed") === "Yes");
      if (get("disaster_assistance_needed") !== "Yes") clearNames(["disaster_assistance"]);

      // 13) Maternal health: strict gender + age rules (keep lactating for postpartum Not Pregnant!)
      const lgbtCanMaternal = isLgbt && (ageNum === null || (ageNum >= 10 && ageNum <= 49));
      showEl("lgbt-maternal-opt", lgbtCanMaternal);
      if (!lgbtCanMaternal) {
        const chk = document.getElementById("maternal-applicable");
        if (chk) chk.checked = false;
      }
      const maternalOptedIn = !!document.getElementById("maternal-applicable")?.checked;
      const showPreg = (isFemale && ageNum !== null && ageNum >= 10 && ageNum <= 49) || (lgbtCanMaternal && maternalOptedIn);
      showEl("pregnancy-wrap", showPreg);
      if (!showPreg) {
        clearNames(["pregnancy_status", "pregnancy_age", "pregnancy_category", "lactating_status", "lmp", "edc", "prenatal_checkups"]);
      } else {
        const isPreg = get("pregnancy_status") === "Pregnant";
        showEl("pregnancy-age-wrap", isPreg);
        showEl("pregnancy-category-wrap", isPreg);
        showEl("lmp-wrap", isPreg);
        showEl("edc-wrap", isPreg);
        showEl("prenatal-wrap", isPreg);
        if (isPreg) {
          if (ageNum !== null) setVal("pregnancy_age", ageNum);
          if (ageNum !== null && ageNum <= 19) setVal("pregnancy_category", "Teenage Pregnancy");
          else if (!get("pregnancy_category") || get("pregnancy_category") === "Teenage Pregnancy") setVal("pregnancy_category", "Normal / Low-Risk Pregnancy");
        } else {
          // NOTE: lactating_status is intentionally preserved (postpartum mothers!)
          clearNames(["pregnancy_age", "pregnancy_category", "lmp", "edc", "prenatal_checkups"]);
        }
      }

      // 14) Special evacuation gender + age rules
      // Women is an evacuation support category, not a resident eligibility field.
      // Keep it available so staff can record household needs for any applicant.
      hideCheck('input[name="special_evacuation"][value="Pregnant Woman"]', isMale || (ageNum !== null && (ageNum < 10 || ageNum > 49)));
      hideCheck('input[name="special_evacuation"][value="Child / Children"]', isSolo && ageNum !== null && ageNum >= 18);
      hideCheck('input[name="special_evacuation"][value="Senior Citizen"]', isSolo && !isSenior);

      // 15) Gov ID age-appropriate options
      filterSelectOption(q("gov_id_type"), (val) => {
        if (val === "Senior Citizen ID") return isSenior;
        if (val === "Voter's Certification / Other Election ID" || val === "UMID" || val === "PRC ID") return !isMinorUnder18;
        if (val === "Driver's License") return ageNum === null || ageNum >= 16;
        return true;
      });
      showEl("gov-id-number-wrap", !!get("gov_id_type") && get("gov_id_type") !== "None");
      if (!get("gov_id_type") || get("gov_id_type") === "None") clearNames(["gov_id_number"]);

      // 16) Residency length & classification auto
      const started = get("date_started_residing");
      const m = monthsBetween(started);
      if (m !== null) {
        setVal("years_residing", Math.floor(m / 12));
        setVal("months_residing", m % 12);
        setVal("residency_classification", m >= 6 ? "Resident (Living in the barangay for 6 months or more)" : (m >= 1 ? "Migrant / Temporary Resident (Living in the barangay for 1 month up to 6 months)" : "Transient (Staying in the barangay for less than 1 month)"));
      }

      // 17b) Same-as-current address sync
      syncPermanentAddress();

      // 17) Other inputs
      const relOther = document.getElementById("religion-other");
      if (relOther) { relOther.style.display = get("religion") === "Other" ? "" : "none"; if (get("religion") !== "Other") relOther.value = ""; }
      const porOther = document.getElementById("proof-of-residency-other");
      if (porOther) { porOther.style.display = get("proof_of_residency") === "Other" ? "" : "none"; if (get("proof_of_residency") !== "Other") porOther.value = ""; }
      const occOther = document.getElementById("occupation-other");
      if (occOther) { occOther.style.display = get("occupation") === "Other" ? "" : "none"; if (get("occupation") !== "Other") occOther.value = ""; }

      // 18) BMI auto
      const h = parseFloat(get("height_cm"));
      const w = parseFloat(get("weight_kg"));
      if (h > 0 && w > 0) setVal("bmi", (w / Math.pow(h / 100, 2)).toFixed(2));
    }

    function composeAddress() {
      const parts = [get("street"), get("barangay"), get("municipality") || "Agdangan", get("province") || "Quezon"].map(v => (v || "").trim()).filter(Boolean);
      if (parts.length) {
        const addr = parts.join(", ");
        setVal("current_address", addr);
        const same = document.getElementById("same-as-current-address");
        if (same?.checked) setVal("permanent_address", addr);
      }
    }
    function syncPermanentAddress() {
      const same = document.getElementById("same-as-current-address");
      const perm = q("permanent_address");
      if (!same || !perm) return;
      if (same.checked) {
        perm.value = get("current_address") || "";
        perm.readOnly = true;
        perm.placeholder = "Same as current address";
      } else {
        perm.readOnly = false;
        perm.placeholder = "House No./Street, Barangay, Municipality, Province";
        if (perm.value === get("current_address")) perm.value = "";
      }
    }
    document.getElementById("same-as-current-address")?.addEventListener("change", () => { syncPermanentAddress(); });
    document.getElementById("height_ft")?.addEventListener("input", (e) => {
      const ft = parseFloat(e.target.value);
      if (!isNaN(ft) && ft > 0) {
        const cm = (ft * 30.48);
        setVal("height_cm", cm.toFixed(1));
        applyRules();
      }
    });
    // Generic "None" checkbox behavior
    form.addEventListener("change", (e) => {
      const el = e.target;
      if (el && el.type === "checkbox" && el.name) {
        const group = Array.from(form.querySelectorAll(`input[type="checkbox"][name="${CSS.escape(el.name)}"]`));
        const none = group.find(x => (x.value || "").trim().toLowerCase() === "none");
        if (none) {
          if (el === none && none.checked) {
            group.forEach(x => { if (x !== none) x.checked = false; });
          } else if (el !== none && el.checked) {
            none.checked = false;
          }
        }
      }
    });

    form.addEventListener("hh-sync", () => {
      const rows = document.querySelectorAll("[data-household-row]").length;
      if (get("household_mode") !== "existing") setVal("household_no", String(rows + 1));
      syncHouseholdRows();
      applyRules();
    });
    form.addEventListener("input", (e) => {
      if (["date_of_birth", "date_started_residing", "pregnancy_age", "height_cm", "weight_kg"].includes(e.target.name) || e.target.classList.contains("hh-dob")) applyRules();
      if (["street", "barangay", "municipality", "province"].includes(e.target.name)) composeAddress();
      if (e.target.name === "household_no") { syncHouseholdRows(); applyRules(); }
      if (["first_name", "middle_name", "last_name", "suffix"].includes(e.target.name)) updateSelectedHouseholdSize();
      if (["first_name", "middle_name", "last_name", "date_of_birth", "gov_id_number", "philhealth_no", "contact_no"].includes(e.target.name)) scheduleDupCheck();
    });
    form.addEventListener("change", (e) => {
      if (e.target.classList.contains("hh-dob")) {
        const row = e.target.closest("[data-household-row]");
        const ageEl = row?.querySelector(".hh-age");
        if (ageEl) ageEl.value = ageFromDob(e.target.value);
      }
      applyRules();
      if (["street", "barangay", "municipality", "province"].includes(e.target.name)) composeAddress();
      if (["first_name", "middle_name", "last_name", "date_of_birth", "gov_id_number", "philhealth_no", "contact_no"].includes(e.target.name)) scheduleDupCheck();
    });
    form.querySelectorAll('[name$="_received"]').forEach(select => {
      select.addEventListener("change", applyRules);
    });
    syncHouseholdRows();
    applyRules();

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      stopCamera();
      const btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      showStatus("resident-form-status", "Saving resident record...", "info");
      try {
        await runDuplicateCheck();
        const hasHighDup = latestDupMatches.some(m => m.severity === "high");
        const allowDup = !!document.getElementById("allow-duplicate-checkbox")?.checked;
        if (hasHighDup && !allowDup) {
          showStep(1);
          throw new Error("Possible duplicate entry detected. Review the matching record(s) on Step 1 and check the confirmation box if you still want to save it as flagged.");
        }

        const payload = collectResidentForm(form);
        payload.allow_duplicate = allowDup;
        if (!payload.first_name || !payload.last_name) throw new Error("First name and last name are required.");
        if (!payload.sex) throw new Error("Sex is required.");
        if (!payload.date_of_birth) throw new Error("Date of Birth is required.");

        const yr = new Date().getFullYear();
        const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
        const seq = Date.now().toString().slice(-6);
        if (!payload.municipal_id_no) payload.municipal_id_no = `AGD-${yr}-${seq}`;
        if (!payload.registration_reference_no) payload.registration_reference_no = `MUNREG-${yr}-${rand}${seq.slice(-2)}`;
        if (!payload.registration_date) payload.registration_date = new Date().toISOString().slice(0, 10);

        // Validate 21-A: if marked Yes, date required (skip hidden child services)
        const fd = new FormData(form);
        const svcPairs = [
          ["svc_aics_medical", "AICS – Medical"], ["svc_aics_burial", "AICS – Burial"],
          ["svc_aics_transport", "AICS – Transportation"], ["svc_aics_food", "AICS – Food"],
          ["svc_aics_educ", "AICS – Educational"], ["svc_medicine", "Libreng Gamot (Lingap sa Masa)"],
          ["svc_lgu_burial", "LGU Burial Assistance"], ["svc_antirabies", "Turok sa Alaga"],
          ["svc_seeds", "Seeds/Fertilizer"], ["svc_relief", "Relief Goods"]
        ];
        for (const [prefix, label] of svcPairs) {
          const rec = (fd.get(prefix + "_received") || "").toString();
          const dt = (fd.get(prefix + "_date") || "").toString();
          if (rec === "Yes" && !dt) throw new Error(`Date Last Received is required for ${label} (marked Yes).`);
        }

        const residentId = await rpc("upsert_resident_record", { p_payload: payload });
        const idField = form.querySelector("#resident_id");
        if (idField) idField.value = residentId;

        let warn = "";
        const householdMode = get("household_mode") || "new";
        let householdId = get("household_id") ? Number(get("household_id")) : null;
        if (householdMode === "existing" && !householdId) throw new Error("Select an existing household before saving.");
        if (householdMode === "new" && !householdId) {
          const isSolo = Number(payload.household_no || 1) === 1;
          const household = await rpc("create_or_get_household", {
            p_household_code: null,
            p_head_resident_id: (isSolo || document.getElementById("is-household-head")?.checked) ? residentId : null,
            p_address: payload.current_address || null,
            p_barangay: payload.barangay || null
          });
          const hh = Array.isArray(household) ? household[0] : household;
          householdId = hh?.id || null;
          setVal("household_id", householdId || "");
          setVal("household_code", hh?.household_code || "");
        }
        if (householdId) {
          const isSolo = Number(payload.household_no || 1) === 1;
          await rpc("link_resident_to_household", {
            p_resident_id: Number(residentId),
            p_household_id: Number(householdId),
            p_relationship_to_head: isSolo ? "Head" : (get("relationship_to_head") || null),
            p_is_household_head: isSolo || !!document.getElementById("is-household-head")?.checked
          });
        }
        try { await saveServiceDeclarations(residentId, form); }
        catch (de) { warn += " 21-A declarations warning: " + (de.message || de); }
        try { warn += await uploadResidentDocuments(residentId, form); }
        catch (ue) { warn += " File upload skipped: " + (ue.message || ue); }

        const savedCode = get("household_code");
        lastSavedHousehold = householdId ? { id: householdId, code: savedCode } : null;
        const dupNotice = latestDupMatches.length ? " [FLAGGED AS POSSIBLE DUPLICATE]" : "";
        const hhAction = lastSavedHousehold
          ? ` <button type="button" class="button button-muted" style="margin-left:8px;padding:4px 10px" id="add-another-hh-member-btn">+ Encode Another Member of ${escapeHtml(savedCode)}</button>`
          : "";
        showStatusHtml(
          "mayor-status",
          escapeHtml(`Resident saved.${dupNotice} Municipal ID: ${payload.municipal_id_no} | Ref: ${payload.registration_reference_no}${savedCode ? ` | Household: ${savedCode}` : ""}${warn}`) + hhAction,
          (warn || latestDupMatches.length) ? "warning" : "success"
        );
        document.getElementById("add-another-hh-member-btn")?.addEventListener("click", async () => {
          const householdToContinue = lastSavedHousehold;
          resetFreshForm(householdToContinue);
          try {
            selectedHouseholdExistingCount = await loadHouseholdMemberLookup(householdToContinue?.id);
            updateSelectedHouseholdSize();
          }
          catch (err) { console.warn("Could not load existing household member details:", err.message || err); }
          document.getElementById("resident-modal")?.classList.remove("hidden");
          document.body.classList.add("modal-open");
        });

        resetFreshForm(null);
        document.getElementById("resident-modal")?.classList.add("hidden");
        document.body.classList.remove("modal-open");
        await loadMayorResidents();
      } catch (err) {
        console.error("Save resident error:", err);
        const msg = err?.message || err?.error_description || err?.details || "Save failed.";
        showStatus("resident-form-status", `Save failed: ${msg}`, "danger");
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  async function uploadResidentDocuments(residentId, form) {
    if (!db) return "";
    const bucket = "resident-documents";
    const fd = new FormData(form);
    let warn = "";
    const paths = {};

    // Prioritize live camera photo over file input
    const photoFile = capturedPhotoFile || fd.get("resident_photo_file");
    if (photoFile instanceof File && photoFile.size > 0) {
      const ext = (photoFile.name.split(".").pop() || "jpg").toLowerCase();
      const path = `${residentId}/resident-photo-${Date.now()}.${ext}`;
      const { error } = await db.storage.from(bucket).upload(path, photoFile, { upsert: true });
      if (error) warn += ` photo upload failed: ${error.message}.`;
      else paths.p_photo_path = path;
    }

    for (const [field, label, key] of [
      ["proof_of_residency_file", "proof-of-residency", "p_proof_path"],
      ["government_id_file", "government-id", "p_government_id_path"]
    ]) {
      const file = fd.get(field);
      if (!(file instanceof File) || !file.name || file.size === 0) continue;
      const ext = (file.name.split(".").pop() || "bin").toLowerCase();
      const path = `${residentId}/${label}-${Date.now()}.${ext}`;
      const { error } = await db.storage.from(bucket).upload(path, file, { upsert: true });
      if (error) warn += ` ${label} upload failed: ${error.message}.`;
      else paths[key] = path;
    }

    if (Object.keys(paths).length) {
      try { await rpc("save_resident_document_paths", { p_resident_id: Number(residentId), ...paths }); }
      catch (e) { warn += ` Uploaded files path save failed: ${e.message || e}.`; }
    }
    return warn;
  }

  async function saveServiceDeclarations(residentId, form) {
    if (!db || !residentId) return;
    const fd = new FormData(form);
    await db.from("service_declarations").delete().eq("resident_id", residentId);
    const rows = [];
    for (const [code, prefix] of Object.entries(SVC_PREFIX_MAP)) {
      const received = (fd.get(prefix + "_received") || "").toString() === "Yes";
      const date = (fd.get(prefix + "_date") || "").toString() || null;
      const source = (fd.get(prefix + "_source") || "").toString().trim();
      const detail = (fd.get(prefix + "_source_detail") || "").toString().trim();
      const officeSource = [source, detail].filter(Boolean).join(" - ") || null;
      if (received || date || officeSource) {
        rows.push({ resident_id: residentId, service_code: code, received: received || !!date, date_last_received: date, office_source: officeSource, details: null });
      }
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
    const ageNum = age ? Number(age) : null;
    const sex = get("sex");
    const isMale = sex === "Male";
    const isChildUnder15 = ageNum !== null && ageNum < 15;
    const isMinorUnder18 = ageNum !== null && ageNum < 18;
    const isSenior = ageNum !== null && ageNum >= 60;
    const maternalApplicable = (sex === "Female" && ageNum !== null && ageNum >= 10 && ageNum <= 49)
      || (sex === "LGBTQIA+" && !!document.getElementById("maternal-applicable")?.checked && (ageNum === null || (ageNum >= 10 && ageNum <= 49)));

    const religion = get("religion") === "Other" ? (get("religion_other") || "Other") : get("religion");
    const proof = get("proof_of_residency") === "Other" ? (get("proof_of_residency_other") || "Other") : get("proof_of_residency");
    const occupation = get("occupation") === "Other" ? (get("occupation_other") || "Other") : get("occupation");
    const pwdNames = getAll("pwd_member_name_entry");
    const pwdIds = getAll("pwd_id_no_entry");
    const pwdRegs = getAll("pwd_registration_entry");
    const pwdMembers = pwdNames.map((n, i) => ({ name: n, id: pwdIds[i] || "", registration: pwdRegs[i] || "" })).filter(x => x.name || x.id);
    const hhMembers = collectHouseholdMembers();
    const hhNo = Math.max(1, Number(get("household_no") || (hhMembers.length + 1) || 1));

    return {
      id: get("resident_id") ? Number(get("resident_id")) : null,
      household_id: get("household_id") ? Number(get("household_id")) : null,
      last_name: get("last_name"), first_name: get("first_name"), middle_name: get("middle_name"),
      suffix: get("suffix") === "None" ? "" : get("suffix"),
      sex, date_of_birth: get("date_of_birth") || null, age: ageNum,
      place_of_birth: get("place_of_birth"), citizenship: get("citizenship") || "Filipino", religion,
      civil_status: isChildUnder15 ? "Single" : get("civil_status"),
      household_no: hhNo,
      household_members: hhMembers,
      sector_membership: (isMale && get("sector_membership") === "Women's Sector") ? "" : get("sector_membership"),
      organization_name: get("organization_name"), organization_type: get("organization_type"),
      barangay: get("barangay") || extractBarangay(get("current_address")),
      current_address: get("current_address"),
      permanent_address: get("permanent_address") || get("current_address"),
      years_residing: get("years_residing") ? Number(get("years_residing")) : null,
      months_residing: get("months_residing") ? Number(get("months_residing")) : null,
      date_started_residing: get("date_started_residing") || null,
      previous_address: get("previous_address"),
      residency_status: get("residency_status"),
      housing_ownership: get("housing_ownership"),
      residency_classification: get("residency_classification"),
      proof_of_residency: proof,
      registered_voter: isMinorUnder18 ? "" : get("registered_voter"),
      contact_no: get("contact_no"),
      email: get("resident_email"),
      philhealth_no: get("has_philhealth") === "Yes" ? get("philhealth_no") : "",
      philhealth_category: get("has_philhealth") === "Yes" ? get("philhealth_category") : "",
      pwd: get("pwd"),
      pwd_id_no: get("pwd") === "Yes" ? pwdMembers.map(x => x.id).filter(Boolean).join("; ") : "",
      pwd_member_name: get("pwd") === "Yes" ? pwdMembers.map(x => x.name).filter(Boolean).join("; ") : "",
      pwd_registration: get("pwd") === "Yes" ? pwdMembers.map(x => x.registration).filter(Boolean).join("; ") : "",
      disability_types: get("pwd") === "Yes" ? clean(getAll("disability_types")) : [],
      senior_citizen: isSenior ? get("senior_citizen") : "",
      senior_id_no: isSenior ? get("senior_id_no") : "",
      senior_pension_source: (isSenior && get("senior_citizen") === "Non-Member") ? clean(getAll("senior_pension_source")) : [],
      solo_parent: isChildUnder15 ? "" : get("solo_parent"),
      solo_parent_registered: (!isChildUnder15 && get("solo_parent") === "Yes") ? get("solo_parent_registered") : "",
      solo_parent_id_no: (!isChildUnder15 && get("solo_parent") === "Yes") ? get("solo_parent_id_no") : "",
      assistance_programs: clean(getAll("assistance_programs")),
      educational_attainment: get("educational_attainment"),
      enrolled: get("enrolled"),
      grade_year_level: get("enrolled") === "Enrolled" ? get("grade_year_level") : "",
      school_name: get("enrolled") === "Enrolled" ? get("school_name") : "",
      school_location: get("enrolled") === "Enrolled" ? get("school_location") : "",
      school_type: get("enrolled") === "Enrolled" ? get("school_type") : "",
      employment_status: isChildUnder15 ? "" : (get("employment_status") === "Retired" ? ("Retired - " + (get("retired_from") || "Unspecified")) : get("employment_status")),
      occupation: isChildUnder15 ? "" : occupation,
      workplace: isChildUnder15 ? "" : get("workplace"),
      monthly_income: isChildUnder15 ? "" : get("monthly_income"),
      financial_support_source: (!isChildUnder15 && get("monthly_income") === "No Income") ? clean(getAll("financial_support_source")) : [],
      blood_type: get("blood_type"),
      functional_difficulty: get("functional_difficulty_has") === "Yes" ? clean(getAll("functional_difficulty")).join("; ") : (get("functional_difficulty_has") || ""),
      maternal_applicable: maternalApplicable,
      pregnancy_status: maternalApplicable ? get("pregnancy_status") : "",
      pregnancy_age: (maternalApplicable && get("pregnancy_status") === "Pregnant" && get("pregnancy_age")) ? Number(get("pregnancy_age")) : null,
      pregnancy_category: (maternalApplicable && get("pregnancy_status") === "Pregnant") ? get("pregnancy_category") : "",
      lactating_status: maternalApplicable ? get("lactating_status") : "",
      lmp: (maternalApplicable && get("pregnancy_status") === "Pregnant") ? (get("lmp") || null) : null,
      edc: (maternalApplicable && get("pregnancy_status") === "Pregnant") ? (get("edc") || null) : null,
      prenatal_checkups: (maternalApplicable && get("pregnancy_status") === "Pregnant") ? get("prenatal_checkups") : "",
      nutrition_status: get("nutrition_status"),
      height_cm: get("height_cm") || null,
      weight_kg: get("weight_kg") || null,
      bmi: get("bmi") || null,
      disaster_assistance_needed: get("disaster_assistance_needed"),
      evacuation_accessible: get("evacuation_accessible"),
      disaster_assistance: get("disaster_assistance_needed") === "Yes" ? clean(getAll("disaster_assistance")) : [],
      special_evacuation: clean(getAll("special_evacuation")),
      emergency_contact_name: get("emergency_contact_name"),
      emergency_contact_relation: get("emergency_contact_relation"),
      emergency_contact_no: get("emergency_contact_no"),
      wall_material: get("wall_material"),
      roof_material: get("roof_material"),
      floor_material: get("floor_material"),
      cooking_fuel: get("cooking_fuel"),
      water_source: get("water_source"),
      gov_id_type: get("gov_id_type"),
      gov_id_number: (get("gov_id_type") && get("gov_id_type") !== "None") ? get("gov_id_number") : "",
      registration_status: get("registration_status") || "Pending Verification",
      registration_date: get("registration_date") || null,
      remarks: (() => {
        const base = get("remarks");
        const kc = get("kitchen_count");
        const tag = kc ? `[Kitchen/Lutuan count: ${kc}]` : "";
        if (!tag) return base;
        if (base.includes("[Kitchen/Lutuan count:")) return base.replace(/\[Kitchen\/Lutuan count:[^\]]*\]/, tag);
        return (tag + (base ? " " + base : "")).trim();
      })()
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

  function splitFullName(fullName) {
    const parts = String(fullName || "").trim().split(/s+/).filter(Boolean);
    if (!parts.length) return { first_name: "", middle_name: "", last_name: "", suffix: "" };
    const suffixes = new Set(["Jr.", "Sr.", "II", "III", "IV", "Jr", "Sr"]);
    let suffix = "";
    if (parts.length > 1 && suffixes.has(parts[parts.length - 1])) suffix = parts.pop();
    if (parts.length === 1) return { first_name: parts[0], middle_name: "", last_name: "", suffix };
    if (parts.length === 2) return { first_name: parts[0], middle_name: "", last_name: parts[1], suffix };
    return { first_name: parts[0], middle_name: parts.slice(1, -1).join(" "), last_name: parts[parts.length - 1], suffix };
  }

  async function openResidentFormForHouseholdMember(household, member) {
    const form = document.getElementById("resident-form");
    if (!form) return;
    if (typeof form._resetWizard !== "function") bindResidentForm();
    document.getElementById("household-modal")?.classList.add("hidden");
    form.reset();
    if (typeof form._clearPhoto === "function") form._clearPhoto();
    latestDupMatches = [];
    showEl("duplicate-warning-box", false);
    showEl("duplicate-confirm-wrap", false);
    const idEl = document.getElementById("resident_id"); if (idEl) idEl.value = "";
    const hhWrap = document.getElementById("household-members"); if (hhWrap) hhWrap.innerHTML = "";
    const pwdWrap = document.getElementById("pwd-members-list");
    if (pwdWrap) {
      const rows = pwdWrap.querySelectorAll("[data-pwd-row]");
      rows.forEach((r, i) => { if (i > 0) r.remove(); else r.querySelectorAll("input,select").forEach(x => x.value = ""); });
    }
    const setVal = (name, v) => { const el = form.elements.namedItem(name); if (el) el.value = v; };
    setVal("household_mode", "existing");
    setVal("household_id", household?.id || "");
    setVal("household_code", household?.household_code || "");
    const solo = document.getElementById("is-solo-household"); if (solo) solo.checked = false;
    const head = document.getElementById("is-household-head"); if (head) head.checked = false;
    setVal("household_no", String(Math.max(2, Number(household?.total_member_count || 2))));
    showEl("household-existing-wrap", true);
    showEl("household-quick-add", true);

    const name = splitFullName(member?.full_name || "");
    setVal("first_name", name.first_name);
    setVal("middle_name", name.middle_name);
    setVal("last_name", name.last_name);
    if (name.suffix) setVal("suffix", name.suffix);
    setVal("date_of_birth", member?.date_of_birth || "");
    setVal("sex", member?.sex || "");
    if (member?.date_of_birth) setVal("age", ageFromDob(member.date_of_birth));
    else if (member?.age !== null && member?.age !== undefined) setVal("age", member.age);
    setVal("relationship_to_head", member?.relation || "");

    if (household?.address) setVal("current_address", household.address);
    if (household?.barangay) setVal("barangay", household.barangay);

    selectedHouseholdExistingCount = Number(household?.total_member_count || 1);
    try { selectedHouseholdExistingCount = await loadHouseholdMemberLookup(household?.id); } catch (e) { console.warn(e); }
    const nameKey = householdNameKey([name.first_name, name.middle_name, name.last_name, name.suffix].join(" "));
    const replacesListedMember = !!nameKey && householdMemberLookup.some(m => !m.is_encoded && householdNamesMatch(m.full_name, nameKey));
    setVal("household_no", String(selectedHouseholdExistingCount + (replacesListedMember ? 0 : 1)));

    showStatus("resident-form-status", "Encoding household member: " + (member?.full_name || "Unnamed") + ". Basic details were pre-filled. Complete the remaining fields then save.", "info");
    if (typeof form._syncHouseholdRows === "function") form._syncHouseholdRows();
    if (typeof form._applyRules === "function") form._applyRules();
    if (typeof form._resetWizard === "function") form._resetWizard();
    document.getElementById("resident-modal")?.classList.remove("hidden");
    document.body.classList.add("modal-open");
  }

  // =========================
  // Open Resident Editor (fixes ALL field restoration bugs!)
  // =========================
  function setSelectOrOther(form, selectName, otherName, value) {
    const sel = form.elements.namedItem(selectName);
    const other = form.elements.namedItem(otherName);
    if (!sel) return;
    if (!value) { sel.value = ""; if (other) other.value = ""; return; }
    const opts = Array.from(sel.options || []).map(o => o.value || o.text);
    if (opts.includes(value)) {
      sel.value = value;
      if (other) other.value = "";
    } else {
      sel.value = "Other";
      if (other) other.value = value;
    }
  }

  async function openResidentEditor(id) {
    try {
      if (!db) throw new Error("Supabase not connected.");
      showStatus("mayor-status", "Loading resident record...", "info");
      const rec = await rpc("get_resident_by_id", { p_id: Number(id) });
      const form = document.getElementById("resident-form");
      if (!form || !rec) throw new Error("Record not found.");
      form.reset();
      if (typeof form._clearPhoto === "function") form._clearPhoto();
      latestDupMatches = [];
      showEl("duplicate-warning-box", false);
      showEl("duplicate-confirm-wrap", false);

      form.querySelector("#resident_id").value = rec.id || "";
      const set = (name, val) => {
        const el = form.elements.namedItem(name);
        if (!el || el.type === "checkbox" || el.type === "radio") return;
        el.value = val ?? "";
      };

      [
        "first_name", "middle_name", "last_name", "suffix", "sex", "date_of_birth", "age",
        "place_of_birth", "citizenship", "civil_status", "household_no", "relationship_to_head",
        "sector_membership", "organization_name", "organization_type", "current_address", "permanent_address",
        "years_residing", "months_residing", "date_started_residing", "previous_address",
        "residency_status", "housing_ownership", "residency_classification", "registered_voter", "contact_no",
        "philhealth_no", "philhealth_category", "pwd", "senior_citizen", "senior_id_no",
        "solo_parent", "solo_parent_registered", "solo_parent_id_no", "educational_attainment", "enrolled",
        "grade_year_level", "school_name", "school_location", "school_type", "workplace", "monthly_income",
        "blood_type", "pregnancy_status", "pregnancy_age", "pregnancy_category", "lactating_status",
        "lmp", "edc", "prenatal_checkups", "nutrition_status", "height_cm", "weight_kg", "bmi",
        "disaster_assistance_needed", "evacuation_accessible", "emergency_contact_name",
        "emergency_contact_relation", "emergency_contact_no", "wall_material", "roof_material", "floor_material",
        "cooking_fuel", "water_source", "gov_id_type", "gov_id_number", "municipal_id_no",
        "registration_reference_no", "registration_date", "registration_status", "remarks"
      ].forEach(k => set(k, rec[k]));

      set("resident_email", rec.email);
      // Restore kitchen/lutuan count from remarks tag
      const kcMatch = String(rec.remarks || "").match(/\[Kitchen\/Lutuan count:\s*([^\]]+)\]/i);
      set("kitchen_count", kcMatch ? kcMatch[1].trim() : "");
      if (kcMatch) set("remarks", String(rec.remarks || "").replace(/\s*\[Kitchen\/Lutuan count:[^\]]*\]\s*/g, " ").trim());

      // Normalize legacy mojibake monthly_income strings if any exist in DB
      if (rec.monthly_income) {
        const cleanIncome = String(rec.monthly_income)
          .replace(/â‚±/g, "₱")
          .replace(/â€“/g, "–")
          .replace(/â€”/g, "—");
        set("monthly_income", cleanIncome);
      }
      setSelectOrOther(form, "religion", "religion_other", rec.religion);
      setSelectOrOther(form, "proof_of_residency", "proof_of_residency_other", rec.proof_of_residency);
      setSelectOrOther(form, "occupation", "occupation_other", rec.occupation);

      // Parse address parts back into street / barangay / municipality / province
      const brgy = extractBarangay(rec.current_address, rec.barangay);
      if (brgy && brgy !== "-") set("barangay", brgy);
      const addrParts = String(rec.current_address || "").split(",").map(p => p.trim()).filter(Boolean);
      if (addrParts.length >= 4) {
        set("street", addrParts[0]);
        set("municipality", addrParts[2]);
        set("province", addrParts[3]);
      } else if (addrParts.length === 3 && brgy && addrParts[0].toLowerCase() !== brgy.toLowerCase()) {
        set("street", addrParts[0]);
      } else {
        set("municipality", "Agdangan");
        set("province", "Quezon");
      }

      // Restore PhilHealth selector
      set("has_philhealth", (rec.philhealth_no || rec.philhealth_category) ? "Yes" : "");

      // Restore Retired employment status
      if (String(rec.employment_status || "").startsWith("Retired - ")) {
        set("employment_status", "Retired");
        set("retired_from", String(rec.employment_status).slice(10));
      } else {
        set("employment_status", rec.employment_status);
      }

      // Restore LGBTQIA+ maternal opt-in
      const matChk = document.getElementById("maternal-applicable");
      if (matChk) matChk.checked = rec.sex === "LGBTQIA+" && !!(rec.pregnancy_status || rec.lactating_status);

      // Restore functional_difficulty_has + checkboxes
      const fdVal = String(rec.functional_difficulty || "").trim();
      if (!fdVal || fdVal === "No" || fdVal === "Prefer not to answer") {
        set("functional_difficulty_has", fdVal);
      } else {
        set("functional_difficulty_has", "Yes");
        const fdItems = fdVal.split(";").map(s => s.trim()).filter(Boolean);
        form.querySelectorAll('[name="functional_difficulty"]').forEach(el => { el.checked = fdItems.includes(el.value); });
      }

      // Restore multi-row PWD members
      const pwdWrap = document.getElementById("pwd-members-list");
      if (pwdWrap) {
        const names = String(rec.pwd_member_name || "").split(";").map(s => s.trim()).filter(Boolean);
        const ids = String(rec.pwd_id_no || "").split(";").map(s => s.trim());
        const regs = String(rec.pwd_registration || "").split(";").map(s => s.trim());
        pwdWrap.innerHTML = "";
        const count = Math.max(1, names.length, ids.filter(Boolean).length);
        for (let i = 0; i < count; i++) {
          addPwdRow({ name: names[i] || "", id: ids[i] || "", registration: regs[i] || "" });
        }
      }

      // Restore household info & members (preserves solo = 0 rows!)
      const headCheck = document.getElementById("is-household-head");
      if (headCheck) headCheck.checked = !!rec.is_household_head;
      set("household_id", rec.household_id || "");
      if (rec.household_id) {
        try {
          const hh = await rpc("get_household_by_id", { p_household_id: Number(rec.household_id) });
          const household = Array.isArray(hh) ? hh[0] : hh;
          set("household_code", household?.household_code || "");
          set("household_mode", "existing");
          showEl("household-existing-wrap", true);
          showEl("household-quick-add", true);
        } catch {}
        try { await loadHouseholdMemberLookup(rec.household_id, rec.id); }
        catch (err) { console.warn("Could not load existing household member details:", err.message || err); }
      } else {
        set("household_mode", "new");
        showEl("household-existing-wrap", false);
        showEl("household-quick-add", false);
      }

      const wrap = document.getElementById("household-members");
      if (wrap) {
        wrap.innerHTML = "";
        const members = Array.isArray(rec.household_members) ? rec.household_members : [];
        members.forEach(m => window.addHouseholdRow(m));
        const soloChk = document.getElementById("is-solo-household");
        if (soloChk) soloChk.checked = Number(rec.household_no || 1) === 1 && members.length === 0;
      }

      // Restore existing photo preview
      if (rec.photo_path && db) {
        try {
          const { data: signed, error } = await db.storage.from("resident-documents").createSignedUrl(rec.photo_path, 3600);
          const img = document.getElementById("photo-preview");
          const badge = document.getElementById("photo-source-badge");
          if (!error && signed?.signedUrl && img) {
            img.src = signed.signedUrl;
            img.style.display = "block";
            if (badge) { badge.textContent = "Existing saved photo (take a new photo to replace)."; badge.style.display = "block"; }
            showEl("clear-photo-btn", true);
          }
        } catch {}
      }

      // Restore checkboxes
      const setChecks = (name, arr) => {
        const vals = Array.isArray(arr) ? arr : [];
        form.querySelectorAll(`[name="${name}"]`).forEach(el => { el.checked = vals.includes(el.value); });
      };
      setChecks("disability_types", rec.disability_types);
      setChecks("senior_pension_source", rec.senior_pension_source);
      setChecks("assistance_programs", rec.assistance_programs);
      setChecks("financial_support_source", rec.financial_support_source);
      setChecks("disaster_assistance", rec.disaster_assistance);
      setChecks("special_evacuation", rec.special_evacuation);

      // Restore same-as-current address checkbox
      const sameAddr = document.getElementById("same-as-current-address");
      if (sameAddr) {
        const cur = (rec.current_address || "").trim();
        const perm = (rec.permanent_address || "").trim();
        sameAddr.checked = !!cur && cur === perm;
      }
      syncPermanentAddress();

      const hft = document.getElementById("height_ft");
      if (hft) {
        const cm = parseFloat(rec.height_cm);
        hft.value = (!isNaN(cm) && cm > 0) ? (cm / 30.48).toFixed(2) : "";
      }

      // Restore 21-A declarations (properly splits "Source - Detail"!)
      try {
        const { data: decls } = await db.from("service_declarations").select("*").eq("resident_id", rec.id);
        (decls || []).forEach(d => {
          const p = SVC_PREFIX_MAP[d.service_code];
          if (!p) return;
          set(p + "_received", d.received ? "Yes" : "No");
          set(p + "_date", d.date_last_received || "");
          const rawSrc = String(d.office_source || "").trim();
          if (rawSrc) {
            const parts = rawSrc.split(" - ");
            const sel = form.elements.namedItem(p + "_source");
            const det = form.elements.namedItem(p + "_source_detail");
            const opts = sel ? Array.from(sel.options || []).map(o => o.value) : [];
            if (opts.includes(parts[0])) {
              if (sel) sel.value = parts[0];
              if (det) det.value = parts.slice(1).join(" - ");
            } else {
              if (sel) sel.value = "Other";
              if (det) det.value = rawSrc;
            }
          }
        });
      } catch (e) { console.warn("Could not load 21-A declarations", e); }

      if (typeof form._syncHouseholdRows === "function") form._syncHouseholdRows();
      if (typeof form._applyRules === "function") form._applyRules();
      if (typeof form._resetWizard === "function") form._resetWizard();
      document.getElementById("resident-modal")?.classList.remove("hidden");
      document.body.classList.add("modal-open");
      showStatus("resident-form-status", `Editing resident record #${rec.id} (${rec.municipal_id_no || ""}). Make changes then save.`, "info");
      showStatus("mayor-status", "", "info");
    } catch (err) {
      console.error(err);
      showStatus("mayor-status", "Could not load record: " + (err.message || err), "danger");
    }
  }

  // =========================
  // Verified ID Cards
  // =========================
  function formatCardDate(value) {
    if (!value) return "-";
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value).toUpperCase();
    return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }).toUpperCase();
  }
  function cardValue(value) { return escapeHtml(value || "-"); }
  function idCardInitials(card) { return `${card.first_name?.[0] || ""}${card.last_name?.[0] || ""}`.toUpperCase() || "ID"; }
  function idCardMarkup(card, template) {
    const idNo = card.municipal_id_no || `AGD-${new Date().getFullYear()}-${String(card.id).padStart(5, "0")}`;
    const personName = `${card.first_name || ""} ${card.last_name || ""}`.trim();
    const photo = card.photo_url
      ? `<span class="id-template-photo"><img src="${escapeHtml(card.photo_url)}" alt="Resident photo"></span>`
      : `<span class="id-template-photo id-template-photo-fallback">${escapeHtml(idCardInitials(card))}</span>`;
    const watermarkPhoto = card.photo_url
      ? `<span class="id-template-watermark"><img src="${escapeHtml(card.photo_url)}" alt=""></span>` : "";
    const signature = card.signature_url
      ? `<span class="id-template-signature"><img src="${escapeHtml(card.signature_url)}" alt="Resident signature"></span>` : "";
    const values = {
      "{{recordId}}": String(card.id),
      "{{municipalId}}": cardValue(idNo),
      "{{lastName}}": cardValue(card.last_name),
      "{{firstName}}": cardValue(card.first_name),
      "{{middleName}}": cardValue(card.middle_name),
      "{{address}}": cardValue(card.current_address),
      "{{birthdate}}": cardValue(formatCardDate(card.date_of_birth)),
      "{{photo}}": photo,
      "{{watermarkPhoto}}": watermarkPhoto,
      "{{signature}}": signature,
      "{{sex}}": cardValue(card.sex),
      "{{bloodType}}": cardValue(card.blood_type),
      "{{civilStatus}}": cardValue(card.civil_status),
      "{{placeOfBirth}}": cardValue(card.place_of_birth),
      "{{citizenship}}": cardValue(card.citizenship),
      "{{householdNumber}}": cardValue(card.household_id_number),
      "{{emergencyContact}}": `${cardValue(card.emergency_contact_name)}<br>${cardValue(card.emergency_contact_no)}`,
      "{{dateIssued}}": cardValue(formatCardDate(card.date_issuance))
    };
    return Object.entries(values).reduce((html, [token, value]) => html.replaceAll(token, () => value), template);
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
        if (card.photo_path) {
          try {
            const { data: s } = await db.storage.from("resident-documents").createSignedUrl(card.photo_path, 3600);
            if (s?.signedUrl) card.photo_url = s.signedUrl;
          } catch {}
        }
        if (card.signature_path) {
          try {
            const { data: s } = await db.storage.from("resident-documents").createSignedUrl(card.signature_path, 3600);
            if (s?.signedUrl) card.signature_url = s.signedUrl;
          } catch {}
        }
      }));
      const templateResponse = await fetch("/assets/id_card_template.html");
      if (!templateResponse.ok) throw new Error("Could not load assets/id_card_template.html.");
      const template = await templateResponse.text();
      output.innerHTML = cards.map(card => idCardMarkup(card, template)).join("");
      showStatus("id-card-status", `${cards.length} verified municipal ID card${cards.length === 1 ? "" : "s"} generated. Use Print to save as PDF.`, "success");
    } catch (err) {
      showStatus("id-card-status", "Could not generate ID cards: " + (err.message || err), "danger");
    }
  }
  window.openIdCards = openIdCards;
  window.closeIdCardModal = function () {
    document.getElementById("id-card-modal")?.classList.add("hidden");
    document.body.classList.remove("modal-open");
  };
  window.printIdCards = async function () {
    const images = Array.from(document.querySelectorAll("#id-card-print img"));
    await Promise.all(images.map(img => img.decode?.().catch(() => {}) || Promise.resolve()));
    window.print();
  };

  // =========================
  // Admin Settings (live editable service_types for Mayor Super Admin)
  // =========================
  async function initSettings() {
    const s = requireSession();
    if (!s) return;
    const el = document.getElementById("settings-table");
    if (!el) return;
    if (!db) {
      showStatus("settings-status", "Supabase not connected. Showing default rules.", "warning");
      return;
    }
    try {
      const { data: rows, error } = await db.from("service_types").select("*").order("office").order("name");
      if (error) throw error;
      if (!rows?.length) { el.innerHTML = '<p class="empty-state">No service rules found. Run database/004_seed.sql.</p>'; return; }
      el.innerHTML = `<table class="data-table"><thead><tr><th>Service</th><th>Office</th><th>Interval Type</th><th>Months</th><th>Active</th><th>Notes</th><th>Save</th></tr></thead><tbody>${rows.map(d => `<tr data-st-row="${d.id}">
        <td><strong>${escapeHtml(d.name)}</strong><div class="muted">${escapeHtml(d.code)}</div></td>
        <td>${escapeHtml(String(d.office).toUpperCase())}</td>
        <td><select class="st-type" style="min-width:160px">${["months", "per_deceased_relative", "per_animal_12_months", "per_season", "per_disaster", "once", "none"].map(t => `<option value="${t}" ${d.interval_type === t ? "selected" : ""}>${t}</option>`).join("")}</select></td>
        <td><input type="number" class="st-months" min="0" style="width:76px" value="${escapeHtml(d.interval_months ?? "")}"></td>
        <td><label class="checkbox-inline" style="justify-content:center"><input type="checkbox" class="st-active" ${d.is_active ? "checked" : ""}><span>On</span></label></td>
        <td><input type="text" class="st-notes" style="min-width:190px" value="${escapeHtml(d.notes || "")}"></td>
        <td><button type="button" class="button button-primary" data-save-st="${d.id}">Save</button></td>
      </tr>`).join("")}</tbody></table>`;

      el.addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-save-st]");
        if (!btn) return;
        const id = Number(btn.getAttribute("data-save-st"));
        const tr = el.querySelector(`[data-st-row="${id}"]`);
        if (!tr) return;
        btn.disabled = true;
        try {
          await rpc("update_service_type_setting", {
            p_id: id,
            p_interval_type: tr.querySelector(".st-type").value,
            p_interval_months: tr.querySelector(".st-months").value ? Number(tr.querySelector(".st-months").value) : null,
            p_is_active: !!tr.querySelector(".st-active").checked,
            p_notes: tr.querySelector(".st-notes").value.trim() || null
          });
          showStatus("settings-status", "Service rule updated and recorded in audit log.", "success");
        } catch (err) {
          showStatus("settings-status", "Could not save rule: " + (err.message || err), "danger");
        } finally {
          btn.disabled = false;
        }
      });
    } catch (err) {
      showStatus("settings-status", "Could not load service rules: " + (err.message || err), "danger");
    }
  }
})();
