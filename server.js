const express = require('express');
const path = require('path');
const app = express();
const PORT = 3000;

// --- DEINE BESITZER-DATEN (Hier anpassen!) ---
const ADMIN_NAME = "Admin";
const ADMIN_PASS = "@@Sizar09";
// ----------------------------------------------

// --- DEIN GEMINI API-KEY (aus Google AI Studio) ---
const API_KEY = process.env.GEMINI_API_KEY || "GEMINI_API_KEY";
// ----------------------------------------------------

// --- DEINE NEON CONNECTION STRING (aus Neon Console) ---
const DATABASE_URL = process.env.DATABASE_URL || "DATABASE_URL";
// --------------------------------------------------------

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const hasDb = Boolean(DATABASE_URL && !DATABASE_URL.includes('DEIN_NEON_DATABASE_URL'));

async function neonQuery(query, params = []) {
    if (!hasDb) {
        throw new Error('Keine Neon DATABASE_URL konfiguriert');
    }
    const urlObj = new URL(DATABASE_URL);
    const host = urlObj.hostname;
    const database = urlObj.pathname.replace(/^\//, '') || 'neondb';
    const user = decodeURIComponent(urlObj.username);
    const password = decodeURIComponent(urlObj.password);

    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const response = await fetch(`https://${host}/sql`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Neon-Connection-String': `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}/${database}?sslmode=require`
                },
                body: JSON.stringify({ query, params })
            });
            const data = await response.json();
            if (!response.ok || data.message) {
                throw new Error(data.message || `Neon HTTP Fehler ${response.status}`);
            }
            return data.rows || [];
        } catch (err) {
            if (attempt === 2) throw err;
            await new Promise((r) => setTimeout(r, 250));
        }
    }
    return [];
}

