(function () {
    const state = {
        currentUser: null,
        isAdmin: false,
        friends: [],
        incoming: [],
        outgoing: [],
        supportSenders: [],
        activeTarget: 'Support',
        selectedImageBase64: null,
        selectedImageMime: null,
        lastMessageSignature: '',
        seenCounts: {},
        unreadCounts: {},
        pollTimer: null,
        mounted: false
    };

    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (m) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[m]));
    }

    function makeAvatarSrc(name, avData, avMime) {
        if (avData) {
            return `data:${avMime || 'image/jpeg'};base64,${avData}`;
        }
        const letter = String(name || '?').trim().charAt(0).toUpperCase() || '?';
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80">
            <defs>
                <linearGradient id="fcav" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#ff1e38"/>
                    <stop offset="100%" stop-color="#7f0012"/>
                </linearGradient>
            </defs>
            <rect width="80" height="80" rx="40" fill="url(#fcav)"/>
            <text x="40" y="52" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="34" font-weight="700">${escapeHtml(letter)}</text>
        </svg>`;
        return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
    }

    function ensureTabBadge() {
        const tabBtn = document.getElementById('tab-freunde');
        if (!tabBtn) return null;
        let badge = document.getElementById('freunde-notif-badge');
        if (!badge) {
            badge = document.createElement('span');
            badge.id = 'freunde-notif-badge';
            badge.className = 'notif-badge hidden';
            badge.textContent = '0';
            tabBtn.appendChild(badge);
        }
        return badge;
    }

    function updateTabBadge() {
        const badge = ensureTabBadge();
        if (!badge) return;
        const total = Object.values(state.unreadCounts || {}).reduce((acc, n) => acc + (Number(n) || 0), 0);
        if (total > 0) {
            badge.textContent = total > 99 ? '99+' : String(total);
            badge.classList.remove('hidden');
        } else {
            badge.textContent = '0';
            badge.classList.add('hidden');
        }
    }

    function isFreundeTabOpen() {
        return Boolean(document.getElementById('sec-freunde')?.classList.contains('active'));
    }

    function getFriendAvatar(username) {
        if (String(username).toLowerCase() === 'support') {
            return makeAvatarSrc('Support');
        }
        const f = state.friends.find((x) => x.username.toLowerCase() === String(username).toLowerCase());
        if (f) {
            return makeAvatarSrc(f.nickname || f.username, f.avatar_data, f.avatar_mime);
        }
        return makeAvatarSrc(username);
    }

    async function mount(targetId = 'sec-freunde') {
        const container = document.getElementById(targetId);
        if (!container) return;
        if (!state.mounted) {
            try {
                const res = await fetch('/freunde/freunde.html');
                if (res.ok) {
                    container.innerHTML = await res.text();
                }
            } catch (_) {}

            const styleTag = document.createElement('style');
            styleTag.textContent = `
                .fc-av-sm {
                    width: 28px;
                    height: 28px;
                    border-radius: 50%;
                    object-fit: cover;
                    flex-shrink: 0;
                    border: 1px solid rgba(255,255,255,0.18);
                }
                .fc-row-flex {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                    width: 100%;
                }
                .fc-row-left {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    min-width: 0;
                }
                .fc-plus-badge {
                    font-size: 11px;
                    font-weight: 700;
                    color: var(--cyan, #00f0ff);
                    background: rgba(0, 240, 255, 0.14);
                    border: 1px solid rgba(0, 240, 255, 0.35);
                    padding: 1px 7px;
                    border-radius: 999px;
                    flex-shrink: 0;
                }
                .fc-btn-remove-friend {
                    background: rgba(239, 68, 68, 0.18);
                    color: #fca5a5;
                    border: 1px solid rgba(239, 68, 68, 0.45);
                    border-radius: 8px;
                    padding: 6px 11px;
                    font-size: 12px;
                    font-weight: 600;
                    cursor: pointer;
                }
                .fc-btn-remove-friend:hover {
                    background: rgba(239, 68, 68, 0.3);
                    color: #ffffff;
                }
            `;
            document.head.appendChild(styleTag);

            const actionsBar = document.querySelector('#sec-freunde .fc-chat-actions, #sec-freunde .fc-header-actions');
            if (actionsBar && !document.getElementById('fc-remove-friend-btn')) {
                const rmBtn = document.createElement('button');
                rmBtn.type = 'button';
                rmBtn.id = 'fc-remove-friend-btn';
                rmBtn.className = 'fc-btn-remove-friend';
                rmBtn.textContent = 'Freund löschen';
                rmBtn.onclick = () => window.PortalFreunde.removeFriend();
                actionsBar.appendChild(rmBtn);
            }

            ensureTabBadge();
            state.mounted = true;
        }
    }

    function getDisplayNameForFriend(username) {
        const f = state.friends.find((x) => x.username.toLowerCase() === String(username).toLowerCase());
        if (f && f.nickname) return `${f.nickname} (${f.username})`;
        return username;
    }

    function renderSidebar() {
        const friendsEl = document.getElementById('fc-friends-list');
        const reqEl = document.getElementById('fc-requests-list');
        const pinEl = document.getElementById('fc-pinned-support');
        const tabOpen = isFreundeTabOpen();

        if (pinEl) {
            const isSupAct = state.activeTarget === 'Support';
            pinEl.classList.toggle('active', isSupAct);
            const supPlus = tabOpen && (state.unreadCounts['support'] || 0) > 0
                ? `<span class="fc-plus-badge">+${state.unreadCounts['support']}</span>`
                : '';
            pinEl.innerHTML = `
                <div class="fc-row-flex">
                    <div class="fc-row-left">
                        <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc('Support'))}" alt="Support">
                        <span>Support</span>
                    </div>
                    ${supPlus}
                </div>
            `;
        }

        if (friendsEl) {
            const blocks = [];

            if (state.isAdmin && state.supportSenders.length) {
                for (const s of state.supportSenders) {
                    const key = s.username.toLowerCase();
                    const isAct = state.activeTarget.toLowerCase() === key;
                    const plus = tabOpen && (state.unreadCounts[key] || 0) > 0
                        ? `<span class="fc-plus-badge">+${state.unreadCounts[key]}</span>`
                        : '';
                    blocks.push(`
                        <div class="fc-friend-item ${isAct ? 'active' : ''}" onclick="window.PortalFreunde.selectTarget('${escapeHtml(s.username)}')">
                            <div class="fc-row-flex">
                                <div class="fc-row-left">
                                    <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(s.username, s.avatar_data, s.avatar_mime))}" alt="${escapeHtml(s.username)}">
                                    <div>
                                        <div><b>${escapeHtml(s.username)}</b> <span class="fc-pin-tag">Support</span></div>
                                        <span class="fc-nick-sub">Anfrage an Support</span>
                                    </div>
                                </div>
                                ${plus}
                            </div>
                        </div>
                    `);
                }
            }

            for (const f of state.friends) {
                const key = f.username.toLowerCase();
                const isAct = state.activeTarget.toLowerCase() === key;
                const plus = tabOpen && (state.unreadCounts[key] || 0) > 0
                    ? `<span class="fc-plus-badge">+${state.unreadCounts[key]}</span>`
                    : '';
                blocks.push(`
                    <div class="fc-friend-item ${isAct ? 'active' : ''}" onclick="window.PortalFreunde.selectTarget('${escapeHtml(f.username)}')">
                        <div class="fc-row-flex">
                            <div class="fc-row-left">
                                <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(f.nickname || f.username, f.avatar_data, f.avatar_mime))}" alt="${escapeHtml(f.username)}">
                                <div>
                                    <div><b>${escapeHtml(f.nickname || f.username)}</b> <span style="font-size:10px; color:var(--text-muted);">#${escapeHtml(f.id)}</span></div>
                                    ${f.nickname ? `<span class="fc-nick-sub">${escapeHtml(f.username)}</span>` : ''}
                                </div>
                            </div>
                            ${plus}
                        </div>
                    </div>
                `);
            }

            friendsEl.innerHTML = blocks.length
                ? blocks.join('')
                : '<div style="font-size:11px; color:var(--text-muted);">Noch keine Freunde</div>';
        }

        if (reqEl) {
            const cards = [];
            for (const inc of state.incoming) {
                cards.push(`
                    <div class="fc-req-card">
                        <div class="fc-row-left">
                            <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(inc.username, inc.avatar_data, inc.avatar_mime))}" alt="${escapeHtml(inc.username)}">
                            <div><b>${escapeHtml(inc.username)}</b> <span style="color:var(--text-muted)">(#${escapeHtml(inc.id)})</span></div>
                        </div>
                        <div style="font-size:10px; color:var(--cyan);">Add-it Anfrage an dich</div>
                        <div class="fc-req-btns">
                            <button style="background:#10b981; color:#052e16;" onclick="window.PortalFreunde.respondRequest('${inc.requestId}', 'accepted')">Annehmen</button>
                            <button style="background:#ef4444; color:#fff;" onclick="window.PortalFreunde.respondRequest('${inc.requestId}', 'rejected')">Ablehnen</button>
                        </div>
                    </div>
                `);
            }
            for (const out of state.outgoing) {
                cards.push(`
                    <div class="fc-req-card">
                        <div class="fc-row-left">
                            <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(out.username, out.avatar_data, out.avatar_mime))}" alt="${escapeHtml(out.username)}">
                            <div><b>${escapeHtml(out.username)}</b> <span style="color:var(--text-muted)">(#${escapeHtml(out.id)})</span></div>
                        </div>
                        <div style="font-size:10px; color:#fbbf24;">Wartet auf Annahme...</div>
                    </div>
                `);
            }
            reqEl.innerHTML = cards.length
                ? cards.join('')
                : '<div style="font-size:11px; color:var(--text-muted);">Keine Anfragen</div>';
        }

        const nickBtn = document.getElementById('fc-nick-btn');
        const rmBtn = document.getElementById('fc-remove-friend-btn');
        const labelEl = document.getElementById('fc-active-target-label');
        const subEl = document.getElementById('fc-active-sub');
        const headerAv = document.getElementById('fc-active-avatar');

        if (headerAv) {
            headerAv.innerHTML = `<img class="fc-av-sm" src="${escapeHtml(getFriendAvatar(state.activeTarget))}" alt="${escapeHtml(state.activeTarget)}">`;
        }

        if (state.activeTarget === 'Support') {
            nickBtn?.classList.add('hidden');
            rmBtn?.classList.add('hidden');
            if (labelEl) labelEl.textContent = 'Support';
            if (subEl) subEl.textContent = 'Angepinnt · Admin';
        } else {
            const isFriend = state.friends.some((x) => x.username.toLowerCase() === state.activeTarget.toLowerCase());
            nickBtn?.classList.toggle('hidden', !isFriend);
            rmBtn?.classList.toggle('hidden', !isFriend);
            if (labelEl) labelEl.textContent = getDisplayNameForFriend(state.activeTarget);
            if (subEl) subEl.textContent = isFriend ? 'Direkt-Chat' : 'Support-Chat';
        }
    }

    async function pollUnreadForTarget(targetName) {
        if (!state.currentUser || !targetName) return;
        const key = String(targetName).toLowerCase();
        try {
            const res = await fetch(
                `/api/dm/${encodeURIComponent(state.currentUser)}/${encodeURIComponent(targetName)}`
            );
            const data = await res.json();
            const msgs = data.messages || [];
            const incomingCount = msgs.filter(
                (m) => String(m.sender_user || '').toLowerCase() !== state.currentUser.toLowerCase()
            ).length;

            const isCurrentOpen =
                isFreundeTabOpen() && state.activeTarget.toLowerCase() === key;

            if (isCurrentOpen) {
                state.seenCounts[key] = incomingCount;
                state.unreadCounts[key] = 0;
            } else {
                if (typeof state.seenCounts[key] !== 'number') {
                    state.seenCounts[key] = incomingCount;
                }
                const diff = Math.max(0, incomingCount - state.seenCounts[key]);
                state.unreadCounts[key] = diff;
            }
        } catch (_) {}
    }

    async function refreshUnreadCounts() {
        if (!state.currentUser) return;
        const targets = ['Support'];
        for (const f of state.friends) targets.push(f.username);
        if (state.isAdmin) {
            for (const s of state.supportSenders) targets.push(s.username);
        }
        const uniqueTargets = [...new Set(targets.map((t) => t.toLowerCase()))];
        for (const k of uniqueTargets) {
            const original =
                k === 'support'
                    ? 'Support'
                    : state.friends.find((f) => f.username.toLowerCase() === k)?.username ||
                      state.supportSenders.find((s) => s.username.toLowerCase() === k)?.username ||
                      k;
            await pollUnreadForTarget(original);
        }
        updateTabBadge();
        renderSidebar();
    }

    async function loadFriendsData() {
        if (!state.currentUser) return;
        try {
            const res = await fetch(`/api/friends/${encodeURIComponent(state.currentUser)}`);
            const data = await res.json();
            state.friends = data.friends || [];
            state.incoming = data.incoming || [];
            state.outgoing = data.outgoing || [];

            if (state.isAdmin) {
                const supRes = await fetch(`/api/support/senders/${encodeURIComponent(state.currentUser)}`);
                const supData = await supRes.json();
                state.supportSenders = supData.senders || [];
            }

            if (isFreundeTabOpen()) {
                const activeKey = state.activeTarget.toLowerCase();
                state.unreadCounts[activeKey] = 0;
            }

            renderSidebar();
            await refreshUnreadCounts();
        } catch (_) {}
    }

    async function selectTarget(target) {
        state.activeTarget = target || 'Support';
        state.lastMessageSignature = '';
        const key = state.activeTarget.toLowerCase();
        state.unreadCounts[key] = 0;
        updateTabBadge();
        renderSidebar();
        await loadMessages(true);
    }

    async function addFriend() {
        const input = document.getElementById('fc-add-id-input');
        const fb = document.getElementById('fc-add-feedback');
        if (!input || !state.currentUser) return;
        const targetId = input.value.trim();
        if (!targetId) return;

        const res = await fetch('/api/friends/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fromUser: state.currentUser, targetId })
        });
        const data = await res.json();
        if (data.status === 'error') {
            if (fb) fb.textContent = data.message;
            return;
        }
        input.value = '';
        if (fb) fb.textContent = `Add-it an ${data.targetName} gesendet (wartet auf Annahme)...`;
        await loadFriendsData();
    }

    async function respondRequest(requestId, decision) {
        await fetch('/api/friends/respond', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId, decision })
        });
        await loadFriendsData();
    }

    async function setNickname() {
        if (!state.currentUser || state.activeTarget === 'Support') return;
        const f = state.friends.find((x) => x.username.toLowerCase() === state.activeTarget.toLowerCase());
        const currentNick = f ? f.nickname : '';
        const nextNick = prompt(`Spitzname für ${state.activeTarget} (leer lassen zum Löschen):`, currentNick);
        if (nextNick === null) return;

        await fetch('/api/friends/nickname', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ownerUser: state.currentUser,
                friendUser: state.activeTarget,
                nickname: nextNick.trim()
            })
        });
        await loadFriendsData();
    }

    async function removeFriend() {
        if (!state.currentUser || state.activeTarget === 'Support') return;
        const isFriend = state.friends.some(
            (x) => x.username.toLowerCase() === state.activeTarget.toLowerCase()
        );
        if (!isFriend) return;

        const friendToRemove = state.activeTarget;
        const ok = confirm(`Möchtest du ${friendToRemove} wirklich aus deinen Freunden löschen?`);
        if (!ok) return;

        try {
            await fetch('/api/friends/remove', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username: state.currentUser,
                    friendUsername: friendToRemove
                })
            });
        } catch (_) {}

        delete state.unreadCounts[friendToRemove.toLowerCase()];
        delete state.seenCounts[friendToRemove.toLowerCase()];
        state.friends = state.friends.filter(
            (f) => f.username.toLowerCase() !== friendToRemove.toLowerCase()
        );
        state.activeTarget = 'Support';
        state.lastMessageSignature = '';
        updateTabBadge();
        renderSidebar();
        await loadMessages(true);
        await loadFriendsData();
    }

    async function deleteChat() {
        if (!state.currentUser || !state.activeTarget) return;

        await fetch(
            `/api/dm/thread/${encodeURIComponent(state.currentUser)}/${encodeURIComponent(state.activeTarget)}`,
            { method: 'DELETE' }
        );

        const key = state.activeTarget.toLowerCase();
        state.seenCounts[key] = 0;
        state.unreadCounts[key] = 0;
        state.lastMessageSignature = '';
        updateTabBadge();
        await loadMessages(true);
        await loadFriendsData();
    }

    async function loadMessages(forceScroll = false) {
        const box = document.getElementById('fc-chat-messages');
        if (!box || !state.currentUser) return;

        try {
            const res = await fetch(
                `/api/dm/${encodeURIComponent(state.currentUser)}/${encodeURIComponent(state.activeTarget)}`
            );
            const data = await res.json();
            const msgs = data.messages || [];

            const incomingCount = msgs.filter(
                (m) => String(m.sender_user || '').toLowerCase() !== state.currentUser.toLowerCase()
            ).length;
            const activeKey = state.activeTarget.toLowerCase();

            if (isFreundeTabOpen()) {
                state.seenCounts[activeKey] = incomingCount;
                state.unreadCounts[activeKey] = 0;
                updateTabBadge();
            }

            const sig = msgs.map((m) => `${m.id}:${m.content}:${m.edited ? 1 : 0}`).join('|');
            if (!forceScroll && sig === state.lastMessageSignature) return;
            state.lastMessageSignature = sig;

            if (!msgs.length) {
                box.innerHTML = `<div style="color:var(--text-muted); font-size:13px;">Noch keine Nachrichten in diesem Chat.</div>`;
                return;
            }

            box.innerHTML = msgs
                .map((m) => {
                    const mine = String(m.sender_user).toLowerCase() === state.currentUser.toLowerCase();
                    return `
                        <div class="fc-msg ${mine ? 'mine' : 'theirs'}">
                            <div>${escapeHtml(m.content)}</div>
                            ${
                                m.image_data
                                    ? `<img src="data:${m.image_mime || 'image/jpeg'};base64,${m.image_data}" class="chat-img-preview" alt="Bild">`
                                    : ''
                            }
                            <div class="fc-msg-meta">
                                <span>${escapeHtml(m.sender_user)}</span>
                                ${m.edited ? '<span>(bearbeitet)</span>' : ''}
                                ${
                                    mine
                                        ? `<span class="fc-msg-actions">
                                            <button onclick="window.PortalFreunde.editMessage('${m.id}', '${escapeHtml(m.content).replace(/'/g, '&#39;')}')">Ändern</button>
                                            <button onclick="window.PortalFreunde.deleteMessage('${m.id}')">Löschen</button>
                                          </span>`
                                        : ''
                                }
                            </div>
                        </div>
                    `;
                })
                .join('');
            box.scrollTop = box.scrollHeight;
        } catch (_) {}
    }

    function handleImageSelect(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        state.selectedImageMime = file.type || 'image/jpeg';
        const reader = new FileReader();
        reader.onload = () => {
            const resStr = String(reader.result || '');
            state.selectedImageBase64 = resStr.split(',')[1] || null;
            const badge = document.getElementById('fc-img-badge');
            if (badge) {
                badge.textContent = `Bild angehängt: ${file.name} (Klicken zum Entfernen)`;
                badge.classList.remove('hidden');
                badge.onclick = clearSelectedImage;
            }
        };
        reader.readAsDataURL(file);
    }

    function clearSelectedImage() {
        state.selectedImageBase64 = null;
        state.selectedImageMime = null;
        const input = document.getElementById('fc-img-input');
        if (input) input.value = '';
        const badge = document.getElementById('fc-img-badge');
        if (badge) {
            badge.textContent = '';
            badge.classList.add('hidden');
        }
    }

    async function sendMessage() {
        const input = document.getElementById('fc-msg-input');
        if (!input || !state.currentUser) return;
        const text = input.value.trim();
        if (!text && !state.selectedImageBase64) return;

        const imgData = state.selectedImageBase64;
        const imgMime = state.selectedImageMime;

        const res = await fetch('/api/dm/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                senderUser: state.currentUser,
                recipientUser: state.activeTarget,
                content: text,
                imageData: imgData,
                imageMime: imgMime
            })
        });
        const data = await res.json();
        if (data.status === 'ok') {
            input.value = '';
            clearSelectedImage();
            await loadMessages(true);
            await loadFriendsData();
        }
    }

    async function editMessage(id, currentText) {
        const nextText = prompt('Nachricht ändern:', currentText);
        if (!nextText || !nextText.trim()) return;

        await fetch(`/api/dm/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                senderUser: state.currentUser,
                content: nextText.trim()
            })
        });
        await loadMessages(true);
    }

    async function deleteMessage(id) {
        await fetch(`/api/dm/${encodeURIComponent(id)}?senderUser=${encodeURIComponent(state.currentUser)}`, {
            method: 'DELETE'
        });
        await loadMessages(true);
    }

    function startLiveSync() {
        clearInterval(state.pollTimer);
        state.pollTimer = setInterval(async () => {
            if (!state.currentUser) return;
            await loadFriendsData();
            await loadMessages(false);
        }, 2500);
    }

    function stopLiveSync() {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
    }

    async function init(username, isAdmin = false) {
        await mount('sec-freunde');
        state.currentUser = username;
        state.isAdmin = Boolean(isAdmin);
        state.activeTarget = 'Support';
        state.lastMessageSignature = '';
        state.seenCounts = {};
        state.unreadCounts = {};
        await loadFriendsData();
        await loadMessages(true);
        startLiveSync();
    }

    function reset() {
        stopLiveSync();
        state.currentUser = null;
        state.isAdmin = false;
        state.friends = [];
        state.incoming = [];
        state.outgoing = [];
        state.supportSenders = [];
        state.activeTarget = 'Support';
        state.lastMessageSignature = '';
        state.seenCounts = {};
        state.unreadCounts = {};
        updateTabBadge();
        clearSelectedImage();
    }

    window.addEventListener('DOMContentLoaded', () => {
        mount('sec-freunde');
    });

    window.PortalFreunde = {
        mount,
        init,
        addFriend,
        respondRequest,
        setNickname,
        removeFriend,
        deleteChat,
        selectTarget,
        handleImageSelect,
        sendMessage,
        editMessage,
        deleteMessage,
        loadFriendsData,
        reset
    };
})();