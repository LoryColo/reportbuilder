# reports-auth: prova login Patreon

Worker Cloudflare di prova. Fa il login con Patreon e mostra a quali campagne l'utente è iscritto, come le vede l'app. Serve a confermare che una sola app Patreon veda anche gli abbonamenti a campagne di altri autori. Non salva niente.

## Pubblicazione (dal PC, PowerShell, nella cartella `patreon-auth`)

```powershell
npx wrangler login                          # apre il browser per l'accesso a Cloudflare
npx wrangler deploy
npx wrangler secret put PATREON_CLIENT_ID   # incolla il client ID quando lo chiede
npx wrangler secret put PATREON_CLIENT_SECRET
npx wrangler secret put STATE_SECRET        # una stringa casuale lunga, non serve ricordarla
```

Poi apri `https://reports-auth.<sottodominio>.workers.dev/` e premi **Login with Patreon**.

Il redirect registrato nell'app Patreon deve essere esattamente `https://reports-auth.<sottodominio>.workers.dev/patreon/callback`.

## Test

```sh
node test/run.mjs
```

## Cornice dei report (`/frame`)

Il visualizzatore (`view/`) mostra ogni report dentro `https://reports-auth.<sottodominio>.workers.dev/frame`, un'origine diversa dalla sua: gli script di un report non possono toccare il login di chi legge. La cornice accetta contenuti e incorporamento solo dalle origini in `ALLOWED_ORIGINS` (variabile del Worker, default `https://lorycolo.github.io`).