async function initFreundeDb() {
    if (!hasDb) return;
    await neonQuery(`
        CREATE TABLE IF NOT EXISTS friend_requests (
            id TEXT PRIMARY KEY,
            from_user TEXT NOT NULL,
            to_user TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);
    await neonQuery(`
        CREATE TABLE IF NOT EXISTS friend_nicknames (
            owner_user TEXT NOT NULL,
            friend_user TEXT NOT NULL,
            nickname TEXT NOT NULL,
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            PRIMARY KEY (owner_user, friend_user)
        )
    `);
    await neonQuery(`
        CREATE TABLE IF NOT EXISTS direct_messages (
            id TEXT PRIMARY KEY,
            sender_user TEXT NOT NULL,
            recipient_user TEXT NOT NULL,
            content TEXT NOT NULL,
            image_data TEXT,
            image_mime TEXT,
            edited BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);
}

async function initDb() {
    if (!hasDb) {
        console.warn('WARNUNG: Kein NEON DATABASE_URL eingetragen.');
        return;
    }
    await neonQuery(`
        CREATE TABLE IF NOT EXISTS portal_users (
            id TEXT PRIMARY KEY,
            vorname TEXT NOT NULL,
            passwort TEXT NOT NULL,
            geburtsdatum TEXT,
            klasse TEXT,
            avatar_data TEXT,
            avatar_mime TEXT,
            status TEXT NOT NULL DEFAULT 'wartend',
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);
    await neonQuery(`ALTER TABLE portal_users ADD COLUMN IF NOT EXISTS geburtsdatum TEXT`);
    await neonQuery(`ALTER TABLE portal_users ADD COLUMN IF NOT EXISTS klasse TEXT`);
    await neonQuery(`ALTER TABLE portal_users ADD COLUMN IF NOT EXISTS avatar_data TEXT`);
    await neonQuery(`ALTER TABLE portal_users ADD COLUMN IF NOT EXISTS avatar_mime TEXT`);
    await neonQuery(`ALTER TABLE portal_users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()`);

    await neonQuery(`
        CREATE TABLE IF NOT EXISTS chat_sessions (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            title TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);
    await neonQuery(`
        CREATE TABLE IF NOT EXISTS chat_messages (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            image_data TEXT,
            image_mime TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);
    await neonQuery(`
        CREATE TABLE IF NOT EXISTS user_activities (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            action_type TEXT NOT NULL,
            tab_name TEXT,
            detail TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);

    await initFreundeDb();
    console.log('Neon Datenbank-Tabellen bereit.');
}

async function logActivity(username, actionType, tabName, detail) {
    if (!hasDb || !username) return;
    try {
        const id = 'act_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        await neonQuery(
            `INSERT INTO user_activities (id, username, action_type, tab_name, detail)
             VALUES ($1, $2, $3, $4, $5)`,
            [id, username.trim(), actionType || 'action', tabName || null, String(detail || '')]
        );
    } catch (err) {
        console.error('Activity-Log Fehler:', err?.message || err);
    }
}

async function getAllUsers(includeAvatars = false) {
    if (!hasDb) return [];
    const cols = includeAvatars
        ? `id, vorname, passwort, geburtsdatum, klasse, avatar_data, avatar_mime, status, created_at`
        : `id, vorname, passwort, geburtsdatum, klasse, status, created_at`;
    return await neonQuery(
        `SELECT ${cols}
         FROM portal_users
         ORDER BY created_at ASC`
    );
}

async function findUserByName(nameClean, includeAvatars = false) {
    if (!hasDb || !nameClean) return null;
    const cols = includeAvatars
        ? `id, vorname, passwort, geburtsdatum, klasse, avatar_data, avatar_mime, status, created_at`
        : `id, vorname, passwort, geburtsdatum, klasse, status, created_at`;
    const rows = await neonQuery(
        `SELECT ${cols}
         FROM portal_users
         WHERE LOWER(vorname) = LOWER($1)
         LIMIT 1`,
        [String(nameClean).trim()]
    );
    return rows[0] || null;
}

async function resolveUserIdentifier(ident) {
    const clean = String(ident || '').trim();
    if (!clean) return null;
    if (clean === '1' || clean.toLowerCase() === ADMIN_NAME.toLowerCase()) {
        return { id: '1', vorname: ADMIN_NAME, role: 'admin' };
    }
    const all = await getAllUsers(false);
    const byId = all.find((u) => String(u.id).trim() === clean);
    if (byId) return byId;
    return await findUserByName(clean, false);
}

// Erste Person = Admin (ID "1"), danach fortlaufend "2", "3", ...
async function getNextSequentialUserId() {
    const all = await getAllUsers(false);
    let maxNum = 1;
    for (const u of all) {
        const parsed = parseInt(String(u.id || '').trim(), 10);
        if (!Number.isNaN(parsed) && String(parsed) === String(u.id || '').trim() && parsed > maxNum) {
            maxNum = parsed;
        }
    }
    return String(maxNum + 1);
}

// 0. Registrierung direkt in Neon
app.post('/api/register', async (req, res) => {
    try {
        if (!hasDb) {
            return res.json({ status: 'error', message: 'Datenbank nicht verbunden.' });
        }
        const vorname = String(req.body?.vorname || '').trim();
        const passwort = String(req.body?.passwort || '');
        const geburtsdatum = String(req.body?.geburtsdatum || '').trim();
        const klasse = String(req.body?.klasse || '').trim();

        if (!vorname || !passwort || !geburtsdatum || !klasse) {
            return res.json({
                status: 'error',
                message: 'Bitte Vorname, Passwort, Geburtsdatum und Klasse ausfüllen.'
            });
        }
        if (vorname.toLowerCase() === ADMIN_NAME.toLowerCase()) {
            return res.json({
                status: 'error',
                message: 'Dieser Name wurde schon eingegeben.'
            });
        }

        const vorhanden = await findUserByName(vorname, false);
        if (vorhanden) {
            return res.json({
                status: 'error',
                message: 'Dieser Name wurde schon eingegeben.'
            });
        }

        const nextId = await getNextSequentialUserId();
        await neonQuery(
            `INSERT INTO portal_users (id, vorname, passwort, geburtsdatum, klasse, avatar_data, avatar_mime, status, created_at)
             VALUES ($1, $2, $3, $4, $5, NULL, NULL, 'wartend', NOW())`,
            [nextId, vorname, passwort, geburtsdatum, klasse]
        );

        return res.json({ status: 'wartend', vorname, id: nextId });
    } catch (err) {
        console.error('Registrierungs-Fehler:', err?.message || err);
        return res.json({ status: 'error', message: 'Fehler bei der Registrierung.' });
    }
});

// 1. Login direkt aus Neon
app.post('/api/auth', async (req, res) => {
    try {
        const kennung = String(req.body?.vorname || req.body?.id || '').trim();
        const passwort = String(req.body?.passwort || '');

        if (!kennung || !passwort) {
            return res.json({ status: 'error', message: 'Bitte Vorname und Passwort eingeben.' });
        }

        if (kennung.toLowerCase() === ADMIN_NAME.toLowerCase() || kennung === '1') {
            if (passwort === ADMIN_PASS) {
                await logActivity(ADMIN_NAME, 'login', 'KI', 'Besitzer/Admin eingeloggt');
                const adminUser = await findUserByName(ADMIN_NAME, true);
                return res.json({
                    status: 'ok',
                    role: 'admin',
                    id: '1',
                    vorname: ADMIN_NAME,
                    geburtsdatum: adminUser?.geburtsdatum || '',
                    klasse: adminUser?.klasse || 'Admin',
                    avatar_data: adminUser?.avatar_data || null,
                    avatar_mime: adminUser?.avatar_mime || null
                });
            }
            return res.json({ status: 'error', message: 'Falsches Besitzer-Passwort!' });
        }

        let gefunden = await findUserByName(kennung, true);
        if (!gefunden) {
            const allUsers = await getAllUsers(true);
            gefunden = allUsers.find((u) => String(u.id).trim() === kennung) || null;
        }

        if (!gefunden) {
            return res.json({
                status: 'error',
                message: 'Kein Konto gefunden. Bitte unten auf Registrierung klicken.'
            });
        }
        if (gefunden.passwort !== passwort) {
            return res.json({ status: 'error', message: 'Falsches Passwort für diesen Vornamen.' });
        }
        if (gefunden.status === 'wartend') {
            return res.json({ status: 'wartend', vorname: gefunden.vorname });
        }
        if (gefunden.status === 'abgelehnt') {
            return res.json({ status: 'error', message: 'Deine Anfrage wurde vom Besitzer abgelehnt.' });
        }

        await logActivity(gefunden.vorname, 'login', 'KI', 'Im Portal angemeldet');
        return res.json({
            status: 'ok',
            role: 'user',
            id: gefunden.id,
            vorname: gefunden.vorname,
            geburtsdatum: gefunden.geburtsdatum || '',
            klasse: gefunden.klasse || '',
            avatar_data: gefunden.avatar_data || null,
            avatar_mime: gefunden.avatar_mime || null
        });
    } catch (err) {
        console.error('Auth-Fehler:', err?.message || err);
        return res.json({ status: 'error', message: 'Fehler beim Login.' });
    }
});

// 1B. Profil abrufen (mit Avatar)
app.get('/api/profile/:username', async (req, res) => {
    try {
        const username = decodeURIComponent(req.params.username).trim();
        if (username.toLowerCase() === ADMIN_NAME.toLowerCase()) {
            const adminRow = await findUserByName(ADMIN_NAME, true);
            return res.json({
                profile: {
                    id: '1',
                    vorname: ADMIN_NAME,
                    geburtsdatum: adminRow?.geburtsdatum || '',
                    klasse: adminRow?.klasse || 'Admin',
                    avatar_data: adminRow?.avatar_data || null,
                    avatar_mime: adminRow?.avatar_mime || null,
                    status: 'aktiv'
                }
            });
        }
        const user = await findUserByName(username, true);
        if (!user) return res.json({ profile: null });
        const { passwort, ...safeUser } = user;
        res.json({ profile: safeUser });
    } catch (err) {
        console.error('Profil-Abruf Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden des Profils' });
    }
});

// 1C. Profil ändern direkt in Neon (ohne Passwort)
app.post('/api/profile/update', async (req, res) => {
    try {
        if (!hasDb) {
            return res.json({ status: 'error', message: 'Datenbank nicht verbunden.' });
        }
        const currentUsername = String(req.body?.currentUsername || '').trim();
        const neuerVorname = String(req.body?.vorname || '').trim();
        const geburtsdatum = String(req.body?.geburtsdatum || '').trim();
        const klasse = String(req.body?.klasse || '').trim();
        const avatarData = req.body?.avatarData ?? undefined;
        const avatarMime = req.body?.avatarMime ?? undefined;

        if (!currentUsername || !neuerVorname) {
            return res.json({ status: 'error', message: 'Vorname darf nicht leer sein.' });
        }

        const isAdmin = currentUsername.toLowerCase() === ADMIN_NAME.toLowerCase();
        if (!isAdmin && neuerVorname.toLowerCase() === ADMIN_NAME.toLowerCase()) {
            return res.json({ status: 'error', message: 'Dieser Name wurde schon eingegeben.' });
        }

        const existingWithName = await findUserByName(neuerVorname, false);
        if (
            existingWithName &&
            existingWithName.vorname.toLowerCase() !== currentUsername.toLowerCase()
        ) {
            return res.json({ status: 'error', message: 'Dieser Name wurde schon eingegeben.' });
        }

        const currentUserRow = await findUserByName(currentUsername, true);
        const nextAvData = avatarData !== undefined ? avatarData : (currentUserRow?.avatar_data || null);
        const nextAvMime = avatarMime !== undefined ? avatarMime : (currentUserRow?.avatar_mime || null);

        if (isAdmin) {
            if (currentUserRow) {
                await neonQuery(
                    `UPDATE portal_users
                     SET vorname = $1, geburtsdatum = $2, klasse = $3, avatar_data = $4, avatar_mime = $5
                     WHERE id = $6`,
                    [neuerVorname, geburtsdatum, klasse, nextAvData, nextAvMime, currentUserRow.id]
                );
            } else {
                await neonQuery(
                    `INSERT INTO portal_users (id, vorname, passwort, geburtsdatum, klasse, avatar_data, avatar_mime, status, created_at)
                     VALUES ('1', $1, $2, $3, $4, $5, $6, 'aktiv', NOW())`,
                    [neuerVorname, ADMIN_PASS, geburtsdatum, klasse, nextAvData, nextAvMime]
                );
            }
            if (neuerVorname !== currentUsername) {
                await neonQuery(`UPDATE chat_sessions SET username = $1 WHERE LOWER(username) = LOWER($2)`, [neuerVorname, currentUsername]);
                await neonQuery(`UPDATE user_activities SET username = $1 WHERE LOWER(username) = LOWER($2)`, [neuerVorname, currentUsername]);
            }
            await logActivity(neuerVorname, 'profile_update', null, 'Profil / Avatar aktualisiert');
            return res.json({
                status: 'ok',
                profile: {
                    id: '1',
                    vorname: neuerVorname,
                    geburtsdatum,
                    klasse,
                    avatar_data: nextAvData,
                    avatar_mime: nextAvMime,
                    status: 'aktiv'
                }
            });
        }

        if (!currentUserRow) {
            return res.json({ status: 'error', message: 'Nutzer nicht gefunden.' });
        }

        await neonQuery(
            `UPDATE portal_users
             SET vorname = $1, geburtsdatum = $2, klasse = $3, avatar_data = $4, avatar_mime = $5
             WHERE id = $6`,
            [neuerVorname, geburtsdatum, klasse, nextAvData, nextAvMime, currentUserRow.id]
        );
        if (neuerVorname !== currentUsername) {
            await neonQuery(`UPDATE chat_sessions SET username = $1 WHERE LOWER(username) = LOWER($2)`, [neuerVorname, currentUsername]);
            await neonQuery(`UPDATE user_activities SET username = $1 WHERE LOWER(username) = LOWER($2)`, [neuerVorname, currentUsername]);
        }
        await logActivity(neuerVorname, 'profile_update', null, 'Profil / Avatar aktualisiert');
        return res.json({
            status: 'ok',
            profile: {
                id: currentUserRow.id,
                vorname: neuerVorname,
                geburtsdatum,
                klasse,
                avatar_data: nextAvData,
                avatar_mime: nextAvMime,
                status: currentUserRow.status
            }
        });
    } catch (err) {
        console.error('Profil-Update Fehler:', err?.message || err);
        return res.json({ status: 'error', message: 'Fehler beim Speichern des Profils.' });
    }
});

// 2. Status-Check
app.get('/api/status/:vorname', async (req, res) => {
    const gefunden = await findUserByName(req.params.vorname.trim(), false);
    if (!gefunden) return res.json({ status: 'error' });
    res.json({ status: gefunden.status });
});

// 3. Aktivität speichern
app.post('/api/activity', async (req, res) => {
    const { username, type, tab, detail } = req.body || {};
    if (!username || !detail) return res.json({ ok: false });
    await logActivity(username, type || 'action', tab || null, detail);
    res.json({ ok: true });
});

// 4. Admin: Alle Nutzer (mit Avataren, ohne Passwort)
app.post('/api/admin/users', async (req, res) => {
    const adminPass = req.body?.adminPass;
    if (adminPass !== ADMIN_PASS) return res.status(403).json({ error: 'Kein Zugriff' });
    const users = await getAllUsers(true);
    res.json(users.map(({ passwort, ...rest }) => rest));
});





// Admin: Alle Daten/Dateien komplett löschen (Admin-Account bleibt erhalten)
app.post('/api/admin/wipe-all', async (req, res) => {
    try {
        const adminPass = req.body?.adminPass;
        if (adminPass !== ADMIN_PASS) {
            return res.status(403).json({ status: 'error', message: 'Kein Zugriff' });
        }

        if (hasDb) {
            await neonQuery(`DELETE FROM direct_messages`);
            await neonQuery(`DELETE FROM friend_requests`);
            await neonQuery(`DELETE FROM friend_nicknames`);
            await neonQuery(`DELETE FROM chat_messages`);
            await neonQuery(`DELETE FROM chat_sessions`);
            await neonQuery(`DELETE FROM user_activities`);
            await neonQuery(`DELETE FROM portal_users WHERE id <> '1' AND LOWER(vorname) <> LOWER($1)`, [ADMIN_NAME]);
        }

        return res.json({ status: 'ok', message: 'Alle Daten wurden gelöscht.' });
    } catch (err) {
        console.error('Wipe-All Fehler:', err?.message || err);
        return res.status(500).json({ status: 'error', message: 'Fehler beim Löschen aller Daten.' });
    }
});







// 5. Admin: Aktion direkt in Neon
app.post('/api/admin/action', async (req, res) => {
    const { adminPass, id, action } = req.body || {};
    if (adminPass !== ADMIN_PASS) return res.status(403).json({ error: 'Kein Zugriff' });
    if (hasDb) {
        if (action === 'delete') {
            await neonQuery(`DELETE FROM portal_users WHERE id = $1`, [id]);
        } else {
            await neonQuery(`UPDATE portal_users SET status = $1 WHERE id = $2`, [action, id]);
        }
    }
    res.json({ success: true });
});

// 6. Admin: Inspect (mit Avatar)
app.post('/api/admin/inspect/:username', async (req, res) => {
    try {
        const adminPass = req.body?.adminPass;
        if (adminPass !== ADMIN_PASS) return res.status(403).json({ error: 'Kein Zugriff' });
        const targetUser = decodeURIComponent(req.params.username).trim();
        const foundUser = await findUserByName(targetUser, true);
        const profile = foundUser
            ? {
                  id: foundUser.id,
                  vorname: foundUser.vorname,
                  geburtsdatum: foundUser.geburtsdatum || '',
                  klasse: foundUser.klasse || '',
                  avatar_data: foundUser.avatar_data || null,
                  avatar_mime: foundUser.avatar_mime || null,
                  status: foundUser.status || 'aktiv',
                  created_at: foundUser.created_at || null
              }
            : { vorname: targetUser };

        if (!hasDb) {
            return res.json({ username: targetUser, profile, sessions: [], messages: [], activities: [] });
        }

        const sessions = await neonQuery(
            `SELECT id, title, created_at, updated_at
             FROM chat_sessions
             WHERE LOWER(username) = LOWER($1)
             ORDER BY updated_at DESC`,
            [targetUser]
        );
        const messages = await neonQuery(
            `SELECT m.id, m.session_id, s.title AS session_title, m.role, m.content, m.created_at
             FROM chat_messages m
             JOIN chat_sessions s ON s.id = m.session_id
             WHERE LOWER(s.username) = LOWER($1)
             ORDER BY m.created_at DESC
             LIMIT 60`,
            [targetUser]
        );
        const activities = await neonQuery(
            `SELECT id, action_type, tab_name, detail, created_at
             FROM user_activities
             WHERE LOWER(username) = LOWER($1)
             ORDER BY created_at DESC
             LIMIT 60`,
            [targetUser]
        );

        res.json({
            username: targetUser,
            profile,
            sessions,
            messages,
            activities
        });
    } catch (err) {
        console.error('Inspect-Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Nutzerdaten' });
    }
});

