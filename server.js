const express = require('express');
const path = require('path');
const mongoose = require('mongoose');
const app = express();
const PORT = process.env.PORT || 3000;

// --- DEINE BESITZER-DATEN (Hier anpassen!) ---
const ADMIN_NAME = "Admin";
const ADMIN_PASS = "@@Sizar09";
// ----------------------------------------------

// --- DEIN GEMINI API-KEY (aus Google AI Studio) ---
const API_KEY = process.env.GEMINI_API_KEY || "GEMINI_API_KEY";
// ----------------------------------------------------

// --- DEINE MONGODB CONNECTION STRING ---
const DATABASE_URL = process.env.DATABASE_URL || "DATABASE_URL";
// ---------------------------------------

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const hasDb = Boolean(DATABASE_URL && DATABASE_URL.startsWith('mongodb'));

function escapeRegex(str) {
    return String(str || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function exactCiRegex(str) {
    return new RegExp(`^${escapeRegex(str)}$`, 'i');
}

// --- 1. MONGOOSE SCHEMAS & MODELS (alle 7 Collections) ---
const portalUserSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    vorname: { type: String, required: true },
    passwort: { type: String, required: true },
    geburtsdatum: { type: String, default: null },
    klasse: { type: String, default: null },
    avatar_data: { type: String, default: null },
    avatar_mime: { type: String, default: null },
    status: { type: String, default: 'wartend' },
    created_at: { type: Date, default: Date.now }
});

const friendRequestSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    from_user: { type: String, required: true },
    to_user: { type: String, required: true },
    status: { type: String, default: 'pending' },
    created_at: { type: Date, default: Date.now }
});


const friendNicknameSchema = new mongoose.Schema({
    owner_user: { type: String, required: true },
    friend_user: { type: String, required: true },
    nickname: { type: String, required: true },
    updated_at: { type: Date, default: Date.now }
});
friendNicknameSchema.index({ owner_user: 1, friend_user: 1 }, { unique: true });

const directMessageSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    sender_user: { type: String, required: true },
    recipient_user: { type: String, required: true },
    content: { type: String, required: true },
    image_data: { type: String, default: null },
    image_mime: { type: String, default: null },
    edited: { type: Boolean, default: false },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now }
});

const chatSessionSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    username: { type: String, required: true },
    title: { type: String, required: true },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now }
});

const chatMessageSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    session_id: { type: String, required: true },
    role: { type: String, required: true },
    content: { type: String, required: true },
    image_data: { type: String, default: null },
    image_mime: { type: String, default: null },
    created_at: { type: Date, default: Date.now }
});

const userActivitySchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    username: { type: String, required: true },
    action_type: { type: String, required: true },
    tab_name: { type: String, default: null },
    detail: { type: String, required: true },
    created_at: { type: Date, default: Date.now }
});

const PortalUser = mongoose.model('PortalUser', portalUserSchema);
const FriendRequest = mongoose.model('FriendRequest', friendRequestSchema);
const FriendNickname = mongoose.model('FriendNickname', friendNicknameSchema);
const DirectMessage = mongoose.model('DirectMessage', directMessageSchema);
const ChatSession = mongoose.model('ChatSession', chatSessionSchema);
const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
const UserActivity = mongoose.model('UserActivity', userActivitySchema);

// --- 2. DATENBANK VERBINDUNG ---
async function initDb() {
    if (!hasDb) {
        console.warn('WARNUNG: Keine gültige MongoDB DATABASE_URL eingetragen.');
        return;
    }
    await mongoose.connect(DATABASE_URL);
    console.log('MongoDB Datenbank erfolgreich verbunden.');
}

// --- 3. HILFSFUNKTIONEN ---
async function logActivity(username, actionType, tabName, detail) {
    if (!hasDb || !username) return;
    try {
        const id = 'act_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        await UserActivity.create({
            id,
            username: username.trim(),
            action_type: actionType || 'action',
            tab_name: tabName || null,
            detail: String(detail || '')
        });
    } catch (err) {
        console.error('Activity-Log Fehler:', err?.message || err);
    }
}

