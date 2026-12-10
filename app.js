(() => {
  const STORAGE_KEY = 'pixelogico_studio_config_v1';
  const DEFAULT_CONFIG = {
    owner: 'angeliraac0604',
    repo: 'pixelogico-autopost',
    token: '',
  };

  const state = {
    config: loadConfig(),
    connected: false,
    selectedPillar: '',
    selectedRefineMode: 'pointers',
    historySort: 'recent',
    drafts: [],
    activeDraftId: null,
    activeDraftDetail: null,
    activeDraftImageUrl: null,
    history: null,
    analytics: null,
    busy: false,
    deferredInstallPrompt: null,
  };

  const $ = (id) => document.getElementById(id);

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_CONFIG };
      return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  function saveConfig(cfg) {
    state.config = { ...DEFAULT_CONFIG, ...cfg };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.config));
  }

  function toUtf8Base64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function fromUtf8Base64(b64) {
    const clean = String(b64 || '').replace(/\n/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  let toastTimer = null;
  function showToast(msg, duration = 3400) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function switchTab(tabName) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
    const view = $(`view-${tabName}`);
    const nav = document.querySelector(`.nav-item[data-tab="${tabName}"]`);
    if (view) view.classList.add('active');
    if (nav) nav.classList.add('active');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // === CLIENTE GITHUB API ===
  async function ghRequest(apiPath, options = {}) {
    const { owner, repo, token } = state.config;
    if (!token) {
      throw new Error('Configura tu token de GitHub primero (icono ⚙ arriba).');
    }
    const url = apiPath.startsWith('http')
      ? apiPath
      : `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${apiPath}`;

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: options.accept || 'application/vnd.github+json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    };

    const res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });

    if (options.rawBlob) {
      if (!res.ok) throw new Error(`Error al descargar archivo (${res.status})`);
      return res.blob();
    }

    if (res.status === 204) return null;
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const msg = data?.message || `HTTP ${res.status}`;
      throw new Error(`GitHub API: ${msg}`);
    }
    return data;
  }

  async function ghReadJsonFile(filePath) {
    const res = await ghRequest(`/contents/${filePath}?ref=main&t=${Date.now()}`);
    const decoded = fromUtf8Base64(res.content);
    return JSON.parse(decoded);
  }

  async function ghReadImageBlobUrl(filePath) {
    const blob = await ghRequest(`/contents/${filePath}?ref=main&t=${Date.now()}`, {
      accept: 'application/vnd.github.raw+json',
      rawBlob: true,
    });
    return URL.createObjectURL(blob);
  }

  async function dispatchAndWait({ workflowFile, inputs, progressLabel }) {
    const startedAt = Date.now();
    let timerId = null;

    const showProgress = (pct, title, sub, log) => {
      $('jobProgressCard').classList.remove('hidden');
      $('jobProgressBar').style.width = `${pct}%`;
      if (title) $('jobProgressTitle').textContent = title;
      if (sub) $('jobProgressSub').textContent = sub;
      if (log) $('jobStepLog').textContent = log;
    };

    timerId = setInterval(() => {
      const secs = Math.floor((Date.now() - startedAt) / 1000);
      $('jobElapsed').textContent = `${secs}s`;
    }, 1000);

    try {
      showProgress(12, progressLabel, 'Enviando instrucción a GitHub Actions...', '1/4 · Disparando workflow en la nube...');
      await ghRequest(`/actions/workflows/${workflowFile}/dispatches`, {
        method: 'POST',
        body: { ref: 'main', inputs },
      });

      // Esperar a encontrar la ejecución recién creada
      let run = null;
      for (let attempt = 0; attempt < 25; attempt++) {
        await new Promise((r) => setTimeout(r, 2500));
        const data = await ghRequest(
          `/actions/workflows/${workflowFile}/runs?event=workflow_dispatch&per_page=5&t=${Date.now()}`,
        );
        const candidates = data?.workflow_runs || [];
        run = candidates.find((r) => Date.parse(r.created_at) >= startedAt - 15000);
        if (run) break;
      }

      if (!run) {
        throw new Error('GitHub tardó demasiado en iniciar el workflow. Revisa la pestaña Actions.');
      }

      // Monitorear estado hasta completar
      for (let poll = 0; poll < 60; poll++) {
        const current = await ghRequest(`/actions/runs/${run.id}?t=${Date.now()}`);
        if (current.status === 'queued') {
          showProgress(28, progressLabel, 'Esperando servidor Ubuntu gratuito...', '2/4 · En cola de GitHub Actions...');
        } else if (current.status === 'in_progress') {
          const pct = Math.min(88, 42 + poll * 4);
          showProgress(pct, progressLabel, 'Procesando con Gemini + Chrome headless...', '3/4 · Generando contenido y renderizando PNG...');
        } else if (current.status === 'completed') {
          if (current.conclusion === 'success') {
            showProgress(100, '¡Listo!', 'Sincronizando resultado con tu app...', '4/4 · Completado con éxito.');
            return current;
          }
          throw new Error(`El workflow terminó con estado "${current.conclusion}". Revisa los logs en GitHub Actions.`);
        }
        await new Promise((r) => setTimeout(r, 3000));
      }

      throw new Error('Tiempo de espera agotado verificando el workflow.');
    } finally {
      clearInterval(timerId);
    }
  }

  // === CARGA DE DATOS (BORRADORES + HISTORIAL) ===
  function setConnectionStatus(ok, text) {
    state.connected = ok;
    const pill = $('statusPill');
    pill.classList.toggle('connected', ok);
    pill.classList.toggle('disconnected', !ok);
    $('statusText').textContent = text;
  }

  async function refreshAll({ silent = false } = {}) {
    if (!state.config.token) {
      setConnectionStatus(false, 'Conectar');
      return;
    }

    try {
      const repoInfo = await ghRequest('');
      setConnectionStatus(true, repoInfo.name ? 'Conectado' : 'OK');

      const [draftsIndex, history, analytics] = await Promise.all([
        ghReadJsonFile('data/drafts/index.json').catch(() => []),
        ghReadJsonFile('data/history.json').catch(() => ({ nextCardNumber: 1, posts: [] })),
        ghReadJsonFile('data/analytics.json').catch(() => null),
      ]);

      state.drafts = Array.isArray(draftsIndex) ? draftsIndex : [];
      state.history = history;
      state.analytics = analytics;

      renderDraftsBadge();
      renderAnalytics();
      renderHistory();
      await renderDraftsWorkspace();

      if (!silent) showToast('✅ Datos sincronizados');
    } catch (err) {
      setConnectionStatus(false, 'Error');
      if (!silent) showToast(`❌ ${err.message}`, 4500);
    }
  }

  function renderDraftsBadge() {
    const badge = $('draftsBadge');
    const count = state.drafts.length;
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count === 0);
  }

  async function renderDraftsWorkspace() {
    if (state.drafts.length === 0) {
      $('draftsEmpty').classList.remove('hidden');
      $('draftWorkspace').classList.add('hidden');
      state.activeDraftId = null;
      state.activeDraftDetail = null;
      return;
    }

    $('draftsEmpty').classList.add('hidden');
    $('draftWorkspace').classList.remove('hidden');

    if (!state.activeDraftId || !state.drafts.some((d) => d.draftId === state.activeDraftId)) {
      state.activeDraftId = state.drafts[0].draftId;
    }

    const selectorRow = $('draftSelectorRow');
    if (state.drafts.length > 1) {
      selectorRow.classList.remove('hidden');
      selectorRow.innerHTML = state.drafts
        .map(
          (d) =>
            `<button type="button" class="draft-tab-btn ${d.draftId === state.activeDraftId ? 'active' : ''}" data-draft-id="${d.draftId}">#${String(d.cardNumber || 0).padStart(3, '0')} · ${escapeHtml(d.topicTitle || d.draftId).slice(0, 22)}</button>`,
        )
        .join('');
      selectorRow.querySelectorAll('.draft-tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activeDraftId = btn.dataset.draftId;
          renderDraftsWorkspace();
        });
      });
    } else {
      selectorRow.classList.add('hidden');
    }

    await loadActiveDraftDetail(state.activeDraftId);
  }

  async function loadActiveDraftDetail(draftId) {
    try {
      const detail = await ghReadJsonFile(`data/drafts/${draftId}/post.json`);
      state.activeDraftDetail = detail;

      $('draftPillarBadge').textContent = `${detail.pillarLabel || 'FICHA'} · #${String(detail.cardNumber || 0).padStart(3, '0')}`;
      $('draftCaptionInput').value = detail.caption || '';
      updateCaptionCounter();

      const dt = detail.createdAt ? new Date(detail.createdAt).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }) : '';
      $('draftCreatedLabel').textContent = dt ? `Generada ${dt}` : 'Pendiente';

      if (state.activeDraftImageUrl) {
        URL.revokeObjectURL(state.activeDraftImageUrl);
      }
      const imgUrl = await ghReadImageBlobUrl(`data/drafts/${draftId}/card.png`);
      state.activeDraftImageUrl = imgUrl;
      $('draftPreviewImg').src = imgUrl;
      $('lightboxImg').src = imgUrl;
      renderRefineQuickChips(detail);
    } catch (err) {
      showToast(`❌ Error cargando borrador: ${err.message}`, 4500);
    }
  }

  function renderRefineQuickChips(detail) {
    const wrap = $('refineQuickChips');
    if (!wrap) return;
    const parts = Array.isArray(detail?.parts) ? detail.parts.slice(0, 4) : [];
    const chips = [
      ...parts.map((p) => ({
        label: `🎯 Flecha: ${p.name}`,
        text: `Investiga la anatomía real del objeto y corrige la flecha de "${p.name}" para que apunte exactamente a esa pieza en la imagen.`,
      })),
      {
        label: '🎯 Revisar las 4 flechas',
        text: 'Verifica las 4 piezas y mueve cualquier flecha que no esté apuntando con exactitud a su pieza real, sin cambiar la imagen.',
      },
      {
        label: '🎨 Hacer corte más visible',
        text: 'Conserva el mismo diseño y ángulo, pero abre un poco más el corte transversal para que se vean con más claridad las piezas internas.',
      },
    ];
    wrap.innerHTML = chips
      .map(
        (c, i) =>
          `<button type="button" class="chip" data-chip-idx="${i}">${escapeHtml(c.label)}</button>`,
      )
      .join('');
    wrap.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = chips[Number(btn.dataset.chipIdx)];
        if (item) {
          $('refineFeedbackInput').value = item.text;
          $('refineFeedbackInput').focus();
        }
      });
    });
  }

  function updateCaptionCounter() {
    const len = $('draftCaptionInput').value.length;
    $('captionCharCount').textContent = `${len} caracteres`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('es-MX');
  }

  function renderAnalytics() {
    const a = state.analytics;
    if (!a) {
      $('statFollowers').textContent = '—';
      $('kpiViews').textContent = '0';
      $('kpiShares').textContent = '0';
      $('kpiReactions').textContent = '0';
      $('kpiComments').textContent = '0';
      $('analyticsSyncedAt').textContent = 'Toca "Sincronizar" para traer datos de Facebook';
      $('insightsScopeHint').classList.add('hidden');
      $('pillarRankingList').innerHTML = '';
      return;
    }

    $('statFollowers').textContent = formatNumber(a.page?.followers ?? 0);
    $('kpiViews').textContent = formatNumber(a.totals?.views ?? 0);
    $('kpiShares').textContent = formatNumber(a.totals?.shares ?? 0);
    $('kpiReactions').textContent = formatNumber(a.totals?.reactions ?? 0);
    $('kpiComments').textContent = formatNumber(a.totals?.comments ?? 0);

    const syncDate = a.syncedAt
      ? new Date(a.syncedAt).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })
      : '';
    $('analyticsSyncedAt').textContent = syncDate ? `Actualizado: ${syncDate}` : 'Actualizado';

    $('insightsScopeHint').classList.toggle('hidden', Boolean(a.hasReadInsights));
    $('strategySummary').textContent = a.strategySummary || '';

    const ranking = Array.isArray(a.pillarRanking) ? a.pillarRanking : [];
    const maxScore = Math.max(1, ...ranking.map((r) => Number(r.avgScore || 0)));
    const maxPosts = Math.max(1, ...ranking.map((r) => Number(r.postsCount || 0)));

    $('pillarRankingList').innerHTML = ranking
      .map((r) => {
        const widthPct = a.hasSignal
          ? Math.max(8, Math.round(((r.avgScore || 0) / maxScore) * 100))
          : Math.max(8, Math.round(((r.postsCount || 0) / maxPosts) * 100));
        const statText = a.hasSignal
          ? `Score ${r.avgScore} · 👁️${r.views} · 🔁${r.shares}`
          : `${r.postsCount} ficha${r.postsCount === 1 ? '' : 's'}`;
        return `
          <div class="pbar-row">
            <div class="pbar-head">
              <span class="pbar-name">${escapeHtml(r.label)}</span>
              <span class="pbar-stat">${escapeHtml(statText)}</span>
            </div>
            <div class="pbar-track">
              <div class="pbar-fill" style="width:${widthPct}%;background:${r.accent || '#FFB800'};"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderHistory() {
    const history = state.history || { nextCardNumber: 1, posts: [] };
    let posts = [...(history.posts || [])];

    if (state.historySort === 'top') {
      posts.sort(
        (a, b) =>
          (b.metrics?.engagementScore || 0) - (a.metrics?.engagementScore || 0) ||
          (b.metrics?.views || 0) - (a.metrics?.views || 0) ||
          (b.cardNumber || 0) - (a.cardNumber || 0),
      );
    } else if (state.historySort === 'shares') {
      posts.sort(
        (a, b) =>
          (b.metrics?.shares || 0) - (a.metrics?.shares || 0) ||
          (b.metrics?.engagementScore || 0) - (a.metrics?.engagementScore || 0),
      );
    } else if (state.historySort === 'reactions') {
      posts.sort(
        (a, b) =>
          (b.metrics?.reactions || 0) - (a.metrics?.reactions || 0) ||
          (b.metrics?.comments || 0) - (a.metrics?.comments || 0),
      );
    } else {
      posts.reverse();
    }

    $('statTotal').textContent = String(posts.length);
    $('statNext').textContent = `#${String(history.nextCardNumber || 1).padStart(3, '0')}`;

    const list = $('historyList');
    if (posts.length === 0) {
      list.innerHTML = `<div class="panel empty-panel"><p class="section-desc">Aún no hay publicaciones registradas en el historial.</p></div>`;
      return;
    }

    list.innerHTML = posts
      .map((p) => {
        const num = String(p.cardNumber || 0).padStart(3, '0');
        const isScheduled = p.status === 'scheduled';
        const statusText = isScheduled ? 'PROGRAMADA' : 'PUBLICADA';
        const dateRaw = p.scheduledFor || p.publishedAt || p.recordedAt;
        const dateText = dateRaw
          ? new Date(dateRaw).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
          : '';
        let fbLink = 'https://www.facebook.com/pixelogico';
        if (p.fbPostId && p.fbPostId.includes('_')) {
          const [pageId, postId] = p.fbPostId.split('_');
          fbLink = `https://www.facebook.com/${pageId}/posts/${postId}`;
        }

        const m = p.metrics || {};
        const verdict = m.verdict || 'growing';
        const verdictLabel =
          verdict === 'top' ? '🔥 TOP' : verdict === 'good' ? '✅ BIEN' : '📊 NUEVA';

        return `
          <article class="history-item">
            <div class="history-top">
              <span class="history-num">FICHA #${num}</span>
              <div style="display:flex;gap:6px;align-items:center;">
                <span class="verdict-pill ${verdict}">${verdictLabel}</span>
                <span class="status-tag ${isScheduled ? 'scheduled' : 'published'}">${statusText}</span>
              </div>
            </div>
            <div class="history-title">${escapeHtml(p.topicTitle || p.headline || 'Publicación Pixelógico')}</div>
            <div class="post-metrics-bar">
              <span>👁️ ${formatNumber(m.views || 0)}</span>
              <span>❤️ ${formatNumber(m.reactions || 0)}</span>
              <span>💬 ${formatNumber(m.comments || 0)}</span>
              <span>🔁 ${formatNumber(m.shares || 0)}</span>
            </div>
            <div class="history-foot">
              <span class="muted-xs">${escapeHtml(dateText)}</span>
              <a class="fb-open-link" href="${fbLink}" target="_blank" rel="noopener">Ver en Facebook ↗</a>
            </div>
          </article>
        `;
      })
      .join('');
  }

  // === ACCIONES DEL USUARIO ===
  function setButtonsBusy(busy) {
    state.busy = busy;
    [
      'generateBtn',
      'smartGenerateBtn',
      'smartFromHistoryBtn',
      'syncAnalyticsBtn',
      'surpriseBtn',
      'approvePublishBtn',
      'openScheduleBtn',
      'confirmScheduleBtn',
      'regenerateBtn',
      'confirmRefineBtn',
      'discardBtn',
    ].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = busy;
    });
  }

  async function handleGenerate({ topic, pillar, existingDraftId = null, smartMode = false }) {
    if (!state.config.token) {
      openSettingsModal();
      return;
    }
    if (state.busy) return;

    const draftId = existingDraftId || `draft-${Date.now()}`;
    setButtonsBusy(true);
    switchTab('create');

    try {
      await dispatchAndWait({
        workflowFile: 'app-generate-draft.yml',
        inputs: {
          draft_id: draftId,
          topic: topic || '',
          pillar: pillar || '',
          smart_mode: smartMode ? 'true' : 'false',
        },
        progressLabel: smartMode
          ? 'Analizando tus top posts y generando idea ganadora...'
          : existingDraftId
            ? 'Regenerando borrador con IA...'
            : 'Generando nueva vista previa...',
      });

      state.activeDraftId = draftId;
      await refreshAll({ silent: true });
      $('jobProgressCard').classList.add('hidden');
      switchTab('drafts');
      showToast('✨ ¡Vista previa lista para tu autorización!');
    } catch (err) {
      $('jobProgressCard').classList.add('hidden');
      showToast(`❌ ${err.message}`, 5500);
    } finally {
      setButtonsBusy(false);
    }
  }

  async function handleSyncAnalytics() {
    if (!state.config.token) {
      openSettingsModal();
      return;
    }
    if (state.busy) return;

    setButtonsBusy(true);
    const btn = $('syncAnalyticsBtn');
    const prevText = btn.textContent;
    btn.textContent = '⏳ Sincronizando...';

    try {
      await dispatchAndWait({
        workflowFile: 'app-sync-analytics.yml',
        inputs: {},
        progressLabel: 'Sincronizando estadísticas desde Facebook...',
      });
      $('jobProgressCard').classList.add('hidden');
      await refreshAll({ silent: true });
      switchTab('history');
      showToast('📊 ¡Métricas de Facebook actualizadas!');
    } catch (err) {
      $('jobProgressCard').classList.add('hidden');
      showToast(`❌ ${err.message}`, 5000);
    } finally {
      btn.textContent = prevText;
      setButtonsBusy(false);
    }
  }

  async function handleRefineDraft() {
    if (!state.activeDraftDetail || state.busy) return;
    if (!state.config.token) {
      openSettingsModal();
      return;
    }
    const draftId = state.activeDraftDetail.draftId;
    const mode = state.selectedRefineMode || 'pointers';
    const feedback = $('refineFeedbackInput').value.trim();

    if ((mode === 'pointers' || mode === 'edit-image') && !feedback) {
      showToast('Escribe brevemente qué quieres corregir o elige una sugerencia.');
      $('refineFeedbackInput').focus();
      return;
    }

    const labels = {
      pointers: 'Corrigiendo flechas y etiquetas (misma imagen 3D)...',
      'edit-image': 'Editando imagen 3D conservando el diseño...',
      full: 'Regenerando borrador completo con tu indicación...',
    };

    setButtonsBusy(true);
    $('refineBox').classList.add('hidden');
    switchTab('create');

    try {
      await dispatchAndWait({
        workflowFile: 'app-refine-draft.yml',
        inputs: {
          draft_id: draftId,
          mode,
          feedback_b64: feedback ? toUtf8Base64(feedback) : '',
        },
        progressLabel: labels[mode] || 'Aplicando ajuste...',
      });

      state.activeDraftId = draftId;
      $('refineFeedbackInput').value = '';
      await refreshAll({ silent: true });
      $('jobProgressCard').classList.add('hidden');
      switchTab('drafts');
      showToast('✅ ¡Ajuste aplicado! Revisa la nueva vista previa.');
    } catch (err) {
      $('jobProgressCard').classList.add('hidden');
      showToast(`❌ ${err.message}`, 5500);
    } finally {
      setButtonsBusy(false);
    }
  }

  async function handleDraftDecision(action, scheduledIso = '') {
    if (!state.activeDraftDetail || state.busy) return;
    const draftId = state.activeDraftDetail.draftId;
    const editedCaption = $('draftCaptionInput').value.trim();

    if (action === 'publish') {
      const ok = window.confirm('¿Autorizas publicar esta ficha AHORA MISMO en tu página de Facebook Pixelógico?');
      if (!ok) return;
    } else if (action === 'discard') {
      const ok = window.confirm('¿Descartar este borrador? No se publicará ni se guardará en el historial.');
      if (!ok) return;
    }

    setButtonsBusy(true);
    switchTab('create');

    const labels = {
      publish: 'Publicando en Facebook Pixelógico...',
      schedule: 'Programando en Meta Business Suite...',
      discard: 'Descartando borrador...',
    };

    try {
      await dispatchAndWait({
        workflowFile: 'app-publish-draft.yml',
        inputs: {
          draft_id: draftId,
          action,
          caption_b64: action === 'discard' ? '' : toUtf8Base64(editedCaption),
          scheduled_iso: action === 'schedule' ? scheduledIso : '',
        },
        progressLabel: labels[action],
      });

      $('scheduleBox').classList.add('hidden');
      $('jobProgressCard').classList.add('hidden');
      await refreshAll({ silent: true });

      if (action === 'discard') {
        showToast('🗑️ Borrador descartado');
        switchTab(state.drafts.length > 0 ? 'drafts' : 'create');
      } else if (action === 'schedule') {
        showToast('📅 ¡Ficha programada en Facebook!');
        switchTab('history');
      } else {
        showToast('🎉 ¡Publicada en vivo en Facebook Pixelógico!');
        switchTab('history');
      }
    } catch (err) {
      $('jobProgressCard').classList.add('hidden');
      showToast(`❌ ${err.message}`, 5500);
    } finally {
      setButtonsBusy(false);
    }
  }

  // === MODAL DE CONFIGURACIÓN ===
  function openSettingsModal() {
    $('cfgOwner').value = state.config.owner || DEFAULT_CONFIG.owner;
    $('cfgRepo').value = state.config.repo || DEFAULT_CONFIG.repo;
    $('cfgToken').value = state.config.token || '';
    $('settingsFeedback').classList.add('hidden');
    $('settingsModal').classList.remove('hidden');
  }

  function closeSettingsModal() {
    $('settingsModal').classList.add('hidden');
  }

  function setDefaultScheduleInput() {
    const tomorrowNoon = new Date();
    tomorrowNoon.setDate(tomorrowNoon.getDate() + 1);
    tomorrowNoon.setHours(12, 0, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    const localStr = `${tomorrowNoon.getFullYear()}-${pad(tomorrowNoon.getMonth() + 1)}-${pad(tomorrowNoon.getDate())}T${pad(tomorrowNoon.getHours())}:${pad(tomorrowNoon.getMinutes())}`;
    $('scheduleDateTime').value = localStr;
  }

  // === EVENTOS UI ===
  function bindEvents() {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    $('statusPill').addEventListener('click', openSettingsModal);
    $('settingsBtn').addEventListener('click', openSettingsModal);
    $('closeSettingsBtn').addEventListener('click', closeSettingsModal);
    $('refreshBtn').addEventListener('click', () => refreshAll({ silent: false }));
    $('goCreateBtn').addEventListener('click', () => switchTab('create'));

    $('ideaChips').querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('topicInput').value = chip.dataset.topic;
        $('topicInput').focus();
      });
    });

    $('pillarGrid').querySelectorAll('.pillar-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('pillarGrid').querySelectorAll('.pillar-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.selectedPillar = btn.dataset.pillar;
      });
    });

    $('generateBtn').addEventListener('click', () => {
      handleGenerate({
        topic: $('topicInput').value.trim(),
        pillar: state.selectedPillar,
      });
    });

    $('surpriseBtn').addEventListener('click', () => {
      $('topicInput').value = '';
      handleGenerate({
        topic: '',
        pillar: state.selectedPillar,
      });
    });

    $('smartGenerateBtn').addEventListener('click', () => {
      $('topicInput').value = '';
      handleGenerate({
        topic: '',
        pillar: '',
        smartMode: true,
      });
    });

    $('smartFromHistoryBtn').addEventListener('click', () => {
      $('topicInput').value = '';
      handleGenerate({
        topic: '',
        pillar: '',
        smartMode: true,
      });
    });

    $('syncAnalyticsBtn').addEventListener('click', handleSyncAnalytics);

    $('historySortRow').querySelectorAll('.sort-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('historySortRow').querySelectorAll('.sort-pill').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.historySort = btn.dataset.sort;
        renderHistory();
      });
    });

    $('draftCaptionInput').addEventListener('input', updateCaptionCounter);
    $('resetCaptionBtn').addEventListener('click', () => {
      if (state.activeDraftDetail) {
        $('draftCaptionInput').value = state.activeDraftDetail.caption || '';
        updateCaptionCounter();
        showToast('Texto original restaurado');
      }
    });

    $('previewImageWrap').addEventListener('click', () => {
      if (state.activeDraftImageUrl) {
        $('lightbox').classList.remove('hidden');
      }
    });
    $('closeLightboxBtn').addEventListener('click', () => $('lightbox').classList.add('hidden'));
    $('lightbox').addEventListener('click', (e) => {
      if (e.target === $('lightbox')) $('lightbox').classList.add('hidden');
    });

    $('approvePublishBtn').addEventListener('click', () => handleDraftDecision('publish'));
    $('discardBtn').addEventListener('click', () => handleDraftDecision('discard'));

    $('regenerateBtn').addEventListener('click', () => {
      if (!state.activeDraftDetail) return;
      $('scheduleBox').classList.add('hidden');
      $('refineBox').classList.toggle('hidden');
      if (!$('refineBox').classList.contains('hidden')) {
        $('refineBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    $('cancelRefineBtn').addEventListener('click', () => $('refineBox').classList.add('hidden'));
    $('confirmRefineBtn').addEventListener('click', handleRefineDraft);

    $('refineModes').querySelectorAll('.refine-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('refineModes').querySelectorAll('.refine-mode-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.selectedRefineMode = btn.dataset.mode;
      });
    });

    $('openScheduleBtn').addEventListener('click', () => {
      $('refineBox').classList.add('hidden');
      setDefaultScheduleInput();
      $('scheduleBox').classList.toggle('hidden');
    });
    $('cancelScheduleBtn').addEventListener('click', () => $('scheduleBox').classList.add('hidden'));
    $('confirmScheduleBtn').addEventListener('click', () => {
      const val = $('scheduleDateTime').value;
      if (!val) {
        showToast('Selecciona una fecha y hora válida');
        return;
      }
      const targetMs = Date.parse(val);
      const diffMin = (targetMs - Date.now()) / 60000;
      if (diffMin < 12 || diffMin > 30 * 24 * 60) {
        showToast('Meta exige programar entre 15 minutos y 30 días hacia adelante.', 4500);
        return;
      }
      handleDraftDecision('schedule', new Date(targetMs).toISOString());
    });

    $('saveSettingsBtn').addEventListener('click', async () => {
      const owner = $('cfgOwner').value.trim() || DEFAULT_CONFIG.owner;
      const repo = $('cfgRepo').value.trim() || DEFAULT_CONFIG.repo;
      const token = $('cfgToken').value.trim();
      const fb = $('settingsFeedback');

      if (!token) {
        fb.textContent = 'Pega tu token de GitHub para conectar.';
        fb.className = 'feedback-msg err';
        return;
      }

      saveConfig({ owner, repo, token });
      fb.textContent = 'Probando conexión con tu repositorio...';
      fb.className = 'feedback-msg ok';

      try {
        await ghRequest('');
        fb.textContent = `✅ Conectado correctamente a ${owner}/${repo}`;
        await refreshAll({ silent: true });
        setTimeout(closeSettingsModal, 700);
      } catch (err) {
        fb.textContent = `❌ ${err.message}`;
        fb.className = 'feedback-msg err';
      }
    });

    $('clearSettingsBtn').addEventListener('click', () => {
      localStorage.removeItem(STORAGE_KEY);
      state.config = { ...DEFAULT_CONFIG };
      $('cfgToken').value = '';
      setConnectionStatus(false, 'Conectar');
      showToast('Token eliminado de este dispositivo');
    });

    // Soporte de instalación PWA nativa en Android Chrome
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      $('installBanner').classList.remove('hidden');
    });

    $('installBtn').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      $('installBanner').classList.add('hidden');
    });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  async function init() {
    bindEvents();
    registerServiceWorker();
    if (state.config.token) {
      await refreshAll({ silent: true });
      if (state.drafts.length > 0) {
        switchTab('drafts');
      }
    } else {
      setConnectionStatus(false, 'Conectar');
    }
  }

  init();
})();