// --- FREUNDE, SUPPORT & CHAT ---
app.get('/api/support/senders/:adminName', async (req, res) => {
    try {
        if (!hasDb) return res.json({ senders: [] });
        const adminName = decodeURIComponent(req.params.adminName).trim();
        const rows = await neonQuery(
            `SELECT DISTINCT sender_user
             FROM direct_messages
             WHERE LOWER(recipient_user) = LOWER($1) AND LOWER(sender_user) <> LOWER($1)`,
            [adminName]
        );
        const allUsers = await getAllUsers(false);
        const idMap = new Map();
        for (const u of allUsers) idMap.set(String(u.vorname).toLowerCase(), u.id);
        const senders = rows.map((r) => ({
            username: r.sender_user,
            id: idMap.get(String(r.sender_user).toLowerCase()) || ''
        }));
        res.json({ senders });
    } catch (err) {
        console.error('Support senders Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler' });
    }
});

app.get('/api/friends/:username', async (req, res) => {
    try {
        const username = decodeURIComponent(req.params.username).trim();
        if (!username || !hasDb) return res.json({ friends: [], incoming: [], outgoing: [] });

        const reqRows = await neonQuery(
            `SELECT id, from_user, to_user, status, created_at
             FROM friend_requests
             WHERE LOWER(from_user) = LOWER($1) OR LOWER(to_user) = LOWER($1)
             ORDER BY created_at DESC`,
            [username]
        );
        const nickRows = await neonQuery(
            `SELECT friend_user, nickname
             FROM friend_nicknames
             WHERE LOWER(owner_user) = LOWER($1)`,
            [username]
        );
        const nickMap = new Map();
        for (const n of nickRows) nickMap.set(String(n.friend_user).toLowerCase(), n.nickname);

        const allUsers = await getAllUsers(true);
        const userMap = new Map();
        for (const u of allUsers) userMap.set(String(u.vorname).toLowerCase(), u);

        const friends = [];
        const incoming = [];
        const outgoing = [];

        for (const r of reqRows) {
            const isFromMe = String(r.from_user).toLowerCase() === username.toLowerCase();
            const otherName = isFromMe ? r.to_user : r.from_user;
            const uInfo = userMap.get(String(otherName).toLowerCase());
            const otherId = uInfo?.id || '';
            const avData = uInfo?.avatar_data || null;
            const avMime = uInfo?.avatar_mime || null;

            if (r.status === 'accepted') {
                friends.push({
                    username: otherName,
                    id: otherId,
                    nickname: nickMap.get(String(otherName).toLowerCase()) || '',
                    avatar_data: avData,
                    avatar_mime: avMime
                });
            } else if (r.status === 'pending') {
                if (isFromMe) {
                    outgoing.push({ requestId: r.id, username: otherName, id: otherId, avatar_data: avData, avatar_mime: avMime });
                } else {
                    incoming.push({ requestId: r.id, username: otherName, id: otherId, avatar_data: avData, avatar_mime: avMime });
                }
            }
        }
        res.json({ friends, incoming, outgoing });
    } catch (err) {
        console.error('Freunde laden Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Freunde' });
    }
});

