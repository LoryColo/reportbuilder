# Team Report Builder

Tool per scrivere team report VGC con sprite, oggetti, versioni del team e matchup, ed esportarli per GitHub.

**Apri il tool:** https://lorycolo.github.io/reportbuilder/

## Come si usa

1. **New** crea un report. A sinistra scrivi, a destra vedi l'anteprima. Il salvataggio è automatico. Trascina la barra centrale per allargare una delle due parti (doppio clic per tornare alla misura iniziale); **Pop out ↗** apre l'anteprima in una finestra separata che si aggiorna mentre scrivi.
2. **Report**: titolo, sottotitolo, testata (team, thumbnail o entrambi), thumbnail caricabile (max 10 MB, viene ridotta sotto 250 KB), font della pagina web (un nome di Google Fonts), intro e conclusioni (Markdown).
3. **Teambuilding steps**: un Pokémon per riga, `Specie @ Oggetto`; il `+` iniziale segna i nuovi. Sotto, il testo dello step.
4. **Team versions**: apri il pokepaste, seleziona tutto e incollalo nel campo Team. Per una seconda versione usa **Duplicate as new version**; **Mark changes** evidenzia le differenze.
5. **Calcs**: incolla le righe del damage calculator.
6. **Run**: uno o più tornei. Incolla il link della tua pagina giocatore su Reportworm (es. `https://standings.reportworm.com/2027/stuttgart/player/tuo-nome`) e premi **Import from Reportworm**: round, avversari, bandiere e team si compilano da soli. Reportworm non permette ad altri siti di leggere i suoi dati, quindi serve un copia-incolla: **Open data page**, Ctrl/Cmd+A e copia, poi **Paste and import**. Ogni torneo ha il racconto e le fasi Day 1, Day 2 e Top cut; Day 2 e Top cut si attivano con la spunta (l'import le attiva se ci sei arrivato). Per ogni round: risultato (`WLW`), avversario, paese (codice a 2 lettere, es. `IT`), team avversario, link alla lista, video (YouTube o Twitch, anche con `?t=` per partire dal minuto giusto) e note. Sotto ogni fase c'è la riga di riepilogo; in fondo le standings: scegli tra solo link, tabella (Top 8/16/32 più la tua riga evidenziata, presa dall'import), pagina di Reportworm incorporata (solo nella pagina web) o tabella più pagina incorporata.
7. **Matchups**: nome, etichetta Favorable/Even/Hard, team avversario (paste o `Specie @ Oggetto`), descrizione, piani con lead e back dai menu a tendina e una nota per piano. La spunta in alto nasconde i nomi accanto alle icone.
8. In qualsiasi testo `{Kingambit}` o `{Kingambit @ Life Orb}` inserisce lo sprite. **+ Image link** inserisce un'immagine da un link diretto, **+ Video link** un video.

### Salvataggi online e condivisione
- **Sign in with Google**: i report si salvano online e li ritrovi su ogni dispositivo.
- **Share**: aggiungi l'email (Google) di un amico e potrà aprire e modificare quel report dopo il login. Solo chi ha creato il report può cancellarlo o cambiare gli accessi.
- Senza login il tool funziona lo stesso, ma salva solo nel browser.

### Pubblicare un report
1. **Download for GitHub (.zip)** e scompatta.
2. Crea un repo pubblico, carica `README.md`, `index.html` e la cartella `images` → **Commit changes**.
3. **Settings → Pages**, branch `main`, cartella `/ (root)`. Pages serve `index.html`: la versione completa con font, tab dei round, video e standings incorporati. Il `README.md` resta la versione che si vede dentro GitHub (video come miniature cliccabili, round come tabella).
4. L'anteprima **Web page** nel tool mostra esattamente `index.html`.

**Import** riapre nel tool un `.md` o `.zip` esportato.
