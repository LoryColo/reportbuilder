# Team Report Builder

Tool per scrivere team report VGC con sprite, oggetti, versioni del team e matchup, ed esportarli per GitHub.

**Apri il tool:** https://lorycolo.github.io/team-report-builder/

## Come si usa

1. **New** crea un report. A sinistra scrivi, a destra vedi l'anteprima. Il salvataggio è automatico.
2. **Report**: titolo, sottotitolo, team da mostrare in testata, intro e conclusioni (Markdown).
3. **Teambuilding steps**: un Pokémon per riga, `Specie @ Oggetto`; il `+` iniziale segna i nuovi. Sotto, il testo dello step.
4. **Team versions**: apri il pokepaste, seleziona tutto e incollalo nel campo Team. Per una seconda versione usa **Duplicate as new version**; **Mark changes** evidenzia le differenze.
5. **Calcs**: incolla le righe del damage calculator.
6. **Matchups**: nome, etichetta Favorable/Even/Hard, team avversario (paste o `Specie @ Oggetto`), descrizione, piani con lead e back dai menu a tendina e una nota per piano.
7. In qualsiasi testo `{Kingambit}` o `{Kingambit @ Life Orb}` inserisce lo sprite.

### Salvataggi online e condivisione
- **Sign in with Google**: i report si salvano online e li ritrovi su ogni dispositivo.
- **Share**: aggiungi l'email (Google) di un amico e potrà aprire e modificare quel report dopo il login. Solo chi ha creato il report può cancellarlo o cambiare gli accessi.
- Senza login il tool funziona lo stesso, ma salva solo nel browser.

### Pubblicare un report
1. **Download for GitHub (.zip)** e scompatta.
2. Crea un repo pubblico, carica `README.md` e la cartella `images` → **Commit changes**.
3. Per una pagina a sé: **Settings → Pages**, branch `main`, cartella `/ (root)`.

**Import** riapre nel tool un `.md` o `.zip` esportato.