app.post('/api/friends/request', async (req, res) => {
    try {
        const fromUser = String(req.body?.fromUser || '').trim();
        const targetId = String(req.body?.targetId || '').trim();
        if (!fromUser || !targetId) {
            return res.json({ status: 'error', message: 'Bitte eine ID eingeben.' });
        }
        const targetUser = await resolveUserIdentifier(targetId);
        if (!targetUser) {
            return res.json({ status: 'error', message: 'Keine Person mit dieser ID gefunden.' });
        }
        if (String(targetUser.vorname).toLowerCase() === fromUser.toLowerCase()) {
            return res.json({ status: 'error', message: 'Du kannst nicht deine eigene ID hinzufügen.' });
        }
        if (!hasDb) {
            return res.json({ status: 'error', message: 'Datenbank nicht verbunden.' });
        }
        const existing = await neonQuery(
            `SELECT id, status FROM friend_requests
             WHERE (LOWER(from_user) = LOWER($1) AND LOWER(to_user) = LOWER($2))
                OR (LOWER(from_user) = LOWER($2) AND LOWER(to_user) = LOWER($1))
             LIMIT 1`,
            [fromUser, targetUser.vorname]
        );
        if (existing.length > 0) {
            const st = existing[0].status;
            if (st === 'accepted') return res.json({ status: 'error', message: 'Ihr seid bereits befreundet.' });
            if (st === 'pending') return res.json({ status: 'error', message: 'Anfrage ist bereits offen.' });
        }
        const id = 'freq_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        await neonQuery(
            `INSERT INTO friend_requests (id, from_user, to_user, status)
             VALUES ($1, $2, $3, 'pending')`,
            [id, fromUser, targetUser.vorname]
        );
        await logActivity(fromUser, 'friend_request', 'Freunde & Chat', `Anfrage an ID ${targetId} (${targetUser.vorname}) gesendet`);
        res.json({ status: 'ok', targetName: targetUser.vorname });
    } catch (err) {
        console.error('Freundesanfrage Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Senden der Anfrage.' });
    }
});

