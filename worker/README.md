# reports-auth: login Patreon per il visualizzatore

Worker Cloudflare che fa il login con Patreon per i report riservati ai patron. Legge le iscrizioni attive dell'utente (anche a campagne di altri autori), firma un token Firebase con `{patreon: {idCampagna: centesimi}}` e rimanda il browser al report con il token nel frammento (`#ct=...`). Le regole Firestore decidono poi se l'importo basta. Non salva niente.

## Rotte

- `/patreon/login?return=<url del report>`: avvia il login. `return` deve stare su un'origine in `ALLOWED_ORIGINS`.
- `/patreon/callback`: ritorno da Patreon, rimanda a `<url del report>#ct=<token>` oppure `#err=<messaggio>`.
- `/patreon/campaigns?return=<url del builder>`: login del creator dal pulsante "Connect Patreon" del builder (scope `campaigns`). Rimanda a `<url>#pc=<campagne e tier in JSON base64url>` oppure `#pcerr=<messaggio>`.
- `/frame`: cornice in cui il visualizzatore mostra i report (vedi sotto).

## Pubblicazione (dal PC, PowerShell, nella cartella `worker`)

```powershell
npx.cmd wrangler@4 login                          # apre il browser per l'accesso a Cloudflare
npx.cmd wrangler@4 deploy
npx.cmd wrangler@4 secret put PATREON_CLIENT_ID   # incolla il client ID quando lo chiede
npx.cmd wrangler@4 secret put PATREON_CLIENT_SECRET
npx.cmd wrangler@4 secret put STATE_SECRET        # una stringa casuale lunga, non serve ricordarla
Get-Content <file dell'account di servizio>.json -Raw | npx.cmd wrangler@4 secret put FIREBASE_SA_KEY
```

`FIREBASE_SA_KEY` è la chiave JSON di un account di servizio del progetto Firebase (Google Cloud console, IAM, Account di servizio, Chiavi). Serve solo a firmare i token: non ha bisogno di ruoli. Il file non va messo nel repository; dopo il comando si può cancellare.

Il redirect registrato nell'app Patreon deve essere esattamente `https://reports-auth.<sottodominio>.workers.dev/patreon/callback`.

## Test

```sh
node test/run.mjs
```

## Cornice dei report (`/frame`)

Il visualizzatore (`view/`) mostra ogni report dentro `https://reports-auth.<sottodominio>.workers.dev/frame`, un'origine diversa dalla sua: gli script di un report non possono toccare il login di chi legge. La cornice accetta contenuti e incorporamento solo dalle origini in `ALLOWED_ORIGINS` (variabile del Worker, default `https://lorycolo.github.io`).
