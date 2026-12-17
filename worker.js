// Seul programme côté serveur : garde le secret Google pour renouveler l'accès au Drive sans fenêtre.
// Tout le reste (l'appli) est servi tel quel depuis le dossier. Secret à mettre dans Cloudflare : GOOGLE_CLIENT_SECRET.
const CLIENT_ID = '223951448757-igd5odt2t15icja8lhqb7mrt93kte311.apps.googleusercontent.com';
export default {
  async fetch(req, env) {
    if (new URL(req.url).pathname !== '/google-token') return env.ASSETS.fetch(req);
    if (!env.GOOGLE_CLIENT_SECRET) return Response.json({ error: 'non configuré' }, { status: 501 });
    if (req.method !== 'POST') return Response.json({ ok: true });
    const { code, refresh, app } = await req.json().catch(() => ({}));
    if (!code && !refresh) return Response.json({ error: 'demande vide' }, { status: 400 });
    const body = new URLSearchParams({ client_id: CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      ...(code ? { code, grant_type: 'authorization_code', redirect_uri: app ? 'https://maggiemonde.fr/google-retour.html' : 'postmessage' } : { refresh_token: refresh, grant_type: 'refresh_token' }) });
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body });
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json' } });
  },
};