// Freund löschen (damit sie keine Freunde mehr sind)
app.post('/api/friends/remove', async (req, res) => {
    try {
        const username = String(req.body?.username || '').trim();
        const friendUsername = String(req.body?.friendUsername || '').trim();
        if (!username || !friendUsername) {
            return res.status(400).json({ status: 'error', message: 'Fehlende Daten.' });
        }
        if (hasDb) {
            await neonQuery(
                `DELETE FROM friend_requests
                 WHERE (LOWER(from_user) = LOWER($1) AND LOWER(to_user) = LOWER($2))
                    OR (LOWER(from_user) = LOWER($2) AND LOWER(to_user) = LOWER($1))`,
                [username, friendUsername]
            );
            await neonQuery(
                `DELETE FROM friend_nicknames
                 WHERE (LOWER(owner_user) = LOWER($1) AND LOWER(friend_user) = LOWER($2))
                    OR (LOWER(owner_user) = LOWER($2) AND LOWER(friend_user) = LOWER($1))`,
                [username, friendUsername]
            );
        }
        await logActivity(username, 'friend_remove', 'Freunde & Chat', `Freund ${friendUsername} gelöscht`);
        return res.json({ status: 'ok' });
    } catch (err) {
        console.error('Freund löschen Fehler:', err?.message || err);
        return res.status(500).json({ status: 'error', message: 'Fehler beim Entfernen des Freundes.' });
    }
});