async function getAllUsers(includeAvatars = false) {
    if (!hasDb) return [];
    const projection = includeAvatars ? '-_id -__v' : '-_id -__v -avatar_data -avatar_mime';
    return await PortalUser.find({}, projection).sort({ created_at: 1 }).lean();
}

async function findUserByName(nameClean, includeAvatars = false) {
    if (!hasDb || !nameClean) return null;
    const projection = includeAvatars ? '-_id -__v' : '-_id -__v -avatar_data -avatar_mime';
    return await PortalUser.findOne({ vorname: exactCiRegex(nameClean) }, projection).lean();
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

// 0. Registrierung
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
        await PortalUser.create({
            id: nextId,
            vorname,
            passwort,
            geburtsdatum,
            klasse,
            avatar_data: null,
            avatar_mime: null,
            status: 'wartend'
        });
        return res.json({ status: 'wartend', vorname, id: nextId });
    } catch (err) {
        console.error('Registrierungs-Fehler:', err?.message || err);
        return res.json({ status: 'error', message: 'Fehler bei der Registrierung.' });
    }
});

// 1. Login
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

// 1C. Profil ändern (ohne Passwort)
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
                await PortalUser.updateOne(
                    { id: currentUserRow.id },
                    {
                        vorname: neuerVorname,
                        geburtsdatum,
                        klasse,
                        avatar_data: nextAvData,
                        avatar_mime: nextAvMime
                    }
                );
            } else {
                await PortalUser.create({
                    id: '1',
                    vorname: neuerVorname,
                    passwort: ADMIN_PASS,
                    geburtsdatum,
                    klasse,
                    avatar_data: nextAvData,
                    avatar_mime: nextAvMime,
                    status: 'aktiv'
                });
            }
            if (neuerVorname !== currentUsername) {
                await ChatSession.updateMany({ username: exactCiRegex(currentUsername) }, { username: neuerVorname });
                await UserActivity.updateMany({ username: exactCiRegex(currentUsername) }, { username: neuerVorname });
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
        await PortalUser.updateOne(
            { id: currentUserRow.id },
            {
                vorname: neuerVorname,
                geburtsdatum,
                klasse,
                avatar_data: nextAvData,
                avatar_mime: nextAvMime
            }
        );
        if (neuerVorname !== currentUsername) {
            await ChatSession.updateMany({ username: exactCiRegex(currentUsername) }, { username: neuerVorname });
            await UserActivity.updateMany({ username: exactCiRegex(currentUsername) }, { username: neuerVorname });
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

// Admin: Alle Daten komplett löschen (Admin-Account bleibt erhalten)
app.post('/api/admin/wipe-all', async (req, res) => {
    try {
        const adminPass = req.body?.adminPass;
        if (adminPass !== ADMIN_PASS) {
            return res.status(403).json({ status: 'error', message: 'Kein Zugriff' });
        }
        if (hasDb) {
            await DirectMessage.deleteMany({});
            await FriendRequest.deleteMany({});
            await FriendNickname.deleteMany({});
            await ChatMessage.deleteMany({});
            await ChatSession.deleteMany({});
            await UserActivity.deleteMany({});
            await PortalUser.deleteMany({
                id: { $ne: '1' },
                vorname: { $not: exactCiRegex(ADMIN_NAME) }
            });
        }
        return res.json({ status: 'ok', message: 'Alle Daten wurden gelöscht.' });
    } catch (err) {
        console.error('Wipe-All Fehler:', err?.message || err);
        return res.status(500).json({ status: 'error', message: 'Fehler beim Löschen aller Daten.' });
    }
});

// 5. Admin: Aktion
app.post('/api/admin/action', async (req, res) => {
    const { adminPass, id, action } = req.body || {};
    if (adminPass !== ADMIN_PASS) return res.status(403).json({ error: 'Kein Zugriff' });
    if (hasDb) {
        if (action === 'delete') {
            await PortalUser.deleteOne({ id });
        } else {
            await PortalUser.updateOne({ id }, { status: action });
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

        const sessions = await ChatSession.find(
            { username: exactCiRegex(targetUser) },
            '-_id -__v'
        ).sort({ updated_at: -1 }).lean();

        const sessionIds = sessions.map((s) => s.id);
        const titleMap = new Map(sessions.map((s) => [s.id, s.title]));

        const rawMessages = sessionIds.length
            ? await ChatMessage.find(
                  { session_id: { $in: sessionIds } },
                  '-_id -__v'
              ).sort({ created_at: -1 }).limit(60).lean()
            : [];

        const messages = rawMessages.map((m) => ({
            ...m,
            session_title: titleMap.get(m.session_id) || ''
        }));

        const activities = await UserActivity.find(
            { username: exactCiRegex(targetUser) },
            '-_id -__v'
        ).sort({ created_at: -1 }).limit(60).lean();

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
        const rows = await DirectMessage.find(
            {
                recipient_user: exactCiRegex(adminName),
                sender_user: { $not: exactCiRegex(adminName) }
            },
            { sender_user: 1, _id: 0 }
        ).lean();

        const uniqueNames = [];
        const seen = new Set();
        for (const r of rows) {
            const key = String(r.sender_user || '').toLowerCase();
            if (key && !seen.has(key)) {
                seen.add(key);
                uniqueNames.push(r.sender_user);
            }
        }

        const allUsers = await getAllUsers(false);
        const idMap = new Map();
        for (const u of allUsers) idMap.set(String(u.vorname).toLowerCase(), u.id);

        const senders = uniqueNames.map((name) => ({
            username: name,
            id: idMap.get(String(name).toLowerCase()) || ''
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

        const reqRows = await FriendRequest.find(
            {
                $or: [
                    { from_user: exactCiRegex(username) },
                    { to_user: exactCiRegex(username) }
                ]
            },
            '-_id -__v'
        ).sort({ created_at: -1 }).lean();

        const nickRows = await FriendNickname.find(
            { owner_user: exactCiRegex(username) },
            '-_id -__v'
        ).lean();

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

        const existing = await FriendRequest.findOne(
            {
                $or: [
                    { from_user: exactCiRegex(fromUser), to_user: exactCiRegex(targetUser.vorname) },
                    { from_user: exactCiRegex(targetUser.vorname), to_user: exactCiRegex(fromUser) }
                ]
            },
            'status -_id'
        ).lean();

        if (existing) {
            if (existing.status === 'accepted') return res.json({ status: 'error', message: 'Ihr seid bereits befreundet.' });
            if (existing.status === 'pending') return res.json({ status: 'error', message: 'Anfrage ist bereits offen.' });
        }

        const id = 'freq_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        await FriendRequest.create({
            id,
            from_user: fromUser,
            to_user: targetUser.vorname,
            status: 'pending'
        });
        await logActivity(fromUser, 'friend_request', 'Freunde & Chat', `Anfrage an ID ${targetId} (${targetUser.vorname}) gesendet`);
        res.json({ status: 'ok', targetName: targetUser.vorname });
    } catch (err) {
        console.error('Freundesanfrage Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Senden der Anfrage.' });
    }
});

// Freund löschen
app.post('/api/friends/remove', async (req, res) => {
    try {
        const username = String(req.body?.username || '').trim();
        const friendUsername = String(req.body?.friendUsername || '').trim();
        if (!username || !friendUsername) {
            return res.status(400).json({ status: 'error', message: 'Fehlende Daten.' });
        }
        if (hasDb) {
            await FriendRequest.deleteMany({
                $or: [
                    { from_user: exactCiRegex(username), to_user: exactCiRegex(friendUsername) },
                    { from_user: exactCiRegex(friendUsername), to_user: exactCiRegex(username) }
                ]
            });
            await FriendNickname.deleteMany({
                $or: [
                    { owner_user: exactCiRegex(username), friend_user: exactCiRegex(friendUsername) },
                    { owner_user: exactCiRegex(friendUsername), friend_user: exactCiRegex(username) }
                ]
            });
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
            await FriendRequest.deleteOne({ id: requestId });
        } else {
            await FriendRequest.updateOne({ id: requestId }, { status: 'accepted' });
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
            await FriendNickname.deleteOne({
                owner_user: exactCiRegex(ownerUser),
                friend_user: exactCiRegex(friendUser)
            });
        } else {
            await FriendNickname.findOneAndUpdate(
                { owner_user: ownerUser, friend_user: friendUser },
                { owner_user: ownerUser, friend_user: friendUser, nickname, updated_at: new Date() },
                { upsert: true, new: true }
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
        const rows = await DirectMessage.find(
            {
                $or: [
                    { sender_user: exactCiRegex(userA), recipient_user: exactCiRegex(targetB) },
                    { sender_user: exactCiRegex(targetB), recipient_user: exactCiRegex(userA) }
                ]
            },
            '-_id -__v'
        ).sort({ created_at: 1 }).lean();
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
        const created = await DirectMessage.create({
            id,
            sender_user: senderUser,
            recipient_user: recipientUser,
            content: content || 'Bild gesendet',
            image_data: imageData,
            image_mime: imageData ? imageMime : null,
            edited: false
        });
        await logActivity(
            senderUser,
            'dm_send',
            'Freunde & Chat',
            `Nachricht an ${recipientUser}: ${content || '[Bild]'}`
        );
        res.json({
            status: 'ok',
            message: {
                id: created.id,
                sender_user: created.sender_user,
                recipient_user: created.recipient_user,
                content: created.content,
                image_data: created.image_data,
                image_mime: created.image_mime,
                edited: created.edited,
                created_at: created.created_at
            }
        });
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
        const updated = await DirectMessage.findOneAndUpdate(
            { id, sender_user: exactCiRegex(senderUser) },
            { content, edited: true, updated_at: new Date() },
            { new: true, projection: 'id content edited -_id' }
        ).lean();
        if (!updated) return res.json({ status: 'error', message: 'Nachricht kann nicht geändert werden.' });
        res.json({ status: 'ok', message: updated });
    } catch (err) {
        console.error('DM ändern Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.delete('/api/dm/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const senderUser = String(req.query?.senderUser || req.body?.senderUser || '').trim();
        await DirectMessage.deleteOne({ id, sender_user: exactCiRegex(senderUser) });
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
        await DirectMessage.deleteMany({
            $or: [
                { sender_user: exactCiRegex(userA), recipient_user: exactCiRegex(targetB) },
                { sender_user: exactCiRegex(targetB), recipient_user: exactCiRegex(userA) }
            ]
        });
        await logActivity(userA, 'dm_clear', 'Freunde & Chat', `Ganzen Chat mit ${targetB} gelöscht`);
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('Chat löschen Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

// --- KI-CHATS ---
app.get('/api/chats/:username', async (req, res) => {
    try {
        if (!hasDb) return res.json({ sessions: [], dbWarning: true });
        const username = req.params.username.trim();
        const sessions = await ChatSession.find(
            { username: exactCiRegex(username) },
            '-_id -__v'
        ).sort({ updated_at: -1 }).lean();
        res.json({ sessions });
    } catch (err) {
        console.error('Fehler beim Laden der Chats:', err?.message || err);
        res.status(500).json({ error: 'DB-Fehler beim Laden der Chats' });
    }
});

app.post('/api/chats', async (req, res) => {
    try {
        if (!hasDb) return res.status(400).json({ error: 'Keine DATABASE_URL konfiguriert' });
        const username = (req.body?.username || '').trim();
        const title = (req.body?.title || 'Neuer Chat').trim();
        if (!username) return res.status(400).json({ error: 'Nutzername fehlt' });
        const id = 'chat_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        const created = await ChatSession.create({ id, username, title });
        await logActivity(username, 'chat_create', 'KI', `Neuer Kanal erstellt: ${title}`);
        res.json({
            session: {
                id: created.id,
                title: created.title,
                created_at: created.created_at,
                updated_at: created.updated_at
            }
        });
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
        if (!API_KEY || API_KEY === 'DEIN_AIza_API_KEY' || API_KEY === 'GEMINI_API_KEY') {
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
            .replace(/^["'„“»]+|["'“”«.!?:]+$/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 36);
        if (!rawTitle) return res.json({ ok: false });
        const updated = await ChatSession.findOneAndUpdate(
            { id: sessionId },
            { title: rawTitle, updated_at: new Date() },
            { new: true, projection: 'id title updated_at -_id' }
        ).lean();
        res.json({ ok: true, session: updated || { id: sessionId, title: rawTitle } });
    } catch (err) {
        console.error('Auto-Title Fehler:', err?.message || err);
        res.json({ ok: false });
    }
});

app.patch('/api/chats/:id', async (req, res) => {
    try {
        if (!hasDb) return res.status(400).json({ error: 'Keine DATABASE_URL konfiguriert' });
        const id = req.params.id;
        const title = (req.body?.title || '').trim();
        if (!title) return res.status(400).json({ error: 'Titel fehlt' });
        const updated = await ChatSession.findOneAndUpdate(
            { id },
            { title, updated_at: new Date() },
            { new: true, projection: 'id title updated_at -_id' }
        ).lean();
        res.json({ session: updated || null });
    } catch (err) {
        console.error('Fehler beim Umbenennen:', err?.message || err);
        res.status(500).json({ error: 'DB-Fehler beim Umbenennen' });
    }
});

app.delete('/api/chats/:id', async (req, res) => {
    try {
        if (!hasDb) return res.status(400).json({ error: 'Keine DATABASE_URL konfiguriert' });
        await ChatMessage.deleteMany({ session_id: req.params.id });
        await ChatSession.deleteOne({ id: req.params.id });
        res.json({ success: true });
    } catch (err) {
        console.error('Fehler beim Löschen:', err?.message || err);
        res.status(500).json({ error: 'DB-Fehler beim Löschen' });
    }
});

app.get('/api/chats/:id/messages', async (req, res) => {
    try {
        if (!hasDb) return res.json({ messages: [] });
        const messages = await ChatMessage.find(
            { session_id: req.params.id },
            '-_id -__v'
        ).sort({ created_at: 1 }).lean();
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
        if (!API_KEY || API_KEY === 'DEIN_AIza_API_KEY' || API_KEY === 'GEMINI_API_KEY') {
            return res.json({ antwort: 'Bitte trage zuerst deinen echten API-Key in server.js ein.' });
        }

        const userPromptText = nachricht.trim() || 'Schau dir dieses Bild an:';
        if (hasDb && sessionId) {
            const userMsgId = 'msg_' + Date.now() + '_u';
            await ChatMessage.create({
                id: userMsgId,
                session_id: sessionId,
                role: 'user',
                content: userPromptText,
                image_data: imageBase64,
                image_mime: imageBase64 ? imageMimeType : null
            });
            await ChatSession.updateOne({ id: sessionId }, { updated_at: new Date() });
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
            const historyRows = await ChatMessage.find(
                { session_id: sessionId },
                'role content image_data image_mime -_id'
            ).sort({ created_at: -1 }).limit(20).lean();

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
            await ChatMessage.create({
                id: aiMsgId,
                session_id: sessionId,
                role: 'ai',
                content: antwort
            });
            await ChatSession.updateOne({ id: sessionId }, { updated_at: new Date() });
        }
        res.json({ antwort });
    } catch (err) {
        console.error('Netzwerkfehler:', err?.message || err);
        res.json({ antwort: 'Fehler bei der Verbindung zur KI.' });
    }
});

initDb()
    .catch((err) => console.error('MongoDB Init-Fehler:', err))
    .finally(() => {
        app.listen(PORT, () => {
            console.log(`Portal läuft auf http://localhost:${PORT}`);
        });
    });
