# Test

Da questa cartella, con Java installato (serve agli emulatori Firebase):

```sh
npm install
npm run test:rules    # regole Firestore (firestore.rules) sull'emulatore
npm run test:viewer   # view/ e il pulsante Publish del builder nel browser, contro gli emulatori
npm run test:pdf      # pulsante PDF del builder (senza emulatori; con SHOTS=<cartella> salva anche report.pdf)
```

`test:viewer` usa Playwright e scarica l'SDK Firebase da gstatic. Senza rete verso gstatic,
`FIREBASE_SHIM=<cartella>` serve file locali equivalenti (`firebase-app.js`, `firebase-auth.js`, `firebase-firestore.js`).
Il Worker ha i suoi test: `node ../worker/test/run.mjs`.