app.post('/api/friends/respond', async (req, res) => {
    try {
        const requestId = String(req.body?.requestId || '').trim();
        const decision = String(req.body?.decision || '').trim();
        if (!requestId || !['accepted', 'rejected'].includes(decision)) return res.json({ status: 'error' });
        if (decision === 'rejected') {
            await neonQuery(`DELETE FROM friend_requests WHERE id = $1`, [requestId]);
        } else {
            await neonQuery(`UPDATE friend_requests SET status = 'accepted' WHERE id = $1`, [requestId]);
        }
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('Freundesanfrage Antwort Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.post('/api/friends/nickname', async (req, res) => {
    try {
        const ownerUser = String(req.body?.ownerUser || '').trim();
        const friendUser = String(req.body?.friendUser || '').trim();
        const nickname = String(req.body?.nickname || '').trim();
        if (!ownerUser || !friendUser) return res.json({ status: 'error' });
        if (!nickname) {
            await neonQuery(
                `DELETE FROM friend_nicknames
                 WHERE LOWER(owner_user) = LOWER($1) AND LOWER(friend_user) = LOWER($2)`,
                [ownerUser, friendUser]
            );
        } else {
            await neonQuery(
                `INSERT INTO friend_nicknames (owner_user, friend_user, nickname, updated_at)
                 VALUES ($1, $2, $3, NOW())
                 ON CONFLICT (owner_user, friend_user)
                 DO UPDATE SET nickname = EXCLUDED.nickname, updated_at = NOW()`,
                [ownerUser, friendUser, nickname]
            );
        }
        res.json({ status: 'ok', nickname });
    } catch (err) {
        console.error('Spitzname Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.get('/api/dm/:userA/:userB', async (req, res) => {
    try {
        const userA = decodeURIComponent(req.params.userA).trim();
        const userB = decodeURIComponent(req.params.userB).trim();
        if (!hasDb) return res.json({ messages: [] });
        const targetB = userB.toLowerCase() === 'support' ? ADMIN_NAME : userB;
        const rows = await neonQuery(
            `SELECT id, sender_user, recipient_user, content, image_data, image_mime, edited, created_at
             FROM direct_messages
             WHERE (LOWER(sender_user) = LOWER($1) AND LOWER(recipient_user) = LOWER($2))
                OR (LOWER(sender_user) = LOWER($2) AND LOWER(recipient_user) = LOWER($1))
             ORDER BY created_at ASC`,
            [userA, targetB]
        );
        res.json({ messages: rows });
    } catch (err) {
        console.error('DM laden Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Nachrichten' });
    }
});

app.post('/api/dm/send', async (req, res) => {
    try {
        const senderUser = String(req.body?.senderUser || '').trim();
        let recipientUser = String(req.body?.recipientUser || '').trim();
        const content = String(req.body?.content || '').trim();
        const imageData = req.body?.imageData || null;
        const imageMime = req.body?.imageMime || 'image/jpeg';
        if (!senderUser || !recipientUser || (!content && !imageData)) {
            return res.json({ status: 'error', message: 'Nachricht oder Bild fehlt.' });
        }
        if (recipientUser.toLowerCase() === 'support') {
            recipientUser = ADMIN_NAME;
        }
        const id = 'dm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        const rows = await neonQuery(
            `INSERT INTO direct_messages (id, sender_user, recipient_user, content, image_data, image_mime, edited)
             VALUES ($1, $2, $3, $4, $5, $6, FALSE)
             RETURNING id, sender_user, recipient_user, content, image_data, image_mime, edited, created_at`,
            [id, senderUser, recipientUser, content || 'Bild gesendet', imageData, imageData ? imageMime : null]
        );
        await logActivity(
            senderUser,
            'dm_send',
            'Freunde & Chat',
            `Nachricht an ${recipientUser}: ${content || '[Bild]'}`
        );
        res.json({ status: 'ok', message: rows[0] });
    } catch (err) {
        console.error('DM senden Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Senden.' });
    }
});

app.patch('/api/dm/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const senderUser = String(req.body?.senderUser || '').trim();
        const content = String(req.body?.content || '').trim();
        if (!content) return res.json({ status: 'error', message: 'Text darf nicht leer sein.' });
        const rows = await neonQuery(
            `UPDATE direct_messages
             SET content = $1, edited = TRUE, updated_at = NOW()
             WHERE id = $2 AND LOWER(sender_user) = LOWER($3)
             RETURNING id, content, edited`,
            [content, id, senderUser]
        );
        if (!rows.length) return res.json({ status: 'error', message: 'Nachricht kann nicht geändert werden.' });
        res.json({ status: 'ok', message: rows[0] });
    } catch (err) {
        console.error('DM ändern Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.delete('/api/dm/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const senderUser = String(req.query?.senderUser || req.body?.senderUser || '').trim();
        await neonQuery(
            `DELETE FROM direct_messages
             WHERE id = $1 AND LOWER(sender_user) = LOWER($2)`,
            [id, senderUser]
        );
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('DM löschen Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

// Ganzen Chat zwischen zwei Nutzern (oder Support/Admin) löschen
app.delete('/api/dm/thread/:userA/:userB', async (req, res) => {
    try {
        const userA = decodeURIComponent(req.params.userA).trim();
        const userB = decodeURIComponent(req.params.userB).trim();
        if (!userA || !userB || !hasDb) return res.json({ status: 'error' });
        const targetB = userB.toLowerCase() === 'support' ? ADMIN_NAME : userB;
        await neonQuery(
            `DELETE FROM direct_messages
             WHERE (LOWER(sender_user) = LOWER($1) AND LOWER(recipient_user) = LOWER($2))
                OR (LOWER(sender_user) = LOWER($2) AND LOWER(recipient_user) = LOWER($1))`,
            [userA, targetB]
        );
        await logActivity(userA, 'dm_clear', 'Freunde & Chat', `Ganzen Chat mit ${targetB} gelöscht`);
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('Chat löschen Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

// --- KI-CHATS (NEON) ---
app.get('/api/chats/:username', async (req, res) => {
    try {
        if (!hasDb) return res.json({ sessions: [], dbWarning: true });
        const username = req.params.username.trim();
        const sessions = await neonQuery(
            `SELECT id, title, created_at, updated_at
             FROM chat_sessions
             WHERE LOWER(username) = LOWER($1)
             ORDER BY updated_at DESC`,
            [username]
        );
        res.json({ sessions });
    } catch (err) {
        console.error('Fehler beim Laden der Chats:', err?.message || err);
        res.status(500).json({ error: 'DB-Fehler beim Laden der Chats' });
    }
});

app.post('/api/chats', async (req, res) => {
    try {
        if (!hasDb) return res.status(400).json({ error: 'Keine Neon DATABASE_URL konfiguriert' });
        const username = (req.body?.username || '').trim();
        const title = (req.body?.title || 'Neuer Chat').trim();
        if (!username) return res.status(400).json({ error: 'Nutzername fehlt' });
        const id = 'chat_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        const rows = await neonQuery(
            `INSERT INTO chat_sessions (id, username, title)
             VALUES ($1, $2, $3)
             RETURNING id, title, created_at, updated_at`,
            [id, username, title]
        );
        await logActivity(username, 'chat_create', 'KI', `Neuer Kanal erstellt: ${title}`);
        res.json({ session: rows[0] });
    } catch (err) {
        console.error('Fehler beim Erstellen des Chats:', err?.message || err);
        res.status(500).json({ error: 'DB-Fehler beim Erstellen' });
    }
});

app.post('/api/chats/:id/auto-title', async (req, res) => {
    try {
        if (!hasDb) return res.json({ ok: false });
        const sessionId = req.params.id;
        const promptText = String(req.body?.promptText || '').trim();
        if (!sessionId || !promptText) return res.json({ ok: false });
        if (!API_KEY || API_KEY === 'DEIN_AIza_API_KEY') {
            return res.json({ ok: false });
        }
        const titlePrompt = `Erstelle einen sehr kurzen, passenden Kanalnamen (maximal 3 bis 4 Wörter, auf Deutsch, ohne Anführungszeichen, ohne Satzzeichen am Ende) für ein Chat-Thema, das mit dieser Nachricht beginnt:\n"${promptText.slice(0, 300)}"`;
        const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(API_KEY)}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ role: 'user', parts: [{ text: titlePrompt }] }]
                })
            }
        );
        const data = await response.json();
        let rawTitle = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
rawTitle = rawTitle
            .replace(/^["'„“»]+|["'“”«.!?:\]]+$/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 36);
        if (!rawTitle) return res.json({ ok: false });
        const rows = await neonQuery(
            `UPDATE chat_sessions
             SET title = $1, updated_at = NOW()
             WHERE id = $2
             RETURNING id, title, updated_at`,
            [rawTitle, sessionId]
        );
        res.json({ ok: true, session: rows[0] || { id: sessionId, title: rawTitle } });
    } catch (err) {
        console.error('Auto-Title Fehler:', err?.message || err);
        res.json({ ok: false });
    }
});

app.patch('/api/chats/:id', async (req, res) => {
    try {
        if (!hasDb) return res.status(400).json({ error: 'Keine Neon DATABASE_URL konfiguriert' });
        const id = req.params.id;
        const title = (req.body?.title || '').trim();
        if (!title) return res.status(400).json({ error: 'Titel fehlt' });
        const rows = await neonQuery(
            `UPDATE chat_sessions
             SET title = $1, updated_at = NOW()
             WHERE id = $2
             RETURNING id, title, updated_at`,
            [title, id]
        );
        res.json({ session: rows[0] || null });
    } catch (err) {
        console.error('Fehler beim Umbenennen:', err?.message || err);
        res.status(500).json({ error: 'DB-Fehler beim Umbenennen' });
    }
});

app.delete('/api/chats/:id', async (req, res) => {
    try {
        if (!hasDb) return res.status(400).json({ error: 'Keine Neon DATABASE_URL konfiguriert' });
        await neonQuery(`DELETE FROM chat_sessions WHERE id = $1`, [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        console.error('Fehler beim Löschen:', err?.message || err);
        res.status(500).json({ error: 'DB-Fehler beim Löschen' });
    }
});

app.get('/api/chats/:id/messages', async (req, res) => {
    try {
        if (!hasDb) return res.json({ messages: [] });
        const messages = await neonQuery(
            `SELECT id, session_id, role, content, image_data, image_mime, created_at
             FROM chat_messages
             WHERE session_id = $1
             ORDER BY created_at ASC`,
            [req.params.id]
        );
        res.json({ messages });
    } catch (err) {
        console.error('Fehler beim Laden der Nachrichten:', err?.message || err);
        res.status(500).json({ error: 'DB-Fehler beim Laden der Nachrichten' });
    }
});

app.post('/api/ki', async (req, res) => {
    try {
        const nachricht = req.body?.nachricht || '';
        const imageBase64 = req.body?.imageBase64 || null;
        const imageMimeType = req.body?.imageMimeType || 'image/jpeg';
        const sessionId = req.body?.sessionId || null;
        const username = (req.body?.username || '').trim();

        if (!nachricht.trim() && !imageBase64) {
            return res.json({ antwort: 'Bitte gib eine Nachricht oder ein Bild ein.' });
        }
        if (!API_KEY || API_KEY === 'DEIN_AIza_API_KEY') {
            return res.json({ antwort: 'Bitte trage zuerst deinen echten API-Key in server.js ein.' });
        }

        const userPromptText = nachricht.trim() || 'Schau dir dieses Bild an:';
        if (hasDb && sessionId) {
            const userMsgId = 'msg_' + Date.now() + '_u';
            await neonQuery(
                `INSERT INTO chat_messages (id, session_id, role, content, image_data, image_mime)
                 VALUES ($1, $2, 'user', $3, $4, $5)`,
                [userMsgId, sessionId, userPromptText, imageBase64, imageBase64 ? imageMimeType : null]
            );
            await neonQuery(`UPDATE chat_sessions SET updated_at = NOW() WHERE id = $1`, [sessionId]);
        }
        if (username) {
            await logActivity(
                username,
                'ki_prompt',
                'KI',
                imageBase64 ? `[Bild] ${userPromptText}` : userPromptText
            );
        }

        let contents = [];
        if (hasDb && sessionId) {
            const historyRows = await neonQuery(
                `SELECT role, content, image_data, image_mime
                 FROM chat_messages
                 WHERE session_id = $1
                 ORDER BY created_at DESC
                 LIMIT 20`,
                [sessionId]
            );
            const ordered = historyRows.reverse();
            contents = ordered.map((row) => {
                const geminiRole = row.role === 'ai' ? 'model' : 'user';
                const parts = [];
                if (row.content) {
                    parts.push({ text: row.content });
                }
                if (row.image_data) {
                    parts.push({
                        inline_data: {
                            mime_type: row.image_mime || 'image/jpeg',
                            data: row.image_data
                        }
                    });
                }
                return { role: geminiRole, parts };
            });
        }
        if (contents.length === 0) {
            const parts = [];
            if (nachricht.trim()) parts.push({ text: nachricht.trim() });
            if (imageBase64) {
                parts.push({
                    inline_data: {
                        mime_type: imageMimeType,
                        data: imageBase64
                    }
                });
            }
            contents = [{ role: 'user', parts }];
        }

        const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(API_KEY)}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ contents })
            }
        );
        const data = await response.json();
        if (data.error) {
            console.error('Gemini API Fehler:', data.error);
            return res.json({ antwort: `API-Fehler: ${data.error.message}` });
        }

        const antwort =
            data?.candidates?.[0]?.content?.parts?.[0]?.text ||
            'Keine Antwort von der KI erhalten.';

        if (hasDb && sessionId) {
            const aiMsgId = 'msg_' + Date.now() + '_a';
            await neonQuery(
                `INSERT INTO chat_messages (id, session_id, role, content)
                 VALUES ($1, $2, 'ai', $3)`,
                [aiMsgId, sessionId, antwort]
            );
            await neonQuery(`UPDATE chat_sessions SET updated_at = NOW() WHERE id = $1`, [sessionId]);
        }

        res.json({ antwort });
    } catch (err) {
        console.error('Netzwerkfehler:', err?.message || err);
        res.json({ antwort: 'Fehler bei der Verbindung zur KI.' });
    }
});

initDb()
    .catch((err) => console.error('Neon Init-Fehler:', err))
    .finally(() => {
        app.listen(PORT, () => {
            console.log(`Portal läuft auf http://localhost:${PORT}`);
        });
    });
