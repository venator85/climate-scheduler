# Climate Scheduler

Card Lovelace e integrazione per la programmazione giornaliera del riscaldamento. La card modifica le fasce a quarti d’ora, le temperature e i preset. L’integrazione esegue il programma sul server una volta premuto **Applica**. Il termostato deve supportare la modalità riscaldamento e una temperatura obiettivo. L’opzione **Spegni** richiede la modalità `off`.

## Prima installazione

1. Da un checkout del progetto, esegui `./scripts/install.sh /percorso/config`, indicando la cartella che contiene `configuration.yaml`. Puoi usare la condivisione Samba di Home Assistant OS o la cartella montata in `/config` con Home Assistant Container. Lo script richiede Node.js (raccomandato 22 o successivo) e rsync. Per produrre un pacchetto da copiare a mano, esegui `./scripts/install.sh` e copia il contenuto di `dist/` nella configurazione di HA.
2. Riavvia Home Assistant. In **Impostazioni → Dispositivi e servizi → Aggiungi integrazione**, cerca **Climate Scheduler** e conferma l’attivazione.
3. In **Impostazioni → Dashboard → ⋮ → Risorse**, aggiungi `/local/climate-scheduler.js?v=1` come **Modulo JavaScript**. Ricarica la dashboard.
4. In modifica della dashboard, scegli **Aggiungi card → Climate Scheduler** e seleziona l’entità `climate`. La card mostrerà **Nessuna programmazione attiva** finché premi **Applica** per la prima volta.

## Configurazione della card

In **Modifica dashboard → Modifica card** puoi selezionare il termostato e impostare il titolo e la temperatura predefinita delle nuove fasce. Le impostazioni facoltative partono da **Climate Scheduler** e **21 °C** (70 °F). La temperatura si esprime nell’unità configurata in Home Assistant. Un quarto d’ora che estende una fascia esistente ne eredita la temperatura.

La configurazione YAML equivalente della card è

```yaml
type: custom:climate-scheduler
entity: climate.riscaldamento_casa
title: Riscaldamento casa
default_temperature: 21
```

## Uso della card

- **Riepilogo.** La fascia programmata in corso mostra una fiammella arancione quando il termostato segnala che sta riscaldando e un pallino bianco negli altri stati. L’indicatore si aggiorna quando cambia lo stato del termostato. La riga **Nelle altre fasce** è sempre senza icona.
- **Programmazione.** Apri la matita per selezionare o togliere quarti d’ora. Tocca l’etichetta dell’ora per selezionare o deselezionare tutti e quattro i quarti. Su smartphone la griglia è divisa in blocchi da sei ore. Il **bordo arancione tratteggiato** indica il quarto d’ora corrente nel fuso di Home Assistant.
- **Modalità intervallo.** Attiva il toggle e tocca il primo e l’ultimo quarto d’ora da includere. Ad esempio, tocca **16:00** e poi **16:45** per creare una fascia dalle **16:00 alle 17:00**. La modalità si disattiva quando completi la fascia. Per arrivare a fine giornata puoi anche premere **24:00** dopo aver scelto l’inizio. La nuova fascia usa la temperatura predefinita della card e sostituisce i quarti selezionati nella bozza. I bordi sinistro e destro evidenziano il primo e l’ultimo quarto di ogni fascia. Due fasce contigue restano distinte anche a parità di temperatura.
- **Temperature e preset.** Imposta la temperatura di ciascuna fascia e scegli se spegnere il riscaldamento o mantenere una temperatura nelle altre fasce. **Salva come preset** memorizza la bozza. **Carica preset** sostituisce la bozza. **Applica** attiva la programmazione.
- **Accensione manuale.** Premi la fiammella a sinistra della matita, scegli la temperatura obiettivo e la durata, poi premi **Avvia**. I valori iniziali sono **21 °C** e **1 h e 30 min**. La durata si può regolare a intervalli di 15 minuti. La pill arancione mostra il conto alla rovescia e la temperatura. Il tasto **Stop** conclude l’accensione in anticipo.

## Sviluppo e aggiornamenti

Modifica `frontend/climate-scheduler.js` per l’interfaccia, oppure `custom_components/climate_scheduler/` per il motore. Esegui lo stesso script di installazione per copiare i file aggiornati. Dopo una modifica al frontend, incrementa il parametro della risorsa (per esempio da `?v=1` a `?v=2`) e ricarica la dashboard su browser o Companion App. Dopo una modifica al Python, riavvia Home Assistant.

Programmi, preset e timer manuali di ogni entità sono salvati in `climate_scheduler.json` nella configurazione di HA. La modalità manuale ha precedenza fino alla scadenza o a **Stop**, quando torna in vigore la programmazione corrente. Se l’entità è ancora senza una programmazione, Home Assistant ripristina la modalità e il setpoint precedenti.

Il timer conserva la scadenza originale al riavvio e misura il tempo effettivo anche durante i cambi d’ora. Le fasce programmate seguono invece il fuso configurato in Home Assistant. Durante il cambio all’ora legale saltano i quarti inesistenti. Al ritorno dell’ora solare, la stessa regola vale per entrambe le occorrenze dell’ora ripetuta.

Le programmazioni sono associate agli ID delle entità sul server e proseguono anche se rimuovi una card dalla dashboard. Per sospendere il motore, disabilita l’integrazione Climate Scheduler in **Dispositivi e servizi**.

## Test

### Istanza Docker di sviluppo

Il container `climate-scheduler-test` usa il termostato virtuale `climate.scheduler_test_thermostat`. La dashboard è disponibile [sul Mac tramite localhost](http://127.0.0.1:18129/climate-scheduler/0) e [dagli altri dispositivi sulla LAN](http://10.24.5.125:18129/climate-scheduler/0). Nella Companion App usa [l’indirizzo base dell’istanza](http://10.24.5.125:18129).

I dati di test risiedono nella cartella locale `.test-ha`, montata in `/config`. Se il container è fermo, avvialo con `docker start climate-scheduler-test`. Per copiare la versione corrente usa `./scripts/install.sh .test-ha`, poi segui i passaggi in **Sviluppo e aggiornamenti**.

### Test automatici

```sh
python3 -m unittest discover -s tests
node --test tests/frontend.test.mjs
```

### Ricreare il container di test

Se il container `climate-scheduler-test` è stato rimosso, ricrealo usando la stessa configurazione locale. Con una cartella `.test-ha` nuova, segui anche i passaggi di **Prima installazione**.

```sh
mkdir -p .test-ha
test -f .test-ha/configuration.yaml || cp tests/home-assistant.yaml .test-ha/configuration.yaml
./scripts/install.sh .test-ha
docker run -d --name climate-scheduler-test -p 127.0.0.1:18129:8123 \
    -v "$PWD/.test-ha:/config" ghcr.io/home-assistant/home-assistant:2026.12.0
```

Per renderla accessibile sulla LAN, aggiungi anche `-p IP_LAN_DEL_MAC:18129:8123` al comando `docker run`, sostituendo `IP_LAN_DEL_MAC` con l’indirizzo del Mac sulla rete locale.

Seleziona `climate.scheduler_test_thermostat` nella card. Controlla la modalità e il setpoint del termostato e lo stato di `switch.scheduler_test_heater` in **Strumenti per sviluppatori → Stati**.
