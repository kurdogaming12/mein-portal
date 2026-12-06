(function () {
    const state = {
        currentUser: null,
        sessions: [],
        activeSessionId: null,
        selectedImageBase64: null,
        selectedImageMime: null,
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

    function formatInlineGeminiText(escapedText) {
        let out = escapedText;

        // Inline-Code `...`
        out = out.replace(/`([^`\n]+)`/g, '<code class="gem-inline-code">$1</code>');

        // Fett **...**
        out = out.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');

        // Kursiv *...* (nicht innerhalb von Wörtern mit doppelten Sternen)
        out = out.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

        return out;
    }

function formatGeminiMessage(rawText) {
        const text = String(rawText || '');
        const codeBlocks = [];

        const withPlaceholders = text.replace(/```([\w-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
            const idx = codeBlocks.length;
            codeBlocks.push({
                lang: String(lang || '').trim(),
                code: String(code || '').replace(/\n$/, '')
            });
            return `@@GEM_CODE_BLOCK_${idx}@@`;
        });

        const lines = withPlaceholders.split('\n');
        const htmlParts = [];
        let inList = false;

        function closeListIfOpen() {
            if (inList) {
                htmlParts.push('</ul>');
                inList = false;
            }
        }

        for (const line of lines) {
            const trimmed = line.trim();

            if (!trimmed) {
                closeListIfOpen();
                continue;
            }

            // Codeblock-Platzhalter
            const blockMatch = trimmed.match(/^@@GEM_CODE_BLOCK_(\d+)@@$/);
            if (blockMatch) {
                closeListIfOpen();
                const block = codeBlocks[Number(blockMatch[1])];
                if (block) {
                    htmlParts.push(
                        `<pre class="gem-code-block"><code>${escapeHtml(block.code)}</code></pre>`
                    );
                }
                continue;
            }

            // Überschriften (#, ##, ###)
            const headingMatch = line.match(/^\s*(#{1,3})\s+(.*)$/);
            if (headingMatch) {
                closeListIfOpen();
                const level = headingMatch[1].length; // 1, 2 oder 3
                const tag = level === 1 ? 'h4' : level === 2 ? 'h5' : 'h6';
                const headingContent = formatInlineGeminiText(escapeHtml(headingMatch[2].trim()));
                htmlParts.push(`<${tag} class="gem-h gem-h${level}">${headingContent}</${tag}>`);
                continue;
            }

            // Aufzählungslisten (- oder *)
            const listMatch = line.match(/^\s*[-*]\s+(.*)$/);
            if (listMatch) {
                if (!inList) {
                    htmlParts.push('<ul class="gem-list">');
                    inList = true;
                }
                htmlParts.push(`<li>${formatInlineGeminiText(escapeHtml(listMatch[1]))}</li>`);
                continue;
            }

            closeListIfOpen();
            htmlParts.push(`<p class="gem-p">${formatInlineGeminiText(escapeHtml(line))}</p>`);
        }

        closeListIfOpen();

        return htmlParts.join('');
    }

    async function mount(targetId = 'sec-ki') {
        const container = document.getElementById(targetId);
        if (!container) return;
        if (!state.mounted) {
            try {
                const res = await fetch('/ki/ki.html');
                if (res.ok) {
                    container.innerHTML = await res.text();
                }
            } catch (_) {}
            state.mounted = true;
        }
    }

    function updateTopicHeader() {
        const active = state.sessions.find((s) => s.id === state.activeSessionId);
        const label = document.getElementById('ki-active-topic');
        if (label) {
            label.textContent = active ? active.title : 'Neuer Chat';
        }
    }

    function renderChannels() {
        const list = document.getElementById('ki-channel-list');
        if (!list) return;

        if (!state.sessions.length) {
            list.innerHTML = '<div style="font-size:12px; color:#9ca3af; padding:6px;">Noch keine Kanäle</div>';
            updateTopicHeader();
            return;
        }

        list.innerHTML = state.sessions
            .map((s) => {
                const isAct = s.id === state.activeSessionId;
                return `
                    <div class="gem-channel-item ${isAct ? 'active' : ''}" onclick="window.PortalKI.selectChannel('${escapeHtml(s.id)}')">
                        <span class="gem-channel-title">${escapeHtml(s.title)}</span>
                        <span class="gem-channel-actions" onclick="event.stopPropagation()">
                            <button type="button" class="gem-mini-icon" title="Umbenennen" onclick="window.PortalKI.renameChannel('${escapeHtml(s.id)}')">✎</button>
                            <button type="button" class="gem-mini-icon" title="Löschen" onclick="window.PortalKI.deleteChannel('${escapeHtml(s.id)}')">✕</button>
                        </span>
                    </div>
                `;
            })
            .join('');

        updateTopicHeader();
    }

    async function loadChannels() {
        if (!state.currentUser) return;
        const res = await fetch(`/api/chats/${encodeURIComponent(state.currentUser)}`);
        const data = await res.json();
        state.sessions = data.sessions || [];
        if (!state.activeSessionId && state.sessions.length) {
            state.activeSessionId = state.sessions[0].id;
        }
        renderChannels();
    }

    async function createChannel() {
        if (!state.currentUser) return;
        const res = await fetch('/api/chats', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: state.currentUser,
                title: 'Neuer Chat'
            })
        });
        const data = await res.json();
        if (data.session) {
            state.activeSessionId = data.session.id;
            await loadChannels();
            await loadMessages(data.session.id);
        }
    }

    async function selectChannel(id) {
        state.activeSessionId = id;
        renderChannels();
        await loadMessages(id);
    }

    async function renameChannel(id) {
        const current = state.sessions.find((s) => s.id === id);
        const nextTitle = prompt('Neuer Kanalname:', current?.title || '');
        if (!nextTitle || !nextTitle.trim()) return;

        await fetch(`/api/chats/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: nextTitle.trim() })
        });
        await loadChannels();
    }

    async function deleteChannel(id) {
        await fetch(`/api/chats/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (state.activeSessionId === id) {
            state.activeSessionId = null;
        }
        await loadChannels();
        if (state.activeSessionId) {
            await loadMessages(state.activeSessionId);
        } else {
            renderEmptyStream();
        }
    }

    function renderEmptyStream() {
        const inner = document.getElementById('ki-stream-inner');
        if (!inner) return;
        inner.innerHTML = `
            <div class="gem-welcome">
                <h2>Wie kann ich dir helfen?</h2>
                <p>Schreibe ein Thema – der Kanalname passt sich automatisch dem Inhalt an.</p>
            </div>
        `;
    }

    async function loadMessages(sessionId) {
        const inner = document.getElementById('ki-stream-inner');
        if (!inner) return;

        if (!sessionId) {
            renderEmptyStream();
            return;
        }

        const res = await fetch(`/api/chats/${encodeURIComponent(sessionId)}/messages`);
        const data = await res.json();
        const msgs = data.messages || [];

        if (!msgs.length) {
            renderEmptyStream();
            return;
        }

        inner.innerHTML = msgs
            .map((m) => {
                if (m.role === 'user') {
                    return `
                        <div class="gem-turn-user">
                            <div>${escapeHtml(m.content)}</div>
                            ${
                                m.image_data
                                    ? `<img src="data:${m.image_mime || 'image/jpeg'};base64,${m.image_data}" class="chat-img-preview" alt="Bild">`
                                    : ''
                            }
                        </div>
                    `;
                }
                return `
                    <div class="gem-turn-ai">
                        <div class="gem-spark">✦</div>
                        <div class="gem-ai-body">${formatGeminiMessage(m.content)}</div>
                    </div>
                `;
            })
            .join('');

        const box = document.getElementById('ki-chat-box');
        if (box) box.scrollTop = box.scrollHeight;
    }

    function handleImageSelect(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        state.selectedImageMime = file.type || 'image/jpeg';
        const reader = new FileReader();
        reader.onload = () => {
            const resStr = String(reader.result || '');
            state.selectedImageBase64 = resStr.split(',')[1] || null;
            const badge = document.getElementById('ki-img-preview-badge');
            if (badge) {
                badge.textContent = `Bild angehängt: ${file.name} (Klicken zum Entfernen)`;
                badge.classList.remove('hidden');
                badge.onclick = clearImage;
            }
        };
        reader.readAsDataURL(file);
    }

    function clearImage() {
        state.selectedImageBase64 = null;
        state.selectedImageMime = null;
        const input = document.getElementById('ki-img-input');
        if (input) input.value = '';
        const badge = document.getElementById('ki-img-preview-badge');
        if (badge) {
            badge.textContent = '';
            badge.classList.add('hidden');
        }
    }

    async function sendPrompt() {
        const input = document.getElementById('ki-input');
        if (!input || !state.currentUser) return;
        const text = input.value.trim();
        if (!text && !state.selectedImageBase64) return;

        if (!state.activeSessionId) {
            await createChannel();
        }

        const sessionId = state.activeSessionId;
        const currentSession = state.sessions.find((s) => s.id === sessionId);
        const needsAutoTitle = !currentSession || currentSession.title === 'Neuer Chat';

        const imgData = state.selectedImageBase64;
        const imgMime = state.selectedImageMime;
        input.value = '';
        clearImage();

        const inner = document.getElementById('ki-stream-inner');
        if (inner) {
            if (inner.querySelector('.gem-welcome')) inner.innerHTML = '';
            inner.innerHTML += `
                <div class="gem-turn-user">
                    <div>${escapeHtml(text || 'Schau dir dieses Bild an:')}</div>
                    ${imgData ? `<img src="data:${imgMime || 'image/jpeg'};base64,${imgData}" class="chat-img-preview" alt="Bild">` : ''}
                </div>
                <div id="ki-pending-ai" class="gem-turn-ai">
                    <div class="gem-spark">✦</div>
                    <div class="gem-ai-body" style="color:#9ca3af;">Denkt nach...</div>
                </div>
            `;
            const box = document.getElementById('ki-chat-box');
            if (box) box.scrollTop = box.scrollHeight;
        }

        const res = await fetch('/api/ki', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                nachricht: text,
                imageBase64: imgData,
                imageMimeType: imgMime,
                sessionId,
                username: state.currentUser
            })
        });
        const data = await res.json();

        const pending = document.getElementById('ki-pending-ai');
        if (pending) {
            pending.outerHTML = `
                <div class="gem-turn-ai">
                    <div class="gem-spark">✦</div>
                    <div class="gem-ai-body">${formatGeminiMessage(data.antwort || '')}</div>
                </div>
            `;
        }

        if (needsAutoTitle && sessionId) {
            await fetch(`/api/chats/${encodeURIComponent(sessionId)}/auto-title`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ promptText: text || data.antwort || 'Thema' })
            });
            await loadChannels();
        }
    }

    async function init(username) {
        await mount('sec-ki');
        state.currentUser = username;
        state.activeSessionId = null;
        await loadChannels();
        if (state.activeSessionId) {
            await loadMessages(state.activeSessionId);
        } else {
            renderEmptyStream();
        }
    }

    function reset() {
        state.currentUser = null;
        state.sessions = [];
        state.activeSessionId = null;
        clearImage();
        renderEmptyStream();
    }

    window.addEventListener('DOMContentLoaded', () => {
        mount('sec-ki');
    });

    window.PortalKI = {
        mount,
        init,
        createChannel,
        selectChannel,
        renameChannel,
        deleteChannel,
        handleImageSelect,
        sendPrompt,
        reset
    };
})();