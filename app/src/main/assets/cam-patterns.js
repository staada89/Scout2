(function () {
  'use strict';

  const STORE_CAM_LOGS = 'rt_scout_cam_sightings_v1';
  const STORE_CAM_PREF = 'rt_scout_cam_prefs_v1';

  const SPECIES_META = {
    buck:     { label: 'Buck',      icon: '🦌', color: '#dc2626' },
    doe:      { label: 'Doe/Fawn',  icon: '🦌', color: '#db2777' },
    bear:     { label: 'Bear',      icon: '🐻', color: '#a16207' },
    turkey:   { label: 'Turkey',    icon: '🦃', color: '#ca8a04' },
    predator: { label: 'Predator',  icon: '🐺', color: '#64748b' }
  };

  const WIND_DIRS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

  let camSightings = [];
  try {
    camSightings = JSON.parse(localStorage.getItem(STORE_CAM_LOGS) || '[]');
    if (!Array.isArray(camSightings)) camSightings = [];
  } catch {
    camSightings = [];
  }

  let camPrefs = Object.assign({
    showOverlay: false,
    showFov: true,
    ovTarget: '__bucks__',
    ovDays: 0,
    ovTod: 'all',
    patDays: 0
  }, JSON.parse(localStorage.getItem(STORE_CAM_PREF) || '{}'));

  function saveCamSightings() {
    localStorage.setItem(STORE_CAM_LOGS, JSON.stringify(camSightings));
  }
  function saveCamPrefs() {
    localStorage.setItem(STORE_CAM_PREF, JSON.stringify(camPrefs));
  }

  // Map Layers
  const camFovGroup = L.layerGroup().addTo(map);
  const camPatternGroup = L.layerGroup().addTo(map);

  // Helpers
  function getCameraWaypoints() {
    return waypoints.filter(w => w.cat === 'cellcam' || w.cat === 'cam');
  }

  function findCameraById(id) {
    return waypoints.find(w => w.id === id && (w.cat === 'cellcam' || w.cat === 'cam')) || null;
  }

  function toWind8(degOrStr) {
    if (typeof degOrStr === 'string') {
      const up = degOrStr.trim().toUpperCase();
      if (WIND_DIRS_8.includes(up)) return up;
      if (up === 'CALM') return 'Calm';
      const idx16 = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'].indexOf(up);
      if (idx16 >= 0) return WIND_DIRS_8[Math.round(idx16 / 2) % 8];
      return 'NW';
    }
    if (typeof degOrStr === 'number' && !isNaN(degOrStr)) {
      return WIND_DIRS_8[Math.round((((degOrStr % 360) + 360) % 360) / 45) % 8];
    }
    return 'NW';
  }

  function classifyTimeOfDay(isoStr) {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return { key: 'day', label: 'Daylight', cls: 'tod-day', hour: 12 };
    const h = d.getHours() + d.getMinutes() / 60;
    if ((h >= 5.5 && h <= 8.75) || (h >= 16.25 && h <= 19.5)) {
      return { key: 'prime', label: h < 12 ? 'AM Prime' : 'PM Prime', cls: 'tod-prime', hour: d.getHours() };
    }
    if (h > 8.75 && h < 16.25) {
      return { key: 'day', label: 'Midday', cls: 'tod-day', hour: d.getHours() };
    }
    return { key: 'night', label: 'Nocturnal', cls: 'tod-night', hour: d.getHours() };
  }

  function isDaylight(isoStr) {
    const tod = classifyTimeOfDay(isoStr);
    return tod.key === 'prime' || tod.key === 'day';
  }

  function formatDateTimeShort(isoStr) {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '--';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' +
      d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function toLocalInputValue(dateObj) {
    const d = dateObj || new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function getKnownTargetNames() {
    const counts = new Map();
    camSightings.forEach(s => {
      const nm = (s.targetName || '').trim();
      if (nm) counts.set(nm, (counts.get(nm) || 0) + 1);
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(e => e[0]);
  }

  function filterSightings({ camId = 'all', target = '__all__', days = 0, tod = 'all' }) {
    const cutoffMs = days > 0 ? (Date.now() - days * 86400000) : 0;
    return camSightings.filter(s => {
      if (camId !== 'all' && s.camId !== camId) return false;
      if (cutoffMs && new Date(s.timestamp).getTime() < cutoffMs) return false;
      if (target === '__bucks__' && s.species !== 'buck') return false;
      else if (target === '__does__' && s.species !== 'doe') return false;
      else if (target === '__bears__' && s.species !== 'bear') return false;
      else if (target !== '__all__' && target !== '__bucks__' && target !== '__does__' && target !== '__bears__') {
        if ((s.targetName || '').trim().toLowerCase() !== target.toLowerCase()) return false;
      }
      if (tod === 'daylight' && !isDaylight(s.timestamp)) return false;
      if (tod === 'prime' && classifyTimeOfDay(s.timestamp).key !== 'prime') return false;
      if (tod === 'night' && isDaylight(s.timestamp)) return false;
      return true;
    });
  }

  // =========================================================
  // 1. CAMERA FOV CONES ON MAP
  // =========================================================
  function renderCameraFovCones() {
    camFovGroup.clearLayers();
    if (!camPrefs.showFov) return;
    getCameraWaypoints().forEach(cam => {
      const meta = cam.camMeta;
      if (!meta || meta.facing === '' || meta.facing === undefined || meta.facing === null) return;
      const deg = Number(meta.facing);
      if (isNaN(deg)) return;
      const pts = [[cam.lat, cam.lng]];
      for (let a = deg - 24; a <= deg + 24; a += 6) {
        pts.push(destPoint(cam.lat, cam.lng, a, 55));
      }
      L.polygon(pts, {
        color: '#38bdf8',
        weight: 1.5,
        dashArray: '3 3',
        fillColor: '#0284c7',
        fillOpacity: 0.22,
        interactive: false
      }).addTo(camFovGroup);
    });
  }

  // =========================================================
  // 2. MOVEMENT CORRIDORS & ACTIVITY HEAT OVERLAY ON MAP
  // =========================================================
  function renderPatternMapOverlay() {
    camPatternGroup.clearLayers();
    const chk = document.getElementById('chkCamPatterns');
    if (chk) chk.checked = camPrefs.showOverlay;
    document.getElementById('btnCamsQuick')?.classList.toggle('active', camPrefs.showOverlay);

    if (!camPrefs.showOverlay) {
      renderOverlayTabSummary([], []);
      return;
    }

    const filtered = filterSightings({
      camId: 'all',
      target: camPrefs.ovTarget,
      days: Number(camPrefs.ovDays) || 0,
      tod: camPrefs.ovTod || 'all'
    }).filter(s => !!findCameraById(s.camId));

    const activeWind8 = toWind8(getActiveWind().dirFrom);

    // Per-camera stats for heat rings
    const camStats = new Map();
    filtered.forEach(s => {
      const cur = camStats.get(s.camId) || { total: 0, day: 0, windDayMatches: 0, lastTs: 0 };
      cur.total++;
      const day = isDaylight(s.timestamp);
      if (day) {
        cur.day++;
        if (toWind8(s.windDir) === activeWind8) cur.windDayMatches++;
      }
      const ts = new Date(s.timestamp).getTime();
      if (ts > cur.lastTs) cur.lastTs = ts;
      camStats.set(s.camId, cur);
    });

    const maxCnt = Math.max(1, ...Array.from(camStats.values()).map(v => v.total));
    camStats.forEach((st, camId) => {
      const cam = findCameraById(camId);
      if (!cam) return;
      const dayRatio = st.day / st.total;
      const radius = 55 + (st.total / maxCnt) * 115;
      const color = dayRatio >= 0.5 ? '#f59e0b' : (dayRatio > 0 ? '#22c55e' : '#6366f1');
      L.circle([cam.lat, cam.lng], {
        radius,
        color,
        weight: st.windDayMatches > 0 ? 3 : 1.8,
        dashArray: st.windDayMatches > 0 ? null : '5 4',
        fillColor: color,
        fillOpacity: 0.22
      }).addTo(camPatternGroup).bindPopup(
        `<strong>📷 ${escapeHtml(cam.name)}</strong><br/>` +
        `${st.total} sighting${st.total === 1 ? '' : 's'} • ${Math.round(dayRatio * 100)}% daylight<br/>` +
        (st.windDayMatches > 0
          ? `<span style="color:#0284c7;font-weight:700;">🌬️ Matches today's ${activeWind8} wind (${st.windDayMatches} daylight hit${st.windDayMatches === 1 ? '' : 's'})</span>`
          : `<span style="font-size:11px;color:#666;">Last hit: ${formatDateTimeShort(st.lastTs)}</span>`)
      );

      if (st.windDayMatches > 0) {
        L.circle([cam.lat, cam.lng], {
          radius: radius + 24,
          color: '#38bdf8',
          weight: 2,
          dashArray: '4 4',
          fillOpacity: 0,
          interactive: false
        }).addTo(camPatternGroup);
      }
    });

    // Chronological movement transitions between distinct cameras
    const chrono = filtered.slice().sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const groups = new Map();
    const isSpecificNamed = !['__all__', '__bucks__', '__does__', '__bears__'].includes(camPrefs.ovTarget);

    if (isSpecificNamed) {
      groups.set(camPrefs.ovTarget, chrono);
    } else {
      chrono.forEach(s => {
        const key = (s.targetName || '').trim() || `All ${SPECIES_META[s.species]?.label || 'Game'}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(s);
      });
    }

    const palette = ['#f43f5e', '#38bdf8', '#f59e0b', '#a855f7', '#22c55e', '#ec4899'];
    const routesSummary = [];
    let colorIdx = 0;

    groups.forEach((list, label) => {
      // Collapse consecutive captures at the same camera into visits
      const visits = [];
      list.forEach(s => {
        if (!visits.length || visits[visits.length - 1].camId !== s.camId) {
          visits.push(s);
        } else {
          visits[visits.length - 1] = s;
        }
      });
      if (visits.length < 2) return;

      const lineColor = palette[colorIdx % palette.length];
      colorIdx++;

      const pts = [];
      for (let i = 0; i < visits.length; i++) {
        const c = findCameraById(visits[i].camId);
        if (!c) continue;
        pts.push([c.lat, c.lng]);

        if (isSpecificNamed || groups.size <= 3) {
          const seqIcon = L.divIcon({
            className: '',
            html: `<div class="cam-seq-pin" style="background:${lineColor};">${i + 1}</div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11]
          });
          L.marker([c.lat, c.lng], { icon: seqIcon, zIndexOffset: 200 })
            .addTo(camPatternGroup)
            .bindPopup(
              `<strong>#${i + 1} ${escapeHtml(label)}</strong><br/>` +
              `📷 ${escapeHtml(c.name)}<br/>` +
              `${formatDateTimeShort(visits[i].timestamp)} • Wind ${escapeHtml(visits[i].windDir || '--')}`
            );
        }

        if (i > 0) {
          const prevCam = findCameraById(visits[i - 1].camId);
          if (!prevCam) continue;
          const distM = haversineMeters([prevCam.lat, prevCam.lng], [c.lat, c.lng]);
          const yds = Math.round(distM * 1.0936133);
          const diffMin = Math.max(0, Math.round((new Date(visits[i].timestamp) - new Date(visits[i - 1].timestamp)) / 60000));
          const durStr = diffMin < 60
            ? `${diffMin} min`
            : (diffMin < 1440 ? `${(diffMin / 60).toFixed(1)} hrs` : `${(diffMin / 1440).toFixed(1)} days`);

          L.polyline([[prevCam.lat, prevCam.lng], [c.lat, c.lng]], {
            color: lineColor,
            weight: 3.5,
            dashArray: '7 6',
            opacity: 0.92
          }).addTo(camPatternGroup).bindPopup(
            `<strong>🦌 ${escapeHtml(label)} Movement</strong><br/>` +
            `${escapeHtml(prevCam.name)} → ${escapeHtml(c.name)}<br/>` +
            `${yds.toLocaleString()} yds • Δ ${durStr}`
          );

          routesSummary.push({
            label,
            color: lineColor,
            fromName: prevCam.name,
            toName: c.name,
            yds,
            durStr,
            bounds: [[prevCam.lat, prevCam.lng], [c.lat, c.lng]]
          });
        }
      }
    });

    renderOverlayTabSummary(filtered, routesSummary);
  }

  function renderOverlayTabSummary(filtered, routes) {
    const sumEl = document.getElementById('ovSummaryText');
    const listEl = document.getElementById('ovRoutesList');
    if (!sumEl || !listEl) return;

    if (!camPrefs.showOverlay) {
      sumEl.textContent = 'Overlay is off. Tap "Show on Map" to plot activity rings and travel corridors.';
      listEl.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:6px;">Enable the overlay to list camera-to-camera movement hops.</div>`;
      return;
    }

    const activeWind8 = toWind8(getActiveWind().dirFrom);
    sumEl.innerHTML = `Showing <strong>${filtered.length}</strong> sightings • <strong>${routes.length}</strong> camera transitions • Live Wind: <strong style="color:#38bdf8;">${activeWind8}</strong>`;

    if (!routes.length) {
      listEl.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:6px;">Log sightings of the same buck/animal on 2+ cameras to plot chronological travel routes.</div>`;
      return;
    }

    listEl.innerHTML = '';
    routes.slice(-10).reverse().forEach(r => {
      const row = document.createElement('div');
      row.className = 'list-item';
      row.innerHTML = `
        <span class="sw"><i style="background:${r.color};width:10px;height:10px;border-radius:50%;"></i></span>
        <div class="list-main">
          <div class="list-name">${escapeHtml(r.label)}: ${escapeHtml(r.fromName)} → ${escapeHtml(r.toName)}</div>
          <div class="list-meta">${r.yds.toLocaleString()} yds • Elapsed ${r.durStr}</div>
        </div>
        <span class="mini-btn" style="padding:4px 8px;font-size:11px;">Go</span>
      `;
      row.onclick = () => {
        map.fitBounds(L.latLngBounds(r.bounds), { padding: [60, 60] });
        camHubModal.classList.remove('open');
      };
      listEl.appendChild(row);
    });
  }

  // =========================================================
  // 3. SIDECAR SUMMARY & WAYPOINT VIEWER PANEL
  // =========================================================
  function updateSidecarSummary() {
    const cams = getCameraWaypoints();
    const el = document.getElementById('sidecarCamSummary');
    if (el) el.textContent = `${cams.length} cam${cams.length === 1 ? '' : 's'} • ${camSightings.length} log${camSightings.length === 1 ? '' : 's'}`;
    const sub = document.getElementById('camHubSubtitle');
    if (sub) {
      const targets = getKnownTargetNames().length;
      sub.textContent = `${cams.length} cameras • ${camSightings.length} sightings • ${targets} tracked buck/animal IDs`;
    }
  }

  let viewingCamWpId = null;
  function renderWaypointCameraPanel(wp) {
    const panel = document.getElementById('viewCamPanel');
    if (!panel) return;
    const isCam = wp && (wp.cat === 'cellcam' || wp.cat === 'cam');
    if (!isCam) {
      panel.classList.remove('show');
      viewingCamWpId = null;
      return;
    }
    viewingCamWpId = wp.id;
    panel.classList.add('show');

    const logs = camSightings.filter(s => s.camId === wp.id);
    const dayHits = logs.filter(s => isDaylight(s.timestamp)).length;
    const buckHits = logs.filter(s => s.species === 'buck').length;
    const meta = wp.camMeta || {};
    const bits = [];
    if (meta.battery !== undefined && meta.battery !== '') bits.push(`🔋 ${meta.battery}%`);
    if (meta.facing !== undefined && meta.facing !== '') bits.push(`🧭 Facing ${degToCompass(Number(meta.facing))}`);
    if (meta.lastCheck) bits.push(`📅 Checked ${meta.lastCheck}`);
    if (meta.status === 'low_bat') bits.push('⚠️ Low Bat');
    else if (meta.status === 'pulled') bits.push('⏸ Pulled');

    document.getElementById('viewCamStats').innerHTML =
      `<strong>${logs.length}</strong> sightings (${buckHits} bucks • ${logs.length ? Math.round((dayHits / logs.length) * 100) : 0}% daylight)` +
      (bits.length ? `<div style="color:var(--muted);margin-top:3px;font-size:11px;">${bits.join(' • ')}</div>` : '');
  }

  document.getElementById('btnViewCamLog')?.addEventListener('click', () => {
    document.getElementById('wpViewModal').classList.remove('open');
    openSightingModal(null, viewingCamWpId);
  });
  document.getElementById('btnViewCamPatterns')?.addEventListener('click', () => {
    document.getElementById('wpViewModal').classList.remove('open');
    openCamHub('patterns', viewingCamWpId);
  });

  // =========================================================
  // 4. TRAIL CAMERA HUB MODAL & 4 TABS
  // =========================================================
  const camHubModal = document.getElementById('camHubModal');

  function populateFilterDropdowns(preferredCamId = null) {
    const cams = getCameraWaypoints();
    const targets = getKnownTargetNames();

    const fillCamSel = (el, keepVal) => {
      if (!el) return;
      const prev = preferredCamId || (keepVal ? el.value : 'all');
      el.innerHTML = `<option value="all">All Cameras (${cams.length})</option>` +
        cams.map(c => `<option value="${c.id}">${c.icon} ${escapeHtml(c.name)}</option>`).join('');
      if (prev && Array.from(el.options).some(o => o.value === prev)) el.value = prev;
      else el.value = 'all';
    };

    const fillTargetSel = (el, fallbackVal) => {
      if (!el) return;
      const prev = el.value || fallbackVal;
      el.innerHTML =
        `<option value="__all__">All Game</option>` +
        `<option value="__bucks__">🦌 All Bucks</option>` +
        `<option value="__does__">🦌 Does / Fawns</option>` +
        `<option value="__bears__">🐻 Bears</option>` +
        (targets.length ? `<optgroup label="Tracked Individuals">` +
          targets.map(t => `<option value="${escapeHtml(t)}">🎯 ${escapeHtml(t)}</option>`).join('') +
          `</optgroup>` : '');
      if (prev && Array.from(el.options).some(o => o.value === prev)) el.value = prev;
      else el.value = fallbackVal;
    };

    fillCamSel(document.getElementById('galFilterCam'), true);
    fillCamSel(document.getElementById('camLogFilterCam'), true);
    fillCamSel(document.getElementById('patFilterCam'), true);
    fillTargetSel(document.getElementById('galFilterTarget'), '__all__');
    fillTargetSel(document.getElementById('camLogFilterTarget'), '__all__');
    fillTargetSel(document.getElementById('patFilterTarget'), '__all__');
    fillTargetSel(document.getElementById('ovFilterTarget'), camPrefs.ovTarget || '__bucks__');

    const ovDaysEl = document.getElementById('ovFilterDays');
    const ovTodEl = document.getElementById('ovFilterTod');
    if (ovDaysEl) ovDaysEl.value = String(camPrefs.ovDays || 0);
    if (ovTodEl) ovTodEl.value = camPrefs.ovTod || 'all';
  }

  function switchCamTab(tab) {
    document.querySelectorAll('#camTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.getElementById('camTabCameras').style.display   = (tab === 'cameras')   ? 'block' : 'none';
    document.getElementById('camTabGallery').style.display   = (tab === 'gallery')   ? 'block' : 'none';
    document.getElementById('camTabSightings').style.display = (tab === 'sightings') ? 'block' : 'none';
    document.getElementById('camTabPatterns').style.display  = (tab === 'patterns')  ? 'block' : 'none';
    document.getElementById('camTabOverlay').style.display   = (tab === 'overlay')   ? 'block' : 'none';

    if (tab === 'cameras') renderCameraFleet();
    else if (tab === 'gallery') renderPhotoGallery();
    else if (tab === 'sightings') renderSightingsList();
    else if (tab === 'patterns') renderPatternAnalytics();
    else if (tab === 'overlay') renderPatternMapOverlay();
  }

  function openCamHub(tab = 'cameras', focusCamId = null) {
    openSidecar(false);
    updateSidecarSummary();
    populateFilterDropdowns(focusCamId);
    if (focusCamId) {
      const gCam = document.getElementById('galFilterCam');
      const pCam = document.getElementById('patFilterCam');
      const lCam = document.getElementById('camLogFilterCam');
      if (gCam) gCam.value = focusCamId;
      if (pCam) pCam.value = focusCamId;
      if (lCam) lCam.value = focusCamId;
    }
    switchCamTab(tab);
    camHubModal.classList.add('open');
  }

  document.getElementById('btnCamsQuick')?.addEventListener('click', () => openCamHub('cameras'));
  document.getElementById('btnSidecarCamHub')?.addEventListener('click', () => openCamHub('patterns'));
  document.getElementById('btnSidecarLogSighting')?.addEventListener('click', () => { openSidecar(false); openSightingModal(null); });
  document.getElementById('btnCamHubClose')?.addEventListener('click', () => camHubModal.classList.remove('open'));
  document.getElementById('btnCamNewSighting')?.addEventListener('click', () => openSightingModal(null));
  document.getElementById('btnCamDropPin')?.addEventListener('click', () => {
    camHubModal.classList.remove('open');
    openWpModal(null);
    selectCategory('cellcam');
  });

  document.querySelectorAll('#camTabs button').forEach(btn => {
    btn.addEventListener('click', () => switchCamTab(btn.dataset.tab));
  });

  // Tab 1: Camera Fleet List
  function renderCameraFleet() {
    const box = document.getElementById('camFleetList');
    if (!box) return;
    const cams = getCameraWaypoints();
    if (!cams.length) {
      box.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:8px;line-height:1.4;">No trail cameras placed yet. Tap <strong>📡 Drop New Cam</strong> to place a Cell Cam or Non-Cell Cam on the map, then log sightings to track deer & bear patterns.</div>`;
      return;
    }
    box.innerHTML = '';
    cams.forEach(cam => {
      const logs = camSightings.filter(s => s.camId === cam.id);
      const dayHits = logs.filter(s => isDaylight(s.timestamp)).length;
      const latest = logs.length ? logs.reduce((a, b) => new Date(a.timestamp) > new Date(b.timestamp) ? a : b) : null;
      const meta = cam.camMeta || {};
      const statusBits = [];
      if (meta.battery !== undefined && meta.battery !== '') statusBits.push(`🔋${meta.battery}%`);
      if (meta.facing !== undefined && meta.facing !== '') statusBits.push(`🧭${degToCompass(Number(meta.facing))}`);
      if (meta.lastCheck) statusBits.push(`✓ ${meta.lastCheck}`);
      if (meta.status === 'low_bat') statusBits.push('⚠️Low Bat');
      else if (meta.status === 'pulled') statusBits.push('⏸Pulled');

      const row = document.createElement('div');
      row.className = 'list-item';
      row.style.flexDirection = 'column';
      row.style.alignItems = 'stretch';
      row.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div class="list-main">
            <div class="list-name">${cam.icon} ${escapeHtml(cam.name)}</div>
            <div class="list-meta">${logs.length} logs (${logs.length ? Math.round((dayHits / logs.length) * 100) : 0}% day)${latest ? ' • Last: ' + formatDateTimeShort(latest.timestamp) : ''}</div>
            ${statusBits.length ? `<div class="list-meta" style="color:#7dd3fc;">${statusBits.join(' • ')}</div>` : ''}
          </div>
          <button class="mini-btn" data-act="go" style="padding:4px 8px;font-size:11px;">Map</button>
        </div>
        <div style="display:flex;gap:5px;margin-top:6px;">
          <button class="mini-btn green" data-act="log" style="flex:1;padding:5px 6px;font-size:11px;">📸 Log</button>
          <button class="mini-btn blue" data-act="pat" style="flex:1;padding:5px 6px;font-size:11px;">📊 Patterns</button>
          <button class="mini-btn" data-act="meta" style="padding:5px 8px;font-size:11px;">⚙️</button>
        </div>
      `;
      row.querySelector('[data-act="go"]').onclick = () => {
        map.setView([cam.lat, cam.lng], Math.max(map.getZoom(), 17));
        camHubModal.classList.remove('open');
      };
      row.querySelector('[data-act="log"]').onclick = () => openSightingModal(null, cam.id);
      row.querySelector('[data-act="pat"]').onclick = () => {
        document.getElementById('patFilterCam').value = cam.id;
        switchCamTab('patterns');
      };
      row.querySelector('[data-act="meta"]').onclick = () => openCamMetaModal(cam.id);
      box.appendChild(row);
    });
  }

  // Tab 2: Photo Gallery & Pattern Details
  let galTodFilter = 'all';
  let galRenderSeq = 0;

  function computeCohortPatternStats(cohort) {
    if (!cohort.length) return null;
    const total = cohort.length;
    const dayCnt = cohort.filter(x => isDaylight(x.timestamp)).length;
    const primeCnt = cohort.filter(x => classifyTimeOfDay(x.timestamp).key === 'prime').length;

    const hrBins = new Array(24).fill(0);
    const windCounts = {};
    const temps = [];
    const pressures = [];
    const camSet = new Set();

    cohort.forEach(x => {
      const d = new Date(x.timestamp);
      if (!isNaN(d.getTime())) hrBins[d.getHours()]++;
      const w8 = toWind8(x.windDir);
      if (w8) {
        if (!windCounts[w8]) windCounts[w8] = { day: 0, total: 0 };
        windCounts[w8].total++;
        if (isDaylight(x.timestamp)) windCounts[w8].day++;
      }
      if (x.temp !== null && x.temp !== undefined && x.temp !== '' && !isNaN(Number(x.temp))) {
        temps.push(Number(x.temp));
      }
      if (x.weather && x.weather.pressureInHg && !isNaN(Number(x.weather.pressureInHg))) {
        pressures.push(Number(x.weather.pressureInHg));
      }
      if (x.camId) camSet.add(x.camId);
    });

    let bestHr = 0, bestHrCnt = -1;
    for (let h = 0; h < 24; h++) {
      if (hrBins[h] > bestHrCnt) { bestHrCnt = hrBins[h]; bestHr = h; }
    }
    const fmtHr = h => `${h % 12 || 12}${h >= 12 ? 'PM' : 'AM'}`;
    const sortedWinds = Object.entries(windCounts).sort((a, b) => (b[1].day - a[1].day) || (b[1].total - a[1].total));

    return {
      total,
      dayPct: Math.round((dayCnt / total) * 100),
      primePct: Math.round((primeCnt / total) * 100),
      bestHr,
      bestHrCnt,
      peakWindow: `${fmtHr(bestHr)}–${fmtHr((bestHr + 1) % 24)}`,
      topWind: sortedWinds.length ? sortedWinds[0][0] : '--',
      topWindDetail: sortedWinds.length ? `${sortedWinds[0][0]} (${sortedWinds[0][1].day}d/${sortedWinds[0][1].total})` : '--',
      avgTemp: temps.length ? `${Math.round(temps.reduce((a, b) => a + b, 0) / temps.length)}°F` : '--',
      avgPressure: pressures.length ? `${(pressures.reduce((a, b) => a + b, 0) / pressures.length).toFixed(2)}"` : null,
      camCount: camSet.size
    };
  }

  function renderPhotoGallery() {
    const grid = document.getElementById('camGalleryGrid');
    const banner = document.getElementById('galPatternBanner');
    if (!grid || !banner) return;

    const seq = ++galRenderSeq;
    const camId = document.getElementById('galFilterCam')?.value || 'all';
    const target = document.getElementById('galFilterTarget')?.value || '__all__';
    const activeWind8 = toWind8(getActiveWind().dirFrom);

    let list = filterSightings({
      camId,
      target,
      tod: (galTodFilter === 'windmatch') ? 'all' : galTodFilter
    }).filter(s => Array.isArray(s.photos) && s.photos.length > 0);

    if (galTodFilter === 'windmatch') {
      list = list.filter(s => toWind8(s.windDir) === activeWind8);
    }
    list.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    const photoEntries = [];
    list.forEach(s => {
      s.photos.forEach((pid, idx) => {
        photoEntries.push({ sighting: s, photoId: pid, photoIdx: idx, photoCount: s.photos.length });
      });
    });

    if (!photoEntries.length) {
      const totalLoggedPhotos = camSightings.reduce((acc, s) => acc + ((s.photos && s.photos.length) || 0), 0);
      banner.style.display = 'none';
      grid.className = 'card-box';
      grid.innerHTML = totalLoggedPhotos === 0
        ? `<div style="font-size:12px;color:var(--muted);padding:10px;line-height:1.4;">No trail camera photos logged yet. Tap <strong>📸 Log Sighting</strong> above and add photos to auto-read EXIF stamps, pull historical weather, and build your photo &amp; pattern gallery.</div>`
        : `<div style="font-size:12px;color:var(--muted);padding:10px;">No logged photos match this filter (${totalLoggedPhotos} total photo${totalLoggedPhotos === 1 ? '' : 's'} logged).</div>`;
      return;
    }

    const stats = computeCohortPatternStats(list);
    const liveWindMatches = list.filter(s => toWind8(s.windDir) === activeWind8).length;

    banner.style.display = 'block';
    banner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">
        <strong>📸 ${photoEntries.length} Photo${photoEntries.length === 1 ? '' : 's'} <span style="font-weight:500;color:var(--muted);">(${list.length} capture${list.length === 1 ? '' : 's'})</span></strong>
        <span style="font-size:10.5px;color:${stats.dayPct >= 40 ? '#4ade80' : '#a5b4fc'};font-weight:700;">${stats.dayPct}% Day • ${stats.primePct}% Prime</span>
      </div>
      <div style="font-size:10.5px;color:var(--muted);display:flex;flex-wrap:wrap;gap:6px;">
        <span>⏰ Peak: <strong style="color:#fbbf24;">${stats.peakWindow}</strong></span>
        <span>🌬️ Top Wind: <strong style="color:#38bdf8;">${stats.topWindDetail}</strong></span>
        <span>🌡️ Avg: <strong style="color:var(--text);">${stats.avgTemp}</strong></span>
        ${stats.avgPressure ? `<span>🧭 Avg BP: <strong style="color:var(--text);">${stats.avgPressure}</strong></span>` : ''}
        <span>★ Live ${activeWind8}: <strong style="color:#38bdf8;">${liveWindMatches}</strong></span>
      </div>
    `;

    // Precompute per-camera hit counts for quick pattern tags
    const camHitCounts = new Map();
    camSightings.forEach(s => {
      if (s.camId) camHitCounts.set(s.camId, (camHitCounts.get(s.camId) || 0) + 1);
    });

    grid.className = 'cam-gallery-grid';
    grid.innerHTML = '';

    photoEntries.forEach(entry => {
      const s = entry.sighting;
      const cam = findCameraById(s.camId);
      const sp = SPECIES_META[s.species] || SPECIES_META.buck;
      const tod = classifyTimeOfDay(s.timestamp);
      const titleStr = s.targetName ? `${sp.icon} ${escapeHtml(s.targetName)}` : `${sp.icon} ${sp.label}`;
      const isWindMatch = toWind8(s.windDir) === activeWind8;
      const wxBits = [];
      if (s.windDir) {
        const spd = s.weather && s.weather.windMph != null ? ` ${s.weather.windMph}m` : '';
        wxBits.push(`🌬️${escapeHtml(s.windDir)}${spd}`);
      }
      if (s.temp !== null && s.temp !== undefined && s.temp !== '') wxBits.push(`${s.temp}°F`);
      if (s.weather && s.weather.pressureInHg) {
        const arr = s.weather.pressureTrend === 'Rising' ? '↑' : (s.weather.pressureTrend === 'Falling' ? '↓' : '→');
        wxBits.push(`${s.weather.pressureInHg}"${arr}`);
      }

      const tags = [];
      if (isWindMatch) tags.push(`<span class="cam-tag wind">★ ${activeWind8} Wind</span>`);
      if (s.travelDir) tags.push(`<span class="cam-tag">→ ${escapeHtml(s.travelDir)}</span>`);
      if (s.weather && s.weather.condition) tags.push(`<span class="cam-tag">${escapeHtml(s.weather.condition)}</span>`);
      const camCnt = cam ? (camHitCounts.get(cam.id) || 0) : 0;
      if (camCnt >= 2 && tags.length < 3) tags.push(`<span class="cam-tag">${camCnt} hits</span>`);

      const card = document.createElement('div');
      card.className = 'cam-photo-card';
      card.innerHTML = `
        <div class="cam-photo-media">
          <img alt="Trail camera photo" />
          <div class="cam-photo-badges">
            <span class="tod-pill ${tod.cls}">${tod.label}</span>
            ${entry.photoCount > 1 ? `<span class="tod-pill" style="background:rgba(15,23,42,0.82);color:#e2e8f0;border:1px solid rgba(255,255,255,0.2);">${entry.photoIdx + 1}/${entry.photoCount}</span>` : ''}
          </div>
          <div class="cam-photo-cap">
            ${titleStr}
            <small>${formatDateTimeShort(s.timestamp)}</small>
          </div>
        </div>
        <div class="cam-photo-body">
          <div class="cam-photo-cam">${cam ? `📷 ${escapeHtml(cam.name)}` : '📷 Deleted Cam'}</div>
          ${wxBits.length ? `<div class="cam-photo-wx">${wxBits.join(' • ')}</div>` : ''}
          ${tags.length ? `<div class="cam-photo-tags">${tags.join('')}</div>` : ''}
        </div>
      `;

      const img = card.querySelector('img');
      dbGet('photos', entry.photoId).then(rec => {
        if (seq !== galRenderSeq || !rec || !rec.blob) return;
        const url = URL.createObjectURL(rec.blob);
        img.onload = () => URL.revokeObjectURL(url);
        img.src = url;
      });

      card.onclick = () => openPhotoDetailModal(s.id, entry.photoId);
      grid.appendChild(card);
    });
  }

  document.getElementById('galFilterCam')?.addEventListener('change', renderPhotoGallery);
  document.getElementById('galFilterTarget')?.addEventListener('change', renderPhotoGallery);
  document.querySelectorAll('#galTodChips .f-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#galTodChips .f-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      galTodFilter = chip.dataset.tod || 'all';
      renderPhotoGallery();
    });
  });

  // Photo & Pattern Detail Inspector Modal
  const camPhotoDetailModal = document.getElementById('camPhotoDetailModal');
  document.getElementById('btnCamPhotoDetailClose')?.addEventListener('click', () => {
    camPhotoDetailModal.classList.remove('open');
  });

  async function openPhotoDetailModal(sightingId, activePhotoId = null) {
    const s = camSightings.find(x => x.id === sightingId);
    if (!s) return;
    const cam = findCameraById(s.camId);
    const sp = SPECIES_META[s.species] || SPECIES_META.buck;
    const tod = classifyTimeOfDay(s.timestamp);
    const activeWind8 = toWind8(getActiveWind().dirFrom);
    const isWindMatch = toWind8(s.windDir) === activeWind8;

    const label = s.targetName ? `${sp.icon} ${s.targetName} (${sp.label})` : `${sp.icon} ${sp.label}`;
    document.getElementById('camPhotoDetailTitle').textContent = label;

    // Build pattern cohort for this specific animal (or species at this camera if unnamed)
    const cohort = s.targetName
      ? camSightings.filter(x => (x.targetName || '').trim().toLowerCase() === s.targetName.trim().toLowerCase())
      : camSightings.filter(x => x.species === s.species && (!s.camId || x.camId === s.camId));
    const cohortLabel = s.targetName
      ? `Pattern Profile: ${s.targetName}`
      : `Pattern Profile: ${sp.label}${cam ? ' at ' + cam.name : ''}`;
    const stats = computeCohortPatternStats(cohort);

    // Find adjacent camera hops for chronological movement context
    let hopHtml = '';
    const chrono = cohort.slice().sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const curIdx = chrono.findIndex(x => x.id === s.id);
    const fmtHop = (other, dirLabel) => {
      if (!other || !cam) return '';
      const otherCam = findCameraById(other.camId);
      if (!otherCam || otherCam.id === cam.id) return '';
      const yds = Math.round(haversineMeters([cam.lat, cam.lng], [otherCam.lat, otherCam.lng]) * 1.0936133);
      const diffMin = Math.abs(Math.round((new Date(s.timestamp) - new Date(other.timestamp)) / 60000));
      const dur = diffMin < 60 ? `${diffMin}m` : (diffMin < 1440 ? `${(diffMin / 60).toFixed(1)}h` : `${(diffMin / 1440).toFixed(1)}d`);
      return `<div>${dirLabel}: <strong>${escapeHtml(otherCam.name)}</strong> (${yds.toLocaleString()} yds • ${dur})</div>`;
    };
    if (curIdx >= 0) {
      let prevDiff = null, nextDiff = null;
      for (let i = curIdx - 1; i >= 0; i--) {
        if (chrono[i].camId !== s.camId) { prevDiff = chrono[i]; break; }
      }
      for (let i = curIdx + 1; i < chrono.length; i++) {
        if (chrono[i].camId !== s.camId) { nextDiff = chrono[i]; break; }
      }
      const pLine = fmtHop(prevDiff, '⬅️ Prior Cam');
      const nLine = fmtHop(nextDiff, '➡️ Next Cam');
      if (pLine || nLine) {
        hopHtml = `<div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.08);font-size:11px;color:#cbd5e1;display:flex;flex-direction:column;gap:3px;">${pLine}${nLine}</div>`;
      }
    }

    const dtObj = new Date(s.timestamp);
    const fullDateStr = isNaN(dtObj.getTime()) ? '--'
      : dtObj.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) +
        ' • ' + dtObj.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    const wx = s.weather || null;
    const windStr = s.windDir
      ? `${escapeHtml(s.windDir)}${wx && wx.windMph != null ? ` ${wx.windMph} mph` : ''}${wx && wx.gustMph != null && wx.gustMph > (wx.windMph || 0) + 3 ? ` (G${wx.gustMph})` : ''}`
      : '--';
    const tempSkyStr = [
      (s.temp !== null && s.temp !== undefined && s.temp !== '') ? `${s.temp}°F` : null,
      wx && wx.condition ? wx.condition : null
    ].filter(Boolean).join(' • ') || '--';
    const bpStr = wx && wx.pressureInHg
      ? `${wx.pressureInHg} inHg ${wx.pressureTrend === 'Rising' ? '↑ Rising' : (wx.pressureTrend === 'Falling' ? '↓ Falling' : '→ Steady')}`
      : (wx && wx.humidity != null ? `${wx.humidity}% RH` : 'Not recorded');
    const wxSubBits = [];
    if (wx && wx.humidity != null && wx.pressureInHg) wxSubBits.push(`${wx.humidity}% RH`);
    if (wx && wx.precipIn && wx.precipIn > 0) wxSubBits.push(`💧 ${wx.precipIn}" precip`);
    if (s.stampSource) wxSubBits.push(`Stamp: ${escapeHtml(s.stampSource)}`);

    const body = document.getElementById('camPhotoDetailBody');
    body.innerHTML = `
      <div id="detailPhotoHeroWrap" style="display:flex;flex-direction:column;gap:6px;">
        <img id="detailPhotoHero" class="cam-detail-hero" alt="Trail camera capture" />
        <div id="detailPhotoThumbs" class="photo-strip"></div>
      </div>

      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
        <span class="tod-pill ${tod.cls}">${tod.label}</span>
        ${isWindMatch ? `<span class="tod-pill tod-match">★ Matches Today's ${activeWind8} Wind</span>` : ''}
        <span style="font-size:11.5px;color:var(--text);font-weight:600;">${escapeHtml(fullDateStr)}</span>
      </div>

      <div class="cam-detail-grid">
        <div class="cam-detail-stat">
          <div class="k">Camera &amp; Travel</div>
          <div class="v">${cam ? escapeHtml(cam.name) : 'Deleted Cam'}</div>
          <div style="font-size:10.5px;color:var(--muted);margin-top:2px;">${s.travelDir ? `Heading ${escapeHtml(s.travelDir)}` : 'Travel not noted'}</div>
        </div>
        <div class="cam-detail-stat">
          <div class="k">Wind at Capture</div>
          <div class="v" style="color:${isWindMatch ? '#38bdf8' : '#fff'};">${windStr}</div>
          <div style="font-size:10.5px;color:var(--muted);margin-top:2px;">Today's live wind: ${activeWind8}</div>
        </div>
        <div class="cam-detail-stat">
          <div class="k">Temp &amp; Sky</div>
          <div class="v">${tempSkyStr}</div>
          ${wxSubBits.length ? `<div style="font-size:10px;color:var(--muted);margin-top:2px;">${wxSubBits.join(' • ')}</div>` : ''}
        </div>
        <div class="cam-detail-stat">
          <div class="k">Barometer</div>
          <div class="v">${bpStr}</div>
          <div style="font-size:10px;color:var(--muted);margin-top:2px;">${wx && wx.source ? escapeHtml(wx.source) : 'Sync in Edit to fetch'}</div>
        </div>
      </div>

      ${stats ? `
      <div class="card-box" style="padding:9px 10px;">
        <div style="font-size:11.5px;font-weight:800;color:#7dd3fc;margin-bottom:5px;">📊 ${escapeHtml(cohortLabel)}</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:11px;">
          <div><div style="color:var(--muted);font-size:9.5px;">TOTAL / DAY</div><strong>${stats.total} hits • ${stats.dayPct}%</strong></div>
          <div><div style="color:var(--muted);font-size:9.5px;">PEAK HOUR</div><strong style="color:#fbbf24;">${stats.peakWindow}</strong></div>
          <div><div style="color:var(--muted);font-size:9.5px;">TOP WIND</div><strong style="color:#38bdf8;">${stats.topWindDetail}</strong></div>
        </div>
        <div style="font-size:10.5px;color:var(--muted);margin-top:5px;">
          Prime Dawn/Dusk: <strong style="color:var(--text);">${stats.primePct}%</strong> • Avg Temp: <strong style="color:var(--text);">${stats.avgTemp}</strong>${stats.avgPressure ? ` • Avg BP: <strong style="color:var(--text);">${stats.avgPressure}</strong>` : ''} • ${stats.camCount} cam${stats.camCount === 1 ? '' : 's'}
        </div>
        ${hopHtml}
      </div>` : ''}

      ${s.notes ? `<div class="card-box" style="padding:8px 10px;font-size:12px;line-height:1.4;"><strong>📝 Notes:</strong> ${escapeHtml(s.notes)}</div>` : ''}

      <div class="btn-row">
        ${cam ? `<button class="mini-btn" id="btnDetailJumpCam">📍 Jump to Cam</button>` : ''}
        <button class="mini-btn blue" id="btnDetailShowRoute">🗺️ Show Pattern</button>
        <button class="mini-btn green" id="btnDetailEdit">✏️ Edit</button>
      </div>
    `;

    // Wire photo hero & multi-photo switcher
    const photoIds = Array.isArray(s.photos) ? s.photos : [];
    const heroImg = document.getElementById('detailPhotoHero');
    const thumbStrip = document.getElementById('detailPhotoThumbs');
    const heroWrap = document.getElementById('detailPhotoHeroWrap');

    if (!photoIds.length) {
      heroWrap.style.display = 'none';
    } else {
      const records = await Promise.all(photoIds.map(pid => dbGet('photos', pid)));
      const validRecs = records.filter(r => r && r.blob);
      if (!validRecs.length) {
        heroWrap.style.display = 'none';
      } else {
        let currentRec = validRecs.find(r => r.id === activePhotoId) || validRecs[0];
        const showHero = (rec) => {
          currentRec = rec;
          const url = URL.createObjectURL(rec.blob);
          heroImg.onload = () => URL.revokeObjectURL(url);
          heroImg.src = url;
          heroImg.onclick = () => openLightboxBlob(rec.blob);
        };
        showHero(currentRec);

        if (validRecs.length > 1) {
          validRecs.forEach(rec => {
            const url = URL.createObjectURL(rec.blob);
            const wrap = document.createElement('div');
            wrap.className = 'photo-thumb-wrap';
            wrap.style.width = '52px';
            wrap.style.height = '52px';
            wrap.innerHTML = `<img src="${url}" />`;
            const ti = wrap.querySelector('img');
            ti.onload = () => URL.revokeObjectURL(url);
            wrap.onclick = () => showHero(rec);
            thumbStrip.appendChild(wrap);
          });
        } else {
          thumbStrip.style.display = 'none';
        }
      }
    }

    document.getElementById('btnDetailJumpCam')?.addEventListener('click', () => {
      if (cam) {
        map.setView([cam.lat, cam.lng], Math.max(map.getZoom(), 17));
        camPhotoDetailModal.classList.remove('open');
        camHubModal.classList.remove('open');
      }
    });

    document.getElementById('btnDetailShowRoute')?.addEventListener('click', () => {
      camPrefs.showOverlay = true;
      camPrefs.ovTarget = s.targetName ? s.targetName : (s.species === 'buck' ? '__bucks__' : (s.species === 'doe' ? '__does__' : (s.species === 'bear' ? '__bears__' : '__all__')));
      camPrefs.ovDays = 0;
      camPrefs.ovTod = 'all';
      saveCamPrefs();
      renderPatternMapOverlay();
      const pts = filterSightings({ target: camPrefs.ovTarget })
        .map(x => findCameraById(x.camId)).filter(Boolean).map(c => [c.lat, c.lng]);
      if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 16));
      else if (pts.length >= 2) map.fitBounds(L.latLngBounds(pts), { padding: [60, 60] });
      camPhotoDetailModal.classList.remove('open');
      camHubModal.classList.remove('open');
      showToast(`Showing ${s.targetName || sp.label} pattern on map`);
    });

    document.getElementById('btnDetailEdit')?.addEventListener('click', () => {
      camPhotoDetailModal.classList.remove('open');
      openSightingModal(s.id);
    });

    camPhotoDetailModal.classList.add('open');
  }

  // Tab 2: Sightings Log Feed
  function renderSightingsList() {
    const box = document.getElementById('camSightingsList');
    if (!box) return;
    const camId = document.getElementById('camLogFilterCam')?.value || 'all';
    const target = document.getElementById('camLogFilterTarget')?.value || '__all__';
    const list = filterSightings({ camId, target })
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    if (!list.length) {
      box.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:8px;">No sightings match this filter. Tap <strong>📸 Log Sighting</strong> to record a trail camera capture.</div>`;
      return;
    }

    box.innerHTML = '';
    list.forEach(s => {
      const cam = findCameraById(s.camId);
      const sp = SPECIES_META[s.species] || SPECIES_META.buck;
      const tod = classifyTimeOfDay(s.timestamp);
      const titleStr = s.targetName ? `${sp.icon} ${escapeHtml(s.targetName)} (${sp.label})` : `${sp.icon} ${sp.label}`;
      const metaBits = [
        cam ? `📷 ${escapeHtml(cam.name)}` : '📷 Deleted Cam',
        formatDateTimeShort(s.timestamp)
      ];
      if (s.windDir) {
        const wSpd = s.weather && s.weather.windMph !== null && s.weather.windMph !== undefined ? ` ${s.weather.windMph}mph` : '';
        metaBits.push(`🌬️ ${escapeHtml(s.windDir)}${wSpd}`);
      }
      if (s.temp !== null && s.temp !== undefined && s.temp !== '') metaBits.push(`${s.temp}°F`);
      if (s.weather && s.weather.pressureInHg) {
        const trArrow = s.weather.pressureTrend === 'Rising' ? '↑' : (s.weather.pressureTrend === 'Falling' ? '↓' : '→');
        metaBits.push(`${s.weather.pressureInHg}" ${trArrow}`);
      }
      if (s.weather && s.weather.condition) metaBits.push(s.weather.condition);
      if (s.travelDir) metaBits.push(`→ ${escapeHtml(s.travelDir)}`);

      const row = document.createElement('div');
      row.className = 'list-item';
      row.style.flexDirection = 'column';
      row.style.alignItems = 'stretch';
      row.innerHTML = `
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:6px;">
          <div class="list-main">
            <div class="list-name">${titleStr} <span class="tod-pill ${tod.cls}">${tod.label}</span></div>
            <div class="list-meta">${metaBits.join(' • ')}</div>
            ${s.notes ? `<div style="font-size:11.5px;color:var(--text);margin-top:4px;opacity:0.9;">${escapeHtml(s.notes)}</div>` : ''}
          </div>
          <div style="display:flex;gap:2px;flex-shrink:0;">
            <button class="mini-btn" data-act="edit" style="padding:3px 7px;font-size:11px;">✏️</button>
            <button class="icon-del" data-act="del" title="Delete">🗑</button>
          </div>
        </div>
        <div class="photo-strip" data-photos style="margin-top:4px;"></div>
      `;

      row.querySelector('.list-main').onclick = () => {
        if (cam) {
          map.setView([cam.lat, cam.lng], Math.max(map.getZoom(), 17));
          camHubModal.classList.remove('open');
        }
      };
      row.querySelector('[data-act="edit"]').onclick = () => openSightingModal(s.id);
      row.querySelector('[data-act="del"]').onclick = async () => {
        if (!confirm('Delete this trail camera sighting?')) return;
        await deleteSighting(s.id);
      };

      const pStrip = row.querySelector('[data-photos]');
      if (s.photos && s.photos.length) {
        s.photos.forEach(async pid => {
          const rec = await dbGet('photos', pid);
          if (!rec || !rec.blob) return;
          const url = URL.createObjectURL(rec.blob);
          const wrap = document.createElement('div');
          wrap.className = 'photo-thumb-wrap';
          wrap.style.width = '56px';
          wrap.style.height = '56px';
          wrap.innerHTML = `<img src="${url}" />`;
          const img = wrap.querySelector('img');
          img.onload = () => URL.revokeObjectURL(url);
          img.onclick = (e) => { e.stopPropagation(); openLightboxBlob(rec.blob); };
          pStrip.appendChild(wrap);
        });
      } else {
        pStrip.style.display = 'none';
      }
      box.appendChild(row);
    });
  }

  document.getElementById('camLogFilterCam')?.addEventListener('change', renderSightingsList);
  document.getElementById('camLogFilterTarget')?.addEventListener('change', renderSightingsList);

  // Tab 3: Pattern Analytics Engine
  function renderPatternAnalytics() {
    const body = document.getElementById('patAnalyticsBody');
    if (!body) return;
    const camId = document.getElementById('patFilterCam')?.value || 'all';
    const target = document.getElementById('patFilterTarget')?.value || '__all__';
    const days = Number(camPrefs.patDays) || 0;
    const list = filterSightings({ camId, target, days });

    if (!list.length) {
      body.innerHTML = `<div class="card-box" style="font-size:12px;color:var(--muted);padding:10px;">No sightings in this filter yet. Log trail cam captures with timestamps and wind direction to unlock 24-hour activity charts, wind correlation, and buck movement patterns.</div>`;
      return;
    }

    const total = list.length;
    const dayLogs = list.filter(s => isDaylight(s.timestamp));
    const primeLogs = list.filter(s => classifyTimeOfDay(s.timestamp).key === 'prime');
    const dayPct = Math.round((dayLogs.length / total) * 100);
    const primePct = Math.round((primeLogs.length / total) * 100);

    // Hourly histogram (0..23)
    const hrBins = new Array(24).fill(0);
    list.forEach(s => {
      const h = new Date(s.timestamp).getHours();
      if (!isNaN(h)) hrBins[h]++;
    });
    let bestHr = 0, bestHrCnt = -1;
    for (let h = 0; h < 24; h++) {
      if (hrBins[h] > bestHrCnt) { bestHrCnt = hrBins[h]; bestHr = h; }
    }
    const fmtHr = h => {
      const ampm = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 || 12;
      return `${h12}${ampm}`;
    };
    const peakWindow = `${fmtHr(bestHr)}–${fmtHr((bestHr + 1) % 24)}`;

    // Wind correlation
    const windStats = {};
    WIND_DIRS_8.forEach(d => windStats[d] = { day: 0, night: 0, total: 0 });
    list.forEach(s => {
      const w8 = toWind8(s.windDir);
      if (!windStats[w8]) return;
      windStats[w8].total++;
      if (isDaylight(s.timestamp)) windStats[w8].day++;
      else windStats[w8].night++;
    });
    const sortedWinds = Object.entries(windStats).filter(e => e[1].total > 0)
      .sort((a, b) => (b[1].day - a[1].day) || (b[1].total - a[1].total));
    const topWind = sortedWinds.length ? `${sortedWinds[0][0]} (${sortedWinds[0][1].day}d/${sortedWinds[0][1].total})` : '--';
    const activeWind8 = toWind8(getActiveWind().dirFrom);

    // Temps
    const temps = list.map(s => Number(s.temp)).filter(n => !isNaN(n) && n !== 0);
    const avgTemp = temps.length ? `${Math.round(temps.reduce((a, b) => a + b, 0) / temps.length)}°F` : '--';

    // Build 24h SVG Bar Chart
    const maxHr = Math.max(1, ...hrBins);
    const W = 288, H = 88, padB = 16, padT = 8, plotH = H - padB - padT;
    const barW = W / 24;
    let barsSvg = '';
    for (let h = 0; h < 24; h++) {
      const bh = (hrBins[h] / maxHr) * plotH;
      const x = h * barW + 1.5;
      const y = H - padB - bh;
      const isPrime = (h >= 5 && h <= 8) || (h >= 16 && h <= 19);
      const isDay = h >= 9 && h <= 15;
      const fill = isPrime ? '#f59e0b' : (isDay ? '#4caf6e' : '#6366f1');
      barsSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(barW - 3).toFixed(1)}" height="${Math.max(1.5, bh).toFixed(1)}" rx="2" fill="${fill}" opacity="${hrBins[h] ? 0.92 : 0.16}"><title>${fmtHr(h)}: ${hrBins[h]} hits</title></rect>`;
    }
    const labelsSvg = [0, 6, 12, 18, 23].map(h => {
      const x = h * barW + barW / 2;
      const lbl = h === 0 ? '12a' : (h === 6 ? '6a' : (h === 12 ? '12p' : (h === 18 ? '6p' : '11p')));
      return `<text x="${x.toFixed(1)}" y="${H - 3}" text-anchor="middle" fill="#9eb0a4" font-size="8.5">${lbl}</text>`;
    }).join('');

    // Wind bars HTML
    const maxW = Math.max(1, ...sortedWinds.map(e => e[1].total));
    const windBarsHtml = sortedWinds.length ? sortedWinds.map(([dir, st]) => {
      const dayW = (st.day / maxW) * 100;
      const nightW = (st.night / maxW) * 100;
      const isLive = dir === activeWind8;
      return `
        <div class="bar-row">
          <span class="bar-lbl" style="${isLive ? 'color:#38bdf8;' : ''}">${dir}${isLive ? '★' : ''}</span>
          <div class="bar-track">
            <div class="bar-day" style="width:${dayW.toFixed(1)}%;"></div>
            <div class="bar-night" style="width:${nightW.toFixed(1)}%;"></div>
          </div>
          <span class="bar-cnt">${st.day}d / ${st.total}</span>
        </div>`;
    }).join('') : `<div style="font-size:11.5px;color:var(--muted);">No wind data logged yet.</div>`;

    // Tracked Individual Bucks / Animals Roster
    const targetGroups = new Map();
    list.forEach(s => {
      const nm = (s.targetName || '').trim();
      if (!nm) return;
      const cur = targetGroups.get(nm) || { name: nm, species: s.species, total: 0, day: 0, cams: new Set(), lastTs: 0 };
      cur.total++;
      if (isDaylight(s.timestamp)) cur.day++;
      if (s.camId) cur.cams.add(s.camId);
      const ts = new Date(s.timestamp).getTime();
      if (ts > cur.lastTs) cur.lastTs = ts;
      targetGroups.set(nm, cur);
    });
    const roster = Array.from(targetGroups.values()).sort((a, b) => b.total - a.total);

    body.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-val" style="color:${dayPct >= 40 ? '#4ade80' : '#a5b4fc'};">${dayPct}% Day</div>
          <div class="kpi-lbl">${primePct}% Dawn/Dusk • ${total} total</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val" style="color:#fbbf24;">${peakWindow}</div>
          <div class="kpi-lbl">Peak Hour (${bestHrCnt} hit${bestHrCnt === 1 ? '' : 's'})</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val" style="color:#38bdf8;">${topWind}</div>
          <div class="kpi-lbl">Top Daylight Wind</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val">${avgTemp}</div>
          <div class="kpi-lbl">Avg Temp • Live ${activeWind8}</div>
        </div>
      </div>

      <div class="card-box">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;font-weight:700;">
          <span>24-Hour Activity Pattern</span>
          <span style="font-size:9.5px;color:var(--muted);">
            <span style="color:#f59e0b;">■</span> Prime
            <span style="color:#4caf6e;">■</span> Midday
            <span style="color:#6366f1;">■</span> Night
          </span>
        </div>
        <svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${barsSvg}${labelsSvg}</svg>
      </div>

      <div class="card-box">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;font-weight:700;">
          <span>Wind Direction Correlation (Day / Total)</span>
          <span style="font-size:9.5px;color:#38bdf8;">★ Today: ${activeWind8}</span>
        </div>
        ${windBarsHtml}
      </div>

      <div class="card-box" id="patRosterBox">
        <div style="font-size:11px;font-weight:700;margin-bottom:4px;">🎯 Tracked Bucks & Individuals (${roster.length})</div>
        <div id="patRosterList"></div>
      </div>
    `;

    const rosterEl = document.getElementById('patRosterList');
    if (!roster.length) {
      rosterEl.innerHTML = `<div style="font-size:11.5px;color:var(--muted);">Name bucks or bears when logging sightings (e.g. "Split Brow 8") to build individual movement profiles.</div>`;
    } else {
      roster.forEach(r => {
        const sp = SPECIES_META[r.species] || SPECIES_META.buck;
        const pct = Math.round((r.day / r.total) * 100);
        const row = document.createElement('div');
        row.className = 'list-item';
        row.innerHTML = `
          <div class="list-main">
            <div class="list-name">${sp.icon} ${escapeHtml(r.name)}</div>
            <div class="list-meta">${r.total} hits • ${pct}% day • ${r.cams.size} cam${r.cams.size === 1 ? '' : 's'} • ${formatDateTimeShort(r.lastTs)}</div>
          </div>
          <button class="mini-btn blue" style="padding:4px 8px;font-size:10.5px;">🗺️ Route</button>
        `;
        row.querySelector('button').onclick = () => {
          camPrefs.showOverlay = true;
          camPrefs.ovTarget = r.name;
          camPrefs.ovDays = Number(camPrefs.patDays) || 0;
          camPrefs.ovTod = 'all';
          saveCamPrefs();
          renderPatternMapOverlay();
          const pts = filterSightings({ target: r.name, days: camPrefs.ovDays })
            .map(s => findCameraById(s.camId)).filter(Boolean).map(c => [c.lat, c.lng]);
          if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 16));
          else if (pts.length >= 2) map.fitBounds(L.latLngBounds(pts), { padding: [60, 60] });
          camHubModal.classList.remove('open');
          showToast(`Showing ${r.name} travel pattern on map`);
        };
        rosterEl.appendChild(row);
      });
    }
  }

  document.getElementById('patFilterCam')?.addEventListener('change', renderPatternAnalytics);
  document.getElementById('patFilterTarget')?.addEventListener('change', renderPatternAnalytics);
  document.querySelectorAll('#patTimeframeChips .f-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#patTimeframeChips .f-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      camPrefs.patDays = Number(chip.dataset.days) || 0;
      saveCamPrefs();
      renderPatternAnalytics();
    });
  });

  // Tab 4: Overlay Controls
  document.getElementById('btnApplyCamOverlay')?.addEventListener('click', () => {
    camPrefs.showOverlay = true;
    camPrefs.ovTarget = document.getElementById('ovFilterTarget').value;
    camPrefs.ovDays = Number(document.getElementById('ovFilterDays').value) || 0;
    camPrefs.ovTod = document.getElementById('ovFilterTod').value || 'all';
    saveCamPrefs();
    renderPatternMapOverlay();
    camHubModal.classList.remove('open');
    showToast('Trail cam pattern overlay active');
  });

  document.getElementById('btnClearCamOverlay')?.addEventListener('click', () => {
    camPrefs.showOverlay = false;
    saveCamPrefs();
    renderPatternMapOverlay();
    showToast('Pattern overlay cleared');
  });

  document.getElementById('chkCamPatterns')?.addEventListener('change', e => {
    camPrefs.showOverlay = e.target.checked;
    saveCamPrefs();
    renderPatternMapOverlay();
  });

  document.getElementById('chkCamFov')?.addEventListener('change', e => {
    camPrefs.showFov = e.target.checked;
    saveCamPrefs();
    renderCameraFovCones();
  });

  // =========================================================
  // 5A. PHOTO EXIF / XMP / FILENAME TIMESTAMP EXTRACTOR
  // =========================================================
  function isReasonablePhotoDate(d) {
    if (!d || isNaN(d.getTime())) return false;
    const yr = d.getFullYear();
    return yr >= 2005 && yr <= (new Date().getFullYear() + 1);
  }

  function parseStampDateString(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const s = raw.trim().replace(/\0+$/, '');
    if (!s || s.startsWith('0000')) return null;

    // Standard EXIF: "YYYY:MM:DD HH:MM:SS" or "YYYY-MM-DD HH:MM:SS" (wall-clock local time)
    const mExif = s.match(/^(\d{4})[:\-/](\d{2})[:\-/](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (mExif) {
      const d = new Date(
        Number(mExif[1]), Number(mExif[2]) - 1, Number(mExif[3]),
        Number(mExif[4]), Number(mExif[5]), Number(mExif[6] || 0)
      );
      return isReasonablePhotoDate(d) ? d : null;
    }

    // ISO-8601 with explicit timezone (e.g., XMP "2025-10-28T06:42:15-04:00" or "...Z")
    const mIso = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i);
    if (mIso) {
      if (mIso[7]) {
        const d = new Date(s);
        return isReasonablePhotoDate(d) ? d : null;
      }
      const d = new Date(
        Number(mIso[1]), Number(mIso[2]) - 1, Number(mIso[3]),
        Number(mIso[4]), Number(mIso[5]), Number(mIso[6] || 0)
      );
      return isReasonablePhotoDate(d) ? d : null;
    }
    return null;
  }

  function readAsciiBytes(view, start, maxLen) {
    const end = Math.min(view.byteLength, start + maxLen);
    let out = '';
    for (let i = start; i < end; i++) {
      const ch = view.getUint8(i);
      if (ch === 0) break;
      out += String.fromCharCode(ch);
    }
    return out;
  }

  function readTiffAsciiValue(view, tiffStart, entryOff, little) {
    if (entryOff + 12 > view.byteLength) return null;
    const type = view.getUint16(entryOff + 2, little);
    const count = view.getUint32(entryOff + 4, little);
    if (type !== 2 || count === 0 || count > 128) return null;
    const valOff = count <= 4 ? (entryOff + 8) : (tiffStart + view.getUint32(entryOff + 8, little));
    if (valOff < 0 || valOff >= view.byteLength) return null;
    return readAsciiBytes(view, valOff, count);
  }

  function parseTiffExif(view, tiffStart) {
    if (tiffStart < 0 || tiffStart + 8 > view.byteLength) return null;
    const byteOrder = view.getUint16(tiffStart, false);
    if (byteOrder !== 0x4949 && byteOrder !== 0x4D4D) return null;
    const little = (byteOrder === 0x4949);
    if (view.getUint16(tiffStart + 2, little) !== 0x002A) return null;

    const firstIfdRel = view.getUint32(tiffStart + 4, little);
    const ifd0 = tiffStart + firstIfdRel;
    if (ifd0 + 2 > view.byteLength) return null;

    let dateTime = null;
    let dateTimeOrig = null;
    let dateTimeDig = null;
    let exifIfdRel = null;

    const ifd0Count = view.getUint16(ifd0, little);
    for (let i = 0; i < ifd0Count; i++) {
      const ent = ifd0 + 2 + i * 12;
      if (ent + 12 > view.byteLength) break;
      const tag = view.getUint16(ent, little);
      if (tag === 0x0132) {
        dateTime = readTiffAsciiValue(view, tiffStart, ent, little);
      } else if (tag === 0x8769) {
        exifIfdRel = view.getUint32(ent + 8, little);
      }
    }

    if (exifIfdRel !== null) {
      const exifIfd = tiffStart + exifIfdRel;
      if (exifIfd + 2 <= view.byteLength) {
        const exifCount = view.getUint16(exifIfd, little);
        for (let i = 0; i < exifCount; i++) {
          const ent = exifIfd + 2 + i * 12;
          if (ent + 12 > view.byteLength) break;
          const tag = view.getUint16(ent, little);
          if (tag === 0x9003) {
            dateTimeOrig = readTiffAsciiValue(view, tiffStart, ent, little);
          } else if (tag === 0x9004) {
            dateTimeDig = readTiffAsciiValue(view, tiffStart, ent, little);
          }
        }
      }
    }

    const bestRaw = dateTimeOrig || dateTimeDig || dateTime;
    const parsed = parseStampDateString(bestRaw);
    if (parsed) return { date: parsed, source: 'EXIF', raw: bestRaw };
    return null;
  }

  function parseXmpTimestamp(text) {
    if (!text) return null;
    const patterns = [
      /exif:DateTimeOriginal\s*=\s*"([^"]+)"/i,
      /<exif:DateTimeOriginal[^>]*>([^<]+)<\/exif:DateTimeOriginal>/i,
      /photoshop:DateCreated\s*=\s*"([^"]+)"/i,
      /<photoshop:DateCreated[^>]*>([^<]+)<\/photoshop:DateCreated>/i,
      /xmp:CreateDate\s*=\s*"([^"]+)"/i,
      /<xmp:CreateDate[^>]*>([^<]+)<\/xmp:CreateDate>/i,
      /tiff:DateTime\s*=\s*"([^"]+)"/i
    ];
    for (const re of patterns) {
      const m = text.match(re);
      if (m && m[1]) {
        const d = parseStampDateString(m[1]);
        if (d) return { date: d, source: 'XMP', raw: m[1] };
      }
    }
    return null;
  }

  function extractFromJpeg(view) {
    if (view.byteLength < 4 || view.getUint16(0, false) !== 0xFFD8) return null;
    let off = 2;
    let xmpHit = null;
    while (off + 4 <= view.byteLength) {
      if (view.getUint8(off) !== 0xFF) break;
      while (off < view.byteLength && view.getUint8(off) === 0xFF) off++;
      if (off >= view.byteLength) break;
      const marker = view.getUint8(off++);
      if (marker === 0xDA || marker === 0xD9) break;
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
      if (off + 2 > view.byteLength) break;
      const segLen = view.getUint16(off, false);
      if (segLen < 2 || off + segLen > view.byteLength) break;
      const payloadStart = off + 2;
      const payloadLen = segLen - 2;
      if (marker === 0xE1) {
        if (payloadLen >= 14 && readAsciiBytes(view, payloadStart, 6) === 'Exif') {
          const hit = parseTiffExif(view, payloadStart + 6);
          if (hit) return hit;
        } else if (payloadLen > 29 && readAsciiBytes(view, payloadStart, 29) === 'http://ns.adobe.com/xap/1.0/') {
          try {
            const bytes = new Uint8Array(view.buffer, view.byteOffset + payloadStart + 29, payloadLen - 29);
            const txt = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
            const hit = parseXmpTimestamp(txt);
            if (hit && !xmpHit) xmpHit = hit;
          } catch {}
        }
      }
      off += segLen;
    }
    return xmpHit;
  }

  function extractFromWebP(view) {
    if (view.byteLength < 12) return null;
    if (readAsciiBytes(view, 0, 4) !== 'RIFF' || readAsciiBytes(view, 8, 4) !== 'WEBP') return null;
    let off = 12;
    let xmpHit = null;
    while (off + 8 <= view.byteLength) {
      const fourcc = readAsciiBytes(view, off, 4);
      const size = view.getUint32(off + 4, true);
      const dataStart = off + 8;
      if (dataStart + size > view.byteLength) break;
      if (fourcc === 'EXIF') {
        const hasPrefix = size >= 6 && readAsciiBytes(view, dataStart, 6) === 'Exif';
        const hit = parseTiffExif(view, hasPrefix ? dataStart + 6 : dataStart);
        if (hit) return hit;
      } else if (fourcc === 'XMP ') {
        try {
          const bytes = new Uint8Array(view.buffer, view.byteOffset + dataStart, size);
          const txt = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          const hit = parseXmpTimestamp(txt);
          if (hit && !xmpHit) xmpHit = hit;
        } catch {}
      }
      off = dataStart + size + (size % 2);
    }
    return xmpHit;
  }

  function extractFromPng(view) {
    if (view.byteLength < 16 || view.getUint32(0, false) !== 0x89504E47) return null;
    let off = 8;
    let xmpHit = null;
    while (off + 12 <= view.byteLength) {
      const size = view.getUint32(off, false);
      const type = readAsciiBytes(view, off + 4, 4);
      const dataStart = off + 8;
      if (dataStart + size > view.byteLength) break;
      if (type === 'eXIf') {
        const hit = parseTiffExif(view, dataStart);
        if (hit) return hit;
      } else if (type === 'iTXt' || type === 'tEXt') {
        try {
          const bytes = new Uint8Array(view.buffer, view.byteOffset + dataStart, Math.min(size, 65536));
          const txt = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          const hit = parseXmpTimestamp(txt);
          if (hit && !xmpHit) xmpHit = hit;
        } catch {}
      }
      off = dataStart + size + 4;
    }
    return xmpHit;
  }

  function extractGenericContainerExif(view) {
    // Handles HEIC/HEIF or non-standard containers embedding Exif\0\0 + TIFF
    const limit = Math.min(view.byteLength - 14, 262144);
    for (let i = 0; i < limit; i++) {
      if (
        view.getUint8(i) === 0x45 && view.getUint8(i + 1) === 0x78 &&
        view.getUint8(i + 2) === 0x69 && view.getUint8(i + 3) === 0x66 &&
        view.getUint8(i + 4) === 0x00 && view.getUint8(i + 5) === 0x00
      ) {
        const hit = parseTiffExif(view, i + 6);
        if (hit) return hit;
      }
    }
    return null;
  }

  function parseTimestampFromFilename(filename) {
    if (!filename) return null;
    // Matches YYYYMMDD_HHMMSS, YYYY-MM-DD_HH-MM-SS, YYYY_MM_DD_HH_MM, etc.
    const m = filename.match(/(20\d{2})[-_]?([01]\d)[-_]?([0-3]\d)[ T_-]?([0-2]\d)[-:_]?([0-5]\d)(?:[-:_]?([0-5]\d))?/);
    if (m) {
      const yr = Number(m[1]), mo = Number(m[2]), dy = Number(m[3]);
      const hr = Number(m[4]), mi = Number(m[5]), sc = Number(m[6] || 0);
      if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31 && hr >= 0 && hr <= 23 && mi >= 0 && mi <= 59) {
        const d = new Date(yr, mo - 1, dy, hr, mi, sc);
        if (isReasonablePhotoDate(d)) return { date: d, source: 'Filename', raw: m[0] };
      }
    }
    return null;
  }

  async function extractPhotoTimestamp(file) {
    if (!file) return null;
    try {
      const buf = await file.arrayBuffer();
      const view = new DataView(buf);
      const hit = extractFromJpeg(view) || extractFromWebP(view) || extractFromPng(view) || extractGenericContainerExif(view);
      if (hit) return hit;
    } catch {}

    const fnHit = parseTimestampFromFilename(file.name);
    if (fnHit) return fnHit;

    if (file.lastModified && Math.abs(Date.now() - file.lastModified) > 120000) {
      const d = new Date(file.lastModified);
      if (isReasonablePhotoDate(d)) {
        return { date: d, source: 'File', raw: d.toISOString() };
      }
    }
    return null;
  }

  // =========================================================
  // 5B. HISTORICAL WEATHER FETCHER (OPEN-METEO ARCHIVE / HOURLY)
  // =========================================================
  const histWxCache = new Map();

  function describeWmoCode(code) {
    const c = Number(code);
    if (isNaN(c)) return '';
    if (c === 0) return '☀️ Clear';
    if (c === 1) return '🌤️ Mostly Clear';
    if (c === 2) return '⛅ Partly Cloudy';
    if (c === 3) return '☁️ Overcast';
    if (c === 45 || c === 48) return '🌫️ Fog';
    if (c >= 51 && c <= 57) return '🌦️ Drizzle';
    if (c >= 61 && c <= 65) return '🌧️ Rain';
    if (c === 66 || c === 67) return '🌨️ Freezing Rain';
    if (c >= 71 && c <= 77) return '❄️ Snow';
    if (c >= 80 && c <= 82) return '🌦️ Showers';
    if (c === 85 || c === 86) return '❄️ Snow Showers';
    if (c >= 95) return '⛈️ Storm';
    return '☁️ Cloudy';
  }

  function formatIsoDateLocal(d) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  async function queryOpenMeteoRange(baseUrl, lat, lng, startStr, endStr) {
    const url = `${baseUrl}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
      `&start_date=${startStr}&end_date=${endStr}` +
      `&hourly=temperature_2m,relative_humidity_2m,precipitation,weather_code,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
      `&wind_speed_unit=mph&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.hourly || !Array.isArray(data.hourly.time)) return null;
    return data.hourly;
  }

  function pickHourFromSeries(hourly, dateObj, sourceLabel) {
    // Round to nearest hour (e.g., 6:42 -> 07:00)
    const rounded = new Date(dateObj.getTime() + 30 * 60000);
    const pad = n => String(n).padStart(2, '0');
    const targetKey = `${formatIsoDateLocal(rounded)}T${pad(rounded.getHours())}:00`;
    let idx = hourly.time.indexOf(targetKey);
    if (idx < 0) {
      const exactKey = `${formatIsoDateLocal(dateObj)}T${pad(dateObj.getHours())}:00`;
      idx = hourly.time.indexOf(exactKey);
    }
    if (idx < 0) return null;

    const tempVal = hourly.temperature_2m?.[idx];
    const windSpdVal = hourly.wind_speed_10m?.[idx];
    const windDegVal = hourly.wind_direction_10m?.[idx];
    if (tempVal === null || tempVal === undefined) return null;

    const gustVal = hourly.wind_gusts_10m?.[idx];
    const pressVal = hourly.pressure_msl?.[idx];
    const prevPressVal = idx >= 3 ? hourly.pressure_msl?.[idx - 3] : null;
    const rhVal = hourly.relative_humidity_2m?.[idx];
    const precipVal = hourly.precipitation?.[idx];
    const wmoVal = hourly.weather_code?.[idx];

    let pressureTrend = 'Steady';
    if (pressVal != null && prevPressVal != null) {
      const diff = pressVal - prevPressVal;
      if (diff >= 0.8) pressureTrend = 'Rising';
      else if (diff <= -0.8) pressureTrend = 'Falling';
    }

    const windMph = windSpdVal != null ? Math.round(windSpdVal) : null;
    const windDir = (windSpdVal != null && windSpdVal < 2)
      ? 'Calm'
      : (windDegVal != null ? toWind8(Number(windDegVal)) : 'NW');

    return {
      temp: Math.round(tempVal),
      windDir,
      windDeg: windDegVal != null ? Math.round(windDegVal) : null,
      windMph,
      gustMph: gustVal != null ? Math.round(gustVal) : null,
      pressureInHg: pressVal != null ? (pressVal * 0.029529983).toFixed(2) : null,
      pressureTrend,
      humidity: rhVal != null ? Math.round(rhVal) : null,
      precipIn: precipVal != null ? Number(precipVal.toFixed(2)) : 0,
      weatherCode: wmoVal != null ? Number(wmoVal) : null,
      condition: describeWmoCode(wmoVal),
      hourMatched: hourly.time[idx],
      source: sourceLabel
    };
  }

  async function fetchHistoricalWeather(lat, lng, dateObj) {
    if (!navigator.onLine || !dateObj || isNaN(dateObj.getTime())) return null;
    const dayStr = formatIsoDateLocal(dateObj);
    const prevDay = new Date(dateObj.getTime() - 86400000);
    const prevStr = formatIsoDateLocal(prevDay);
    const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)},${dayStr}`;

    let cached = histWxCache.get(cacheKey);
    if (!cached) {
      const daysAgo = (Date.now() - dateObj.getTime()) / 86400000;
      const forecastUrl = 'https://api.open-meteo.com/v1/forecast';
      const archiveUrl = 'https://archive-api.open-meteo.com/v1/archive';

      // Forecast API serves past ~90 days + current day with zero archive lag; Archive API serves 1940..5 days ago.
      const primary = (daysAgo <= 55 && daysAgo >= -14)
        ? { url: forecastUrl, label: 'Open-Meteo Hourly' }
        : { url: archiveUrl, label: 'Open-Meteo Archive' };
      const secondary = (primary.url === forecastUrl)
        ? { url: archiveUrl, label: 'Open-Meteo Archive' }
        : { url: forecastUrl, label: 'Open-Meteo Hourly' };

      let hourly = null;
      let label = primary.label;
      try {
        hourly = await queryOpenMeteoRange(primary.url, lat, lng, prevStr, dayStr);
      } catch {}

      let picked = hourly ? pickHourFromSeries(hourly, dateObj, label) : null;
      if (!picked) {
        try {
          const fbHourly = await queryOpenMeteoRange(secondary.url, lat, lng, prevStr, dayStr);
          if (fbHourly) {
            hourly = fbHourly;
            label = secondary.label;
            picked = pickHourFromSeries(hourly, dateObj, label);
          }
        } catch {}
      }
      if (hourly) {
        cached = { hourly, label };
        histWxCache.set(cacheKey, cached);
      }
      return picked;
    }

    return pickHourFromSeries(cached.hourly, dateObj, cached.label);
  }

  // =========================================================
  // 5C. LOG / EDIT SIGHTING MODAL
  // =========================================================
  const camLogModal = document.getElementById('camLogModal');
  let editingSightingId = null;
  let logSelectedSpecies = 'buck';
  let logDraftPhotos = [];
  let logDraftWeather = null;
  let logDraftStampSource = null;
  let logWxSeq = 0;
  let logWxTimer = null;

  function renderLogStampBadge(text, isWarn = false) {
    const el = document.getElementById('logStampBadge');
    if (!el) return;
    if (!text) {
      el.style.display = 'none';
      el.textContent = '';
      return;
    }
    el.style.display = 'block';
    el.style.color = isWarn ? '#fbbf24' : '#7dd3fc';
    el.style.background = isWarn ? 'rgba(245,158,11,0.12)' : 'rgba(56,189,248,0.12)';
    el.style.borderColor = isWarn ? 'rgba(245,158,11,0.35)' : 'rgba(56,189,248,0.32)';
    el.textContent = text;
  }

  function renderLogWxSummary(wx, loadingMsg = null) {
    const el = document.getElementById('logWxSummary');
    if (!el) return;
    if (loadingMsg) {
      el.style.display = 'block';
      el.innerHTML = `<span style="color:var(--muted);">${escapeHtml(loadingMsg)}</span>`;
      return;
    }
    if (!wx) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    const parts = [];
    if (wx.condition) parts.push(`<strong>${escapeHtml(wx.condition)}</strong>`);
    if (wx.temp !== null && wx.temp !== undefined) parts.push(`${wx.temp}°F`);
    if (wx.windDir) {
      const spd = wx.windMph != null ? ` ${wx.windMph} mph` : '';
      const gst = (wx.gustMph != null && wx.gustMph > (wx.windMph || 0) + 3) ? ` (G${wx.gustMph})` : '';
      parts.push(`🌬️ ${escapeHtml(wx.windDir)}${spd}${gst}`);
    }
    if (wx.pressureInHg) {
      const arrow = wx.pressureTrend === 'Rising' ? '↑' : (wx.pressureTrend === 'Falling' ? '↓' : '→');
      parts.push(`${wx.pressureInHg} inHg ${arrow} ${wx.pressureTrend}`);
    }
    if (wx.humidity != null) parts.push(`${wx.humidity}% RH`);
    if (wx.precipIn && wx.precipIn > 0) parts.push(`💧 ${wx.precipIn}"`);
    el.style.display = 'block';
    el.innerHTML = parts.join(' • ');
  }

  async function syncHistoricalWeatherForForm(silent = false) {
    const dtStr = document.getElementById('logDateTime')?.value;
    if (!dtStr) return;
    const d = new Date(dtStr);
    if (isNaN(d.getTime())) return;
    if (!navigator.onLine) {
      if (!silent) showToast('Offline — historical weather requires internet.');
      return;
    }

    const camId = document.getElementById('logCamSelect')?.value;
    const cam = findCameraById(camId);
    const lat = cam ? cam.lat : map.getCenter().lat;
    const lng = cam ? cam.lng : map.getCenter().lng;

    const seq = ++logWxSeq;
    renderLogWxSummary(null, '⏳ Fetching historical weather for capture time…');
    const btn = document.getElementById('btnLogFetchWx');
    if (btn) btn.disabled = true;

    try {
      const wx = await fetchHistoricalWeather(lat, lng, d);
      if (seq !== logWxSeq) return;
      if (wx) {
        logDraftWeather = wx;
        const windSel = document.getElementById('logWindDir');
        if (windSel && Array.from(windSel.options).some(o => o.value === wx.windDir)) {
          windSel.value = wx.windDir;
        }
        const tempInput = document.getElementById('logTemp');
        if (tempInput && wx.temp !== null && wx.temp !== undefined) {
          tempInput.value = wx.temp;
        }
        renderLogWxSummary(wx);
        if (!silent) showToast(`Historical weather synced (${wx.temp}°F, ${wx.windDir})`);
      } else {
        logDraftWeather = null;
        renderLogWxSummary(null, 'No historical weather available for that date/time.');
      }
    } catch {
      if (seq !== logWxSeq) return;
      renderLogWxSummary(null, 'Could not fetch historical weather right now.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function scheduleWeatherSync() {
    clearTimeout(logWxTimer);
    logWxTimer = setTimeout(() => syncHistoricalWeatherForForm(true), 450);
  }

  function selectLogSpecies(sp) {
    logSelectedSpecies = SPECIES_META[sp] ? sp : 'buck';
    document.querySelectorAll('#logSpeciesChips .sp-chip').forEach(b => {
      b.classList.toggle('active', b.dataset.sp === logSelectedSpecies);
    });
  }
  document.querySelectorAll('#logSpeciesChips .sp-chip').forEach(btn => {
    btn.addEventListener('click', () => selectLogSpecies(btn.dataset.sp));
  });

  function renderLogPhotos() {
    const strip = document.getElementById('logPhotoStrip');
    if (!strip) return;
    strip.innerHTML = '';
    logDraftPhotos.forEach((p, idx) => {
      const url = URL.createObjectURL(p.blob);
      const wrap = document.createElement('div');
      wrap.className = 'photo-thumb-wrap';
      wrap.innerHTML = `<img src="${url}" /><button type="button" class="photo-rm">✕</button>`;
      const img = wrap.querySelector('img');
      img.onload = () => URL.revokeObjectURL(url);
      img.onclick = () => openLightboxBlob(p.blob);
      wrap.querySelector('.photo-rm').onclick = () => {
        logDraftPhotos.splice(idx, 1);
        renderLogPhotos();
      };
      strip.appendChild(wrap);
    });
  }

  document.getElementById('btnLogAddPhoto')?.addEventListener('click', () => {
    document.getElementById('logPhotoInput').click();
  });
  document.getElementById('btnLogFetchWx')?.addEventListener('click', () => {
    syncHistoricalWeatherForForm(false);
  });
  document.getElementById('logDateTime')?.addEventListener('change', () => {
    scheduleWeatherSync();
  });
  document.getElementById('logCamSelect')?.addEventListener('change', () => {
    scheduleWeatherSync();
  });

  document.getElementById('logPhotoInput')?.addEventListener('change', async e => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    let bestStamp = null;
    const rank = { EXIF: 4, XMP: 3, Filename: 2, File: 1 };

    for (const file of files) {
      try {
        // Read EXIF / XMP / filename stamp BEFORE canvas compression strips metadata
        const stamp = await extractPhotoTimestamp(file);
        if (stamp && (!bestStamp || (rank[stamp.source] || 0) > (rank[bestStamp.source] || 0))) {
          bestStamp = stamp;
        }
        const blob = await compressImage(file);
        logDraftPhotos.push({
          id: 'camph_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          blob
        });
      } catch {
        showToast('Could not read photo.');
      }
    }
    e.target.value = '';
    renderLogPhotos();

    if (bestStamp) {
      logDraftStampSource = bestStamp.source;
      const dtInput = document.getElementById('logDateTime');
      if (dtInput) dtInput.value = toLocalInputValue(bestStamp.date);
      const niceStamp = bestStamp.date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) +
        ' • ' + bestStamp.date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const srcLabel = bestStamp.source === 'EXIF' ? 'Photo EXIF stamp'
        : (bestStamp.source === 'XMP' ? 'Photo XMP stamp'
          : (bestStamp.source === 'Filename' ? 'Filename stamp' : 'File timestamp'));
      renderLogStampBadge(`📷 ${srcLabel}: ${niceStamp}`, bestStamp.source === 'File');
      await syncHistoricalWeatherForForm(true);
      showToast(`Updated time & weather from ${srcLabel.toLowerCase()}`);
    } else {
      renderLogStampBadge('⚠️ No timestamp metadata found in photo — verify Date & Time manually.', true);
    }
  });

  function openSightingModal(editId = null, preselectCamId = null) {
    const cams = getCameraWaypoints();
    if (!cams.length) {
      showToast('Drop a Cell Cam or Non-Cell Cam pin first!', 3000);
      camHubModal.classList.remove('open');
      openWpModal(null);
      selectCategory('cellcam');
      return;
    }

    editingSightingId = editId;
    logDraftPhotos = [];
    logDraftWeather = null;
    logDraftStampSource = null;
    logWxSeq++;
    clearTimeout(logWxTimer);
    renderLogStampBadge(null);
    renderLogWxSummary(null);

    const camSel = document.getElementById('logCamSelect');
    camSel.innerHTML = cams.map(c => `<option value="${c.id}">${c.icon} ${escapeHtml(c.name)}</option>`).join('');

    const knownWrap = document.getElementById('logKnownTargets');
    const known = getKnownTargetNames();
    knownWrap.innerHTML = '';
    known.slice(0, 8).forEach(nm => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'f-chip';
      chip.textContent = `🎯 ${nm}`;
      chip.onclick = () => { document.getElementById('logTargetName').value = nm; };
      knownWrap.appendChild(chip);
    });

    if (editId) {
      const s = camSightings.find(x => x.id === editId);
      if (!s) return;
      document.getElementById('camLogModalTitle').textContent = '✏️ Edit Trail Cam Sighting';
      if (Array.from(camSel.options).some(o => o.value === s.camId)) camSel.value = s.camId;
      selectLogSpecies(s.species);
      document.getElementById('logTargetName').value = s.targetName || '';
      document.getElementById('logDateTime').value = toLocalInputValue(new Date(s.timestamp));
      document.getElementById('logTravelDir').value = s.travelDir || '';
      document.getElementById('logWindDir').value = s.windDir || 'NW';
      document.getElementById('logTemp').value = s.temp !== null && s.temp !== undefined ? s.temp : '';
      document.getElementById('logNotes').value = s.notes || '';
      logDraftWeather = s.weather || null;
      logDraftStampSource = s.stampSource || null;
      if (logDraftWeather) renderLogWxSummary(logDraftWeather);
      if (logDraftStampSource) {
        renderLogStampBadge(`📷 Timestamp synced from ${logDraftStampSource}`);
      }
      Promise.all((s.photos || []).map(pid => dbGet('photos', pid))).then(recs => {
        logDraftPhotos = recs.filter(Boolean).map(r => ({ id: r.id, blob: r.blob }));
        renderLogPhotos();
      });
    } else {
      document.getElementById('camLogModalTitle').textContent = '📸 Log Trail Cam Sighting';
      if (preselectCamId && Array.from(camSel.options).some(o => o.value === preselectCamId)) {
        camSel.value = preselectCamId;
      }
      selectLogSpecies('buck');
      document.getElementById('logTargetName').value = '';
      document.getElementById('logDateTime').value = toLocalInputValue(new Date());
      document.getElementById('logTravelDir').value = '';
      const w = getActiveWind();
      document.getElementById('logWindDir').value = toWind8(w.dirFrom);
      document.getElementById('logTemp').value = (w.temp !== null && w.temp !== undefined) ? w.temp : '';
      document.getElementById('logNotes').value = '';
      renderLogPhotos();
    }

    camLogModal.classList.add('open');
  }

  document.getElementById('btnCamLogCancel')?.addEventListener('click', () => {
    camLogModal.classList.remove('open');
  });

  document.getElementById('btnCamLogSave')?.addEventListener('click', async () => {
    const camId = document.getElementById('logCamSelect').value;
    if (!camId) { showToast('Select a trail camera.'); return; }
    const dtVal = document.getElementById('logDateTime').value;
    const tsDate = dtVal ? new Date(dtVal) : new Date();
    const timestamp = isNaN(tsDate.getTime()) ? new Date().toISOString() : tsDate.toISOString();
    const targetName = document.getElementById('logTargetName').value.trim();
    const travelDir = document.getElementById('logTravelDir').value;
    const windDir = document.getElementById('logWindDir').value;
    const tempRaw = document.getElementById('logTemp').value.trim();
    const temp = tempRaw !== '' ? Number(tempRaw) : null;
    const notes = document.getElementById('logNotes').value.trim();

    const photoIds = [];
    for (const p of logDraftPhotos) {
      await dbPut('photos', { id: p.id, blob: p.blob });
      photoIds.push(p.id);
    }

    const savedWeather = logDraftWeather ? { ...logDraftWeather, windDir, temp } : null;
    const nowIso = new Date().toISOString();
    if (editingSightingId) {
      const s = camSightings.find(x => x.id === editingSightingId);
      if (s) {
        for (const oid of (s.photos || [])) {
          if (!photoIds.includes(oid)) await dbDel('photos', oid);
        }
        s.camId = camId;
        s.species = logSelectedSpecies;
        s.targetName = targetName;
        s.timestamp = timestamp;
        s.travelDir = travelDir;
        s.windDir = windDir;
        s.temp = temp;
        s.weather = savedWeather;
        s.stampSource = logDraftStampSource;
        s.notes = notes;
        s.photos = photoIds;
        s.updated = nowIso;
      }
    } else {
      camSightings.unshift({
        id: 'cs_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        camId,
        species: logSelectedSpecies,
        targetName,
        timestamp,
        travelDir,
        windDir,
        temp,
        weather: savedWeather,
        stampSource: logDraftStampSource,
        notes,
        photos: photoIds,
        created: nowIso,
        updated: nowIso
      });
    }

    saveCamSightings();
    camLogModal.classList.remove('open');
    refreshAll();
    showToast('Trail cam sighting saved!');
  });

  async function deleteSighting(id) {
    const s = camSightings.find(x => x.id === id);
    if (s && s.photos) {
      for (const pid of s.photos) await dbDel('photos', pid);
    }
    camSightings = camSightings.filter(x => x.id !== id);
    saveCamSightings();
    refreshAll();
    showToast('Sighting deleted.');
  }

  // =========================================================
  // 6. CAMERA METADATA QUICK EDITOR (Facing, Battery, Check Date)
  // =========================================================
  const camMetaModal = document.getElementById('camMetaModal');
  let editingMetaCamId = null;

  function openCamMetaModal(camId) {
    const cam = findCameraById(camId);
    if (!cam) return;
    editingMetaCamId = camId;
    const meta = cam.camMeta || {};
    document.getElementById('camMetaTitle').textContent = `⚙️ ${cam.name}`;
    document.getElementById('metaFacing').value = meta.facing !== undefined && meta.facing !== null ? String(meta.facing) : '';
    document.getElementById('metaBattery').value = meta.battery !== undefined && meta.battery !== null ? meta.battery : '';
    document.getElementById('metaLastCheck').value = meta.lastCheck || '';
    document.getElementById('metaStatus').value = meta.status || 'active';
    camMetaModal.classList.add('open');
  }

  document.getElementById('btnCamMetaCancel')?.addEventListener('click', () => {
    camMetaModal.classList.remove('open');
  });

  document.getElementById('btnCamMetaSave')?.addEventListener('click', () => {
    const cam = findCameraById(editingMetaCamId);
    if (!cam) return;
    const batRaw = document.getElementById('metaBattery').value.trim();
    cam.camMeta = {
      facing: document.getElementById('metaFacing').value,
      battery: batRaw !== '' ? Math.max(0, Math.min(100, Number(batRaw))) : '',
      lastCheck: document.getElementById('metaLastCheck').value,
      status: document.getElementById('metaStatus').value
    };
    cam.updated = new Date().toISOString();
    saveWaypoints();
    camMetaModal.classList.remove('open');
    renderCameraFovCones();
    renderCameraFleet();
    showToast('Camera settings saved!');
  });

  // =========================================================
  // 7. SCOUTING AI & SYNC BRIDGE
  // =========================================================
  function getAiSignals(bounds) {
    const out = [];
    camSightings.forEach(s => {
      const cam = findCameraById(s.camId);
      if (!cam || !bounds.contains([cam.lat, cam.lng])) return;
      const day = isDaylight(s.timestamp);
      if (s.species === 'buck') {
        out.push({
          lat: cam.lat,
          lng: cam.lng,
          wt: day ? 32 : 18,
          label: day ? 'Daylight Cam Buck' : 'Cam Buck'
        });
      } else if (day && (s.species === 'doe' || s.species === 'bear')) {
        out.push({ lat: cam.lat, lng: cam.lng, wt: 14, label: 'Daylight Cam Game' });
      }
    });
    return out;
  }

  function mergeSyncData(incoming) {
    const mapById = new Map(camSightings.map(s => [s.id, s]));
    let added = 0;
    for (const item of incoming) {
      if (!item || !item.id) continue;
      const cur = mapById.get(item.id);
      if (!cur) {
        mapById.set(item.id, item);
        added++;
      } else {
        const curTs = new Date(cur.updated || cur.created || 0).getTime();
        const inTs = new Date(item.updated || item.created || 0).getTime();
        if (inTs > curTs) {
          const mergedPhotos = Array.from(new Set([...(cur.photos || []), ...(item.photos || [])]));
          mapById.set(item.id, { ...item, photos: mergedPhotos });
        }
      }
    }
    camSightings = Array.from(mapById.values())
      .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
    saveCamSightings();
    refreshAll();
    return added;
  }

  function refreshAll() {
    updateSidecarSummary();
    renderCameraFovCones();
    renderPatternMapOverlay();
    if (camHubModal.classList.contains('open')) {
      populateFilterDropdowns();
      renderCameraFleet();
      renderPhotoGallery();
      renderSightingsList();
      renderPatternAnalytics();
    }
  }

  // Init checkboxes & initial render
  const chkFov = document.getElementById('chkCamFov');
  if (chkFov) chkFov.checked = camPrefs.showFov;
  const chkPat = document.getElementById('chkCamPatterns');
  if (chkPat) chkPat.checked = camPrefs.showOverlay;

  // Expose public bridge
  window.CamPatterns = {
    openHub: openCamHub,
    openSightingModal,
    renderWaypointCameraPanel,
    onWaypointsChanged: refreshAll,
    onWaypointDeleted: async function (wpId) {
      const orphaned = camSightings.filter(s => s.camId === wpId);
      for (const s of orphaned) {
        for (const pid of (s.photos || [])) await dbDel('photos', pid);
      }
      if (orphaned.length) {
        camSightings = camSightings.filter(s => s.camId !== wpId);
        saveCamSightings();
      }
      refreshAll();
    },
    getAiSignals,
    getSyncData: function () { return camSightings; },
    mergeSyncData,
    refresh: refreshAll
  };

  refreshAll();
})();
