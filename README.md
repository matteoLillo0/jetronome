# Jetronome

Un metronomo web sviluppato in Vanilla JS. A differenza dei classici metronomi basati su `setInterval`, Jetronome utilizza la Web Audio API e un sistema di lookahead scheduling tramite Web Worker per prevenire latenza e derive temporali (drift) dovute all'Event Loop del browser.

Pensato principalmente per lo studio della batteria, permette di gestire in modo granulare accenti e tempi composti/irregolari.

## Funzionalità

* **Lookahead Scheduling:** Timing sganciato dal main thread per garantire precisione sui BPM a lungo termine.
* **Controllo degli accenti:** Ogni beat o suddivisione può essere impostato su Forte, Debole o Muto (es. per isolare il click solo sul 2 e sul 4).
* **Sintesi Audio:** Suoni (woodblock, cowbell, rimshot) generati proceduralmente tramite oscillatori e filtri Web Audio, senza dipendenze da file `.wav` esterni.
* **UI Vintage:** Interfaccia essenziale e grid-based.

## Sviluppo e Test Locale

I browser bloccano l'esecuzione dei Web Worker per ragioni di sicurezza (CORS) se si apre direttamente il file `index.html` tramite protocollo `file://`. È necessario avviare un server locale.

```bash
# Clona il repository
git clone [https://github.com/TUO-USERNAME/jetronome.git](https://github.com/TUO-USERNAME/jetronome.git)
cd jetronome

# Avvia il server
python -m http.server 8000

L'app sarà disponibile all'indirizzo http://localhost:8000.
```
## Tech Stack

  * **HTML5 / CSS3**

  * **Vanilla JavaScript**

  * **Web Audio API**

  * **Web Workers**
