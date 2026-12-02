export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Majburiy Obuna Bot — Admin Panel</title>
  <style>
    :root {
      --bg: #0b1020;
      --surface: #121a2e;
      --surface-2: #192440;
      --border: #263459;
      --text: #eef2ff;
      --muted: #94a3b8;
      --primary: #3b82f6;
      --primary-hover: #2563eb;
      --success: #10b981;
      --warning: #f59e0b;
      --danger: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at top right, #162244 0%, var(--bg) 55%);
      color: var(--text);
      min-height: 100vh;
    }
    .container { max-width: 1180px; margin: 0 auto; padding: 24px 16px 64px; }
    header {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 12px; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-icon {
      width: 44px; height: 44px; border-radius: 12px;
      background: linear-gradient(135deg, #3b82f6, #8b5cf6);
      display: grid; place-items: center; font-size: 22px; font-weight: bold;
      box-shadow: 0 8px 24px rgba(59, 130, 246, 0.25);
    }
    h1 { margin: 0; font-size: 20px; }
    .sub { color: var(--muted); font-size: 13px; margin-top: 2px; }
    .stats-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 14px; margin-bottom: 24px;
    }
    .stat-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px;
    }
    .stat-label { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .04em; }
    .stat-value { font-size: 28px; font-weight: 700; margin-top: 6px; }
    .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; }
    .tab-btn {
      background: var(--surface); color: var(--muted); border: 1px solid var(--border);
      padding: 10px 16px; border-radius: 10px; cursor: pointer; font-weight: 600; font-size: 14px;
    }
    .tab-btn.active { background: var(--primary); color: #fff; border-color: var(--primary); }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
      padding: 20px; margin-bottom: 20px;
    }
    .card h2 { margin: 0 0 14px; font-size: 17px; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    input, textarea, select {
      background: var(--bg); color: var(--text); border: 1px solid var(--border);
      border-radius: 10px; padding: 10px 12px; font-size: 14px; outline: none;
    }
    input:focus, textarea:focus, select:focus { border-color: var(--primary); }
    .grow { flex: 1; min-width: 220px; }
    button {
      background: var(--primary); color: #fff; border: none; border-radius: 10px;
      padding: 10px 15px; font-weight: 600; font-size: 13px; cursor: pointer; transition: .15s;
    }
    button:hover { background: var(--primary-hover); }
    button.secondary { background: var(--surface-2); border: 1px solid var(--border); color: var(--text); }
    button.success { background: var(--success); }
    button.danger { background: var(--danger); }
    button.sm { padding: 6px 10px; font-size: 12px; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { text-align: left; padding: 12px 10px; border-bottom: 1px solid var(--border); font-size: 14px; }
    th { color: var(--muted); font-size: 12px; text-transform: uppercase; }
    .badge {
      display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600;
    }
    .badge-ok { background: rgba(16,185,129,.16); color: #34d399; }
    .badge-warn { background: rgba(245,158,11,.16); color: #fbbf24; }
    .badge-off { background: rgba(239,68,68,.16); color: #f87171; }
    .hidden { display: none !important; }
    .login-box {
      max-width: 390px; margin: 90px auto; background: var(--surface); border: 1px solid var(--border);
      border-radius: 16px; padding: 28px; box-shadow: 0 18px 40px rgba(0,0,0,.35);
    }
    .toast {
      position: fixed; bottom: 20px; right: 20px; background: var(--surface-2);
      border: 1px solid var(--primary); padding: 12px 18px; border-radius: 12px;
      font-size: 14px; z-index: 999; box-shadow: 0 10px 25px rgba(0,0,0,.4);
    }
    code { background: var(--bg); padding: 2px 6px; border-radius: 6px; font-size: 12px; color: #93c5fd; }
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(0,0,0,.65); display: grid; place-items: center; z-index: 500;
    }
    .modal {
      width: min(460px, 92vw); background: var(--surface); border: 1px solid var(--border);
      border-radius: 14px; padding: 20px;
    }
    .chk-item { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--border); }
  </style>
</head>
<body>
  <div id="loginView" class="login-box hidden">
    <h2 style="margin-top:0">🔐 Admin Panelga kirish</h2>
    <p class="sub" style="margin-bottom:16px">Davom etish uchun WEB_ADMIN_PASSWORD ni kiriting.</p>
    <div class="row" style="flex-direction:column; align-items:stretch">
      <input id="loginPassword" type="password" placeholder="Parol..." />
      <button onclick="doLogin()">Kirish</button>
    </div>
    <p id="loginErr" style="color:#f87171; font-size:13px; margin-bottom:0"></p>
  </div>

  <div id="appView" class="container hidden">
    <header>
      <div class="brand">
        <div class="brand-icon">🛡</div>
        <div>
          <h1>Majburiy Obuna Bot — Admin Panel</h1>
          <div class="sub">Guruhlar himoyasi, kanallar va sozlamalarni boshqarish</div>
        </div>
      </div>
      <div class="row">
        <button class="secondary" onclick="loadState()">🔄 Yangilash</button>
        <button class="secondary" onclick="doLogout()">Chiqish</button>
      </div>
    </header>

    <div class="stats-grid" id="statsGrid"></div>

    <div class="tabs">
      <button class="tab-btn active" onclick="switchTab('targets', this)">📢 Majburiy kanallar</button>
      <button class="tab-btn" onclick="switchTab('groups', this)">👥 Guruhlar</button>
      <button class="tab-btn" onclick="switchTab('settings', this)">⚙️ Sozlamalar</button>
      <button class="tab-btn" onclick="switchTab('admins', this)">👮 Adminlar</button>
      <button class="tab-btn" onclick="switchTab('logs', this)">📜 Loglar</button>
    </div>

    <section id="tab-targets" class="tab-panel">
      <div class="card">
        <h2>➕ Yangi kanal yoki guruh qo'shish</h2>
        <div class="row">
          <input id="targetInput" class="grow" placeholder="@username, https://t.me/... yoki -1001234567890" />
          <input id="targetLinkInput" class="grow" placeholder="Ixtiyoriy taklif havolasi (yopiq kanal uchun)" />
          <button onclick="addTarget()">Qo'shish</button>
        </div>
        <p class="sub" style="margin-top:8px">Eslatma: Bot obunani tekshirishi uchun qo'shilayotgan kanal/guruhda admin bo'lishi kerak.</p>
      </div>
      <div class="card">
        <h2>📢 Qo'shilgan kanallar va guruhlar</h2>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th>Nomi</th><th>ID / Link</th><th>Turi</th><th>Bot Admin</th><th>Holat</th><th>Amallar</th>
              </tr>
            </thead>
            <tbody id="targetsBody"></tbody>
          </table>
        </div>
      </div>
    </section>

    <section id="tab-groups" class="tab-panel hidden">
      <div class="card">
        <h2>👥 Bot qo'shilgan guruhlar</h2>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th>Guruh nomi</th><th>Huquqlar</th><th>Kanallar rejimi</th><th>Himoya</th><th>Amallar</th>
              </tr>
            </thead>
            <tbody id="groupsBody"></tbody>
          </table>
        </div>
      </div>
    </section>

    <section id="tab-settings" class="tab-panel hidden">
      <div class="card">
        <h2>⚙️ Himoya sozlamalari</h2>
        <div style="display:grid; gap:14px; max-width:680px">
          <label>
            <div class="sub" style="margin-bottom:6px">Jazo rejimi</div>
            <select id="setMode" style="width:100%">
              <option value="mute_and_delete">Xabarni o'chirish + Yozishni cheklash (Mute)</option>
              <option value="delete_only">Faqat xabarni o'chirish</option>
            </select>
          </label>
          <label>
            <div class="sub" style="margin-bottom:6px">Ogohlantirish xabarini avtomatik o'chirish (soniya, 0 = o'chirmaslik)</div>
            <input id="setAutoDel" type="number" min="0" style="width:100%" />
          </label>
          <label class="row">
            <input id="setWarnJoin" type="checkbox" />
            <span>Yangi a'zo guruhga kirgan zahoti tekshirish va ogohlantirish</span>
          </label>
          <label>
            <div class="sub" style="margin-bottom:6px">Ogohlantirish matni (<code>{user}</code>, <code>{channels}</code>, <code>{count}</code>)</div>
            <textarea id="setTemplate" rows="6" style="width:100%"></textarea>
          </label>
          <div class="row">
            <button onclick="saveSettings()">💾 Saqlash</button>
          </div>
        </div>
      </div>
    </section>

    <section id="tab-admins" class="tab-panel hidden">
      <div class="card">
        <h2>➕ Yangi admin qo'shish</h2>
        <div class="row">
          <input id="newAdminId" type="number" placeholder="Telegram User ID (masalan: 123456789)" class="grow" />
          <input id="newAdminName" placeholder="Ism (ixtiyoriy)" />
          <button onclick="addAdmin()">Qo'shish</button>
        </div>
      </div>
      <div class="card">
        <h2>👮 Adminlar ro'yxati</h2>
        <table>
          <thead><tr><th>ID</th><th>Ism / Username</th><th>Daraja</th><th>Amal</th></tr></thead>
          <tbody id="adminsBody"></tbody>
        </table>
      </div>
    </section>

    <section id="tab-logs" class="tab-panel hidden">
      <div class="card">
        <h2>📜 Oxirgi hodisalar (Logs)</h2>
        <div style="overflow-x:auto">
          <table>
            <thead><tr><th>Vaqt</th><th>Tur</th><th>Guruh</th><th>Tafsilot</th></tr></thead>
            <tbody id="logsBody"></tbody>
          </table>
        </div>
      </div>
    </section>
  </div>

  <div id="customTargetsModal" class="modal-backdrop hidden">
    <div class="modal">
      <h3 style="margin-top:0" id="modalGroupTitle">Maxsus kanallar</h3>
      <div id="modalTargetList"></div>
      <div class="row" style="justify-content:flex-end; margin-top:16px">
        <button onclick="closeCustomModal()">Yopish</button>
      </div>
    </div>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    let state = null;
    let activeGroupModal = null;

    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }
    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.remove('hidden');
      setTimeout(() => el.classList.add('hidden'), 3200);
    }
    async function api(path, method = 'GET', body = null) {
      const res = await fetch(path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : null,
      });
      if (res.status === 401) {
        document.getElementById('loginView').classList.remove('hidden');
        document.getElementById('appView').classList.add('hidden');
        throw new Error('Unauthorized');
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Xatolik yuz berdi');
      return data;
    }
    async function doLogin() {
      const password = document.getElementById('loginPassword').value;
      document.getElementById('loginErr').textContent = '';
      try {
        await api('/api/login', 'POST', { password });
        document.getElementById('loginView').classList.add('hidden');
        document.getElementById('appView').classList.remove('hidden');
        await loadState();
      } catch (e) {
        document.getElementById('loginErr').textContent = e.message;
      }
    }
    async function doLogout() {
      await api('/api/logout', 'POST');
      location.reload();
    }
    function switchTab(name, btn) {
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.getElementById('tab-' + name).classList.remove('hidden');
      btn.classList.add('active');
    }
    async function loadState() {
      try {
        state = await api('/api/state');
        document.getElementById('loginView').classList.add('hidden');
        document.getElementById('appView').classList.remove('hidden');
        render();
      } catch {}
    }
    function render() {
      const s = state.stats;
      document.getElementById('statsGrid').innerHTML = [
        ['Faol kanallar', s.activeTargets + ' / ' + s.totalTargets],
        ['Faol guruhlar', s.activeGroups + ' / ' + s.totalGroups],
        ['Bloklangan xabarlar', s.blockedMessages],
        ['Hozir cheklangan', s.currentlyMutedCount],
        ['Tasdiqlanganlar', s.verifiedUsers + s.autoUnmutedUsers],
      ].map(([l, v]) => '<div class="stat-card"><div class="stat-label">' + l + '</div><div class="stat-value">' + v + '</div></div>').join('');

      document.getElementById('targetsBody').innerHTML = state.targets.length === 0
        ? '<tr><td colspan="6" style="color:var(--muted)">Hozircha kanallar yo\\'q</td></tr>'
        : state.targets.map(t => '<tr>' +
            '<td><b>' + esc(t.title) + '</b></td>' +
            '<td><code>' + esc(t.chatId) + '</code><br><small style="color:var(--muted)">' + esc(t.inviteLink || (t.username ? 'https://t.me/' + t.username : 'Havola yo\\'q')) + '</small></td>' +
            '<td>' + esc(t.chatType) + '</td>' +
            '<td>' + (t.botIsAdmin ? '<span class="badge badge-ok">Admin</span>' : '<span class="badge badge-warn">Admin emas</span>') + '</td>' +
            '<td>' + (t.isActive ? '<span class="badge badge-ok">Faol</span>' : '<span class="badge badge-off">O\\'chiq</span>') + '</td>' +
            '<td class="row">' +
              '<button class="sm secondary" onclick="toggleTarget(' + t.id + ',' + (!t.isActive) + ')">' + (t.isActive ? 'O\\'chirish' : 'Yoqish') + '</button>' +
              '<button class="sm secondary" onclick="editTargetLink(' + t.id + ',\\'' + esc(t.inviteLink || '') + '\\')">Havola</button>' +
              '<button class="sm danger" onclick="deleteTarget(' + t.id + ')">O\\'chirish</button>' +
            '</td></tr>').join('');

      document.getElementById('groupsBody').innerHTML = state.groups.length === 0
        ? '<tr><td colspan="5" style="color:var(--muted)">Bot hali hech qaysi guruhga qo\\'shilmagan</td></tr>'
        : state.groups.map(g => '<tr>' +
            '<td><b>' + esc(g.title) + '</b><br><code>' + esc(g.chatId) + '</code></td>' +
            '<td>' + (g.botIsAdmin && g.canDeleteMessages && g.canRestrictMembers
              ? '<span class="badge badge-ok">To\\'liq huquq</span>'
              : '<span class="badge badge-warn">Delete: ' + (g.canDeleteMessages ? 'Ha' : 'Yo\\'q') + ' / Mute: ' + (g.canRestrictMembers ? 'Ha' : 'Yo\\'q') + '</span>') + '</td>' +
            '<td>' + (g.useGlobalTargets ? '🌐 Umumiy' : '🎯 Maxsus (' + (g.customTargetIds?.length || 0) + ')') + '</td>' +
            '<td>' + (g.isEnabled ? '<span class="badge badge-ok">Yoqilgan</span>' : '<span class="badge badge-off">O\\'chirilgan</span>') + '</td>' +
            '<td class="row">' +
              '<button class="sm secondary" onclick="toggleGroup(' + JSON.stringify(g.chatId) + ',' + (!g.isEnabled) + ')">' + (g.isEnabled ? 'O\\'chirish' : 'Yoqish') + '</button>' +
              '<button class="sm secondary" onclick="toggleGroupMode(' + JSON.stringify(g.chatId) + ',' + (!g.useGlobalTargets) + ')">' + (g.useGlobalTargets ? 'Maxsusga o\\'tish' : 'Umumiyga o\\'tish') + '</button>' +
              (!g.useGlobalTargets ? '<button class="sm" onclick="openCustomModal(' + JSON.stringify(g.chatId) + ')">Kanallar</button>' : '') +
              '<button class="sm secondary" onclick="refreshGroup(' + JSON.stringify(g.chatId) + ')">Tekshirish</button>' +
            '</td></tr>').join('');

      document.getElementById('setMode').value = state.settings.enforcementMode;
      document.getElementById('setAutoDel').value = state.settings.autoDeleteSeconds;
      document.getElementById('setWarnJoin').checked = state.settings.warnOnJoin;
      document.getElementById('setTemplate').value = state.settings.warningTemplate;

      document.getElementById('adminsBody').innerHTML = state.admins.map(a => '<tr>' +
        '<td><code>' + a.userId + '</code></td>' +
        '<td>' + esc(a.username ? '@' + a.username : (a.fullName || '-')) + '</td>' +
        '<td>' + (a.isSuper ? '<span class="badge badge-ok">Super Admin</span>' : '<span class="badge badge-warn">Admin</span>') + '</td>' +
        '<td>' + (a.isSuper ? '-' : '<button class="sm danger" onclick="removeAdmin(' + a.userId + ')">O\\'chirish</button>') + '</td>' +
        '</tr>').join('');

      document.getElementById('logsBody').innerHTML = state.logs.map(l => '<tr>' +
        '<td><code>' + esc(l.createdAt.replace('T',' ').slice(0,19)) + '</code></td>' +
        '<td><span class="badge badge-warn">' + esc(l.eventType) + '</span></td>' +
        '<td><code>' + esc(l.groupChatId || '-') + '</code></td>' +
        '<td>' + esc(l.details) + '</td>' +
        '</tr>').join('');
    }
    async function addTarget() {
      const rawInput = document.getElementById('targetInput').value.trim();
      const inviteLink = document.getElementById('targetLinkInput').value.trim();
      if (!rawInput) return showToast('Kanal manzilini kiriting');
      try {
        const res = await api('/api/targets', 'POST', { rawInput, inviteLink });
        document.getElementById('targetInput').value = '';
        document.getElementById('targetLinkInput').value = '';
        showToast(res.warning || 'Kanal muvaffaqiyatli qo\\'shildi!');
        await loadState();
      } catch (e) { showToast(e.message); }
    }
    async function toggleTarget(id, active) {
      await api('/api/targets/' + id, 'PATCH', { isActive: active });
      showToast('Yangilandi'); await loadState();
    }
    async function editTargetLink(id, current) {
      const inviteLink = prompt('Yangi taklif havolasi (https://t.me/...):', current);
      if (inviteLink === null) return;
      await api('/api/targets/' + id, 'PATCH', { inviteLink });
      showToast('Havola saqlandi'); await loadState();
    }
    async function deleteTarget(id) {
      if (!confirm('Haqiqatan ham o\\'chirilsinmi?')) return;
      await api('/api/targets/' + id, 'DELETE');
      showToast('O\\'chirildi'); await loadState();
    }
    async function toggleGroup(chatId, enabled) {
      await api('/api/groups/' + encodeURIComponent(chatId), 'PATCH', { isEnabled: enabled });
      showToast('Guruh yangilandi'); await loadState();
    }
    async function toggleGroupMode(chatId, useGlobalTargets) {
      await api('/api/groups/' + encodeURIComponent(chatId), 'PATCH', { useGlobalTargets });
      showToast('Rejim yangilandi'); await loadState();
    }
    async function refreshGroup(chatId) {
      await api('/api/groups/' + encodeURIComponent(chatId) + '/refresh', 'POST');
      showToast('Huquqlar tekshirildi'); await loadState();
    }
    function openCustomModal(chatId) {
      activeGroupModal = chatId;
      const g = state.groups.find(x => x.chatId === chatId);
      document.getElementById('modalGroupTitle').textContent = g.title + ' — Maxsus kanallar';
      const set = new Set(g.customTargetIds || []);
      document.getElementById('modalTargetList').innerHTML = state.targets.map(t =>
        '<label class="chk-item"><input type="checkbox" ' + (set.has(t.id) ? 'checked' : '') +
        ' onchange="toggleCustomTarget(' + JSON.stringify(chatId) + ',' + t.id + ')" /><span>' + esc(t.title) + '</span></label>'
      ).join('');
      document.getElementById('customTargetsModal').classList.remove('hidden');
    }
    async function toggleCustomTarget(chatId, targetId) {
      await api('/api/groups/' + encodeURIComponent(chatId) + '/targets/' + targetId, 'POST');
      await loadState();
    }
    function closeCustomModal() {
      document.getElementById('customTargetsModal').classList.add('hidden');
    }
    async function saveSettings() {
      await api('/api/settings', 'PUT', {
        enforcementMode: document.getElementById('setMode').value,
        autoDeleteSeconds: Number(document.getElementById('setAutoDel').value),
        warnOnJoin: document.getElementById('setWarnJoin').checked,
        warningTemplate: document.getElementById('setTemplate').value,
      });
      showToast('Sozlamalar saqlandi!'); await loadState();
    }
    async function addAdmin() {
      const userId = Number(document.getElementById('newAdminId').value);
      const fullName = document.getElementById('newAdminName').value.trim();
      if (!userId) return showToast('Yaroqli User ID kiriting');
      await api('/api/admins', 'POST', { userId, fullName });
      document.getElementById('newAdminId').value = '';
      document.getElementById('newAdminName').value = '';
      showToast('Admin qo\\'shildi'); await loadState();
    }
    async function removeAdmin(userId) {
      if (!confirm('Admin o\\'chirilsinmi?')) return;
      try {
        await api('/api/admins/' + userId, 'DELETE');
        showToast('Admin o\\'chirildi'); await loadState();
      } catch (e) { showToast(e.message); }
    }
    loadState();
  </script>
</body>
</html>`;
}
