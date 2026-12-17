# Konjic City – multiplayer server (do 20 igrača po sobi)

Netlify hostuje samo statične fajlove (tvoju igru) i **ne podržava WebSocket konekcije**.
Zato multiplayer server mora biti posebno, na hostingu koji drži Node.js proces aktivnim.

## 1. Postavi server (Render, besplatno)
1. Stavi folder `konjic-server` (server.js + package.json) u novi GitHub repozitorij.
2. render.com → New → **Web Service** → izaberi repozitorij.
3. Runtime: **Node** · Build command: `npm install` · Start command: `npm start` · Plan: Free.
4. (Preporučeno) Environment → `ALLOWED_ORIGINS` = `https://tvoja-igra.netlify.app` (adresa tvoje igre, bez kosle crte na kraju).
5. Kad se objavi, dobiješ adresu npr. `https://konjic-server.onrender.com`.
   Za igru koristiš **wss://konjic-server.onrender.com**.
6. Otvori `https://konjic-server.onrender.com` u pregledniku – treba pisati "Konjic City server OK".

Napomena: besplatni Render usni nakon ~15 min bez posjetilaca. Prvi igrač čeka oko 30-60 s da se server probudi.
Može se držati budnim pingom (npr. UptimeRobot na https adresu) ili platiti jeftiniji plan.
Alternativa: Railway, Fly.io ili bilo koji VPS (`npm install && npm start`, port iz `PORT`).

## 2. Poveži igru sa serverom
Igra (`konjic-city.html` → na Netlify kao `index.html`) čita adresu servera iz linka:

    https://tvoja-igra.netlify.app/?server=wss://konjic-server.onrender.com

Da ne moraš stalno pisati `?server=`, otvori fajl i promijeni liniju

    const WS_URL=(new URLSearchParams(location.search).get('server')||'').trim();

u

    const WS_URL=(new URLSearchParams(location.search).get('server')||'wss://konjic-server.onrender.com').trim();

Zatim ponovo uploaduj fajl na Netlify.

## 3. Igranje
Početni meni → **Multiplayer** → izaberi server (Konjic #1–#5), "Brzi ulazak" ili upiši kod privatne sobe
(isti kod = ista soba, max 20). Server odbija 21. igrača.

## Šta server radi / ne radi
- Prosljeđuje poziciju, auto, oružje, chat, pucnje i pogotke između igrača iste sobe (10 puta u sekundi).
- Provjerava veličinu i sadržaj poruka, ograničava brzinu slanja i broj veza po IP adresi.
- **Nije autoritativan**: igre računaju štetu i smrti same, pa je moguće varanje. Za prijatelje je dovoljno.
- Saobraćaj i pješaci su lokalni (nisu sinhronizovani među igračima).
