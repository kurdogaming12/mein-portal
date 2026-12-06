(function () {
    const state = {
        mounted: false,
        isAdmin: false
    };

    const COMING_SOON_ITEMS = [
        { id: 'slot-1', title: 'Spiel 1', note: 'Coming Soon' },
        { id: 'slot-2', title: 'Spiel 2', note: 'Coming Soon' },
        { id: 'slot-3', title: 'Spiel 3', note: 'Coming Soon' }
    ];

    async function mount(targetId = 'sec-spiele') {
        const container = document.getElementById(targetId);
        if (!container) return;
        if (!state.mounted) {
            try {
                const res = await fetch('/spiele/spiele.html');
                if (res.ok) {
                    container.innerHTML = await res.text();
                }
            } catch (_) {}
            state.mounted = true;
        }
        render();
    }

    function setAdminAccess(allowed) {
        state.isAdmin = Boolean(allowed);
        if (!state.isAdmin) {
            backToLobby();
        }
        if (state.mounted) {
            render();
        }
    }

    function render() {
        const infoEl = document.getElementById('cs-access-info');
        const cardsEl = document.getElementById('cs-cards');
        if (!cardsEl) return;

        if (infoEl) {
            infoEl.textContent = state.isAdmin
                ? 'Admin-Modus aktiv: Nur du kannst Bereiche öffnen.'
                : 'Coming Soon – Zugang nur für den Admin.';
        }

        cardsEl.innerHTML = COMING_SOON_ITEMS.map((item) => {
            const allowedClass = state.isAdmin ? 'admin-allowed' : '';
            const clickAttr = state.isAdmin
                ? `onclick="window.PortalSpiele.openAdminSlot('${item.id}')"`
                : '';
            const hintText = state.isAdmin
                ? 'Admin-Zugang freigeschaltet'
                : 'Gesperrt – Nur für Admin';

            return `
                <div class="cs-card ${allowedClass}" ${clickAttr}>
                    <span class="cs-tag">COMING SOON</span>
                    <div class="cs-name">${item.title}</div>
                    <div class="cs-hint">${hintText}</div>
                </div>
            `;
        }).join('');
    }

    function openAdminSlot(id) {
        if (!state.isAdmin) return;
        const item = COMING_SOON_ITEMS.find((x) => x.id === id) || COMING_SOON_ITEMS[0];

        document.getElementById('cs-lobby')?.classList.add('hidden');
        document.getElementById('cs-stage')?.classList.remove('hidden');

        const titleEl = document.getElementById('cs-stage-title');
        if (titleEl) titleEl.textContent = `${item.title} (Admin)`;

        const frame = document.getElementById('cs-game-frame');
        if (frame) {
            frame.srcdoc = `
                <!DOCTYPE html>
                <html lang="de">
                <body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0b12;color:#fff;font-family:system-ui,sans-serif;text-align:center;">
                    <div>
                        <div style="font-size:13px;color:#00f0ff;font-weight:700;margin-bottom:8px;">ADMIN-BEREICH</div>
                        <h2 style="margin:0 0 6px;">${item.title}</h2>
                        <p style="margin:0;color:#9ca3af;font-size:14px;">Coming Soon – nur für Admin sichtbar.</p>
                    </div>
                </body>
                </html>
            `;
        }
    }

    function backToLobby() {
        if (document.fullscreenElement) {
            document.exitFullscreen?.().catch(() => {});
        }
        const frame = document.getElementById('cs-game-frame');
        if (frame) {
            frame.removeAttribute('srcdoc');
            frame.src = 'about:blank';
        }
        document.getElementById('cs-stage')?.classList.add('hidden');
        document.getElementById('cs-lobby')?.classList.remove('hidden');
    }

    async function toggleFullscreen() {
        if (!state.isAdmin) return;
        const stage = document.getElementById('cs-stage');
        if (!stage) return;
        try {
            if (!document.fullscreenElement) {
                await stage.requestFullscreen();
            } else {
                await document.exitFullscreen();
            }
        } catch (_) {}
    }

    window.addEventListener('DOMContentLoaded', () => {
        mount('sec-spiele');
    });

    window.PortalSpiele = {
    mount,
    setAdminAccess,
    openAdminSlot,
    backToLobby,
    toggleFullscreen,
    isAdmin: () => Boolean(state.isAdmin)
};
})();