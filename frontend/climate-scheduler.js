const DOMAIN = "climate_scheduler";
const CARD = "climate-scheduler";
const DEFAULT_TITLE = "Climate Scheduler";
const SLOT_COUNT = 96;
const numberFormat = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 3 });

const icons = {
  clock: 'M12 7v5h4 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  flame: 'M12 22c4 0 7-3 7-7 0-3-2-5-4-7 .2 2-1 3-2 4 .5-4-.7-7-3-10 .2 3-1 5-3 7-1.6 1.6-2 3.6-2 6 0 4 3 7 7 7Z',
  pencil: 'm14 6 4 4M5 19l1-4L16.5 4.5a1.4 1.4 0 0 1 2 0L20 6a1.4 1.4 0 0 1 0 2L9 19Z',
  close: 'm6 6 12 12M18 6 6 18',
  stop: 'M6 6h12v12H6z',
};

function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}

function time(slot) {
  const hour = String(Math.floor(slot / 4)).padStart(2, "0");
  const minute = String((slot % 4) * 15).padStart(2, "0");
  return `${hour}:${minute}`;
}

function range(start, end) {
  return `${time(start)} – ${time(end)}`;
}

function currentSlotAt(instant, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(instant);
  const hour = Number(parts.find(({ type }) => type === "hour").value);
  const minute = Number(parts.find(({ type }) => type === "minute").value);
  return hour * 4 + Math.floor(minute / 15);
}

function bandsFromSlots(slots, boundaries = new Set()) {
  const bands = [];
  for (let start = 0; start < slots.length;) {
    const temperature = slots[start];
    let end = start + 1;
    while (end < slots.length && slots[end] === temperature && !boundaries.has(end)) end++;
    if (temperature !== null) bands.push({ start, end, temperature });
    start = end;
  }
  return bands;
}

function slotsFromBands(bands) {
  const slots = Array(SLOT_COUNT).fill(null);
  for (const { start, end, temperature } of bands) slots.fill(temperature, start, end);
  return slots;
}

function boundariesFromBands(bands) {
  return new Set(bands.filter(({ start }, index) => bands[index - 1]?.end === start)
    .map(({ start }) => start));
}

function placeBand(slots, boundaries, start, end, temperature) {
  for (const boundary of boundaries) {
    if (start < boundary && boundary < end) boundaries.delete(boundary);
  }
  slots.fill(temperature, start, end);
  if (start > 0 && slots[start - 1] !== null) boundaries.add(start);
  if (end < slots.length && slots[end] !== null) boundaries.add(end);
}

function toggleSlots(slots, start, length, defaultTemperature) {
  const end = start + length;
  if (slots.slice(start, end).every((temperature) => temperature !== null)) {
    slots.fill(null, start, end);
    return;
  }
  for (let slot = start; slot < end; slot++) {
    slots[slot] ??= slots[slot - 1] ?? slots[slot + 1] ?? defaultTemperature;
  }
}

function normalizeTemperature(value, { min, max, step }) {
  const bounded = Math.min(max, Math.max(min, value));
  const snapped = Math.min(max, min + Math.round((bounded - min) / step) * step);
  return Number(snapped.toFixed(3));
}

function defaultBandTemperature(unit) {
  return unit === "°F" ? 70 : 21;
}

function countdown(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours, minutes, seconds % 60].map((value) => String(value).padStart(2, "0")).join(":");
}

function makeGrid() {
  const periodButtons = [];
  const periods = [];
  for (let period = 0; period < 4; period++) {
    const from = period * 24;
    const until = from + 24;
    periodButtons.push(`<button data-period="${period}" aria-label="${range(from, until)}"
      aria-pressed="false">${time(from).slice(0, 2)} – ${time(until).slice(0, 2)}</button>`);
    const hours = [];
    for (let start = from; start < until; start += 4) {
      const slots = [];
      for (let slot = start; slot < start + 4; slot++) {
        slots.push(`<button class="slot" data-slot="${slot}" aria-label="${range(slot, slot + 1)}"
          aria-pressed="false"><span>${time(slot).slice(2)}</span></button>`);
      }
      hours.push(`<div class="hour-group" role="group" aria-label="Ora ${time(start)}">
        <button class="hour" data-hour="${start}" aria-label="Seleziona o deseleziona l’ora delle ${time(start)}"
          aria-pressed="false">${time(start)}</button><div class="slots">${slots.join("")}</div></div>`);
    }
    periods.push(`<div class="period" data-group="${period}">${hours.join("")}</div>`);
  }
  return `<nav class="periods" aria-label="Parte della giornata">${periodButtons.join("")}</nav>
    <div class="grid">${periods.join("")}</div>`;
}

function stepper(key, label, unit) {
  return `<div class="stepper">
    <button data-adjust="-1" data-key="${key}" aria-label="Abbassa la temperatura ${label}">−</button>
    <label class="temperature"><input type="number" step="any" inputmode="decimal" data-temperature="${key}"
      aria-label="Temperatura ${label}"><span>${unit}</span></label>
    <button data-adjust="1" data-key="${key}" aria-label="Alza la temperatura ${label}">+</button>
  </div>`;
}

function manualField(key, label, unit) {
  return `<div class="manual-field">
    <label for="manual-${key}">${label}</label>
    <div class="stepper">
      <button type="button" data-manual-step="-1" aria-label="Diminuisci ${label.toLowerCase()}">−</button>
      <div class="temperature"><input id="manual-${key}" type="number" inputmode="decimal" required>
        <span id="manual-${key}-unit">${unit}</span></div>
      <button type="button" data-manual-step="1" aria-label="Aumenta ${label.toLowerCase()}">+</button>
    </div>
  </div>`;
}

class ClimateSchedulerCard extends HTMLElement {
  static getConfigElement() {
    return document.createElement(`${CARD}-editor`);
  }

  static getStubConfig() {
    return {};
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `<style>${STYLES}</style>
      <ha-card>
        <header class="card-header">
          <span class="clock">${icon("clock")}</span>
          <div class="title"><h2 id="card-title">${DEFAULT_TITLE}</h2><p id="entity"></p></div>
          <div class="card-controls">
            <div id="manual-pill" aria-label="Accensione manuale in corso" role="group" hidden>
              ${icon("flame")} <span id="manual-countdown" role="timer"></span>
              <span aria-hidden="true">∙</span> <span id="manual-target"></span>
            </div>
            <button class="icon flame-button" id="manual-open" aria-label="Accensione manuale" disabled>${icon("flame")}</button>
            <button class="icon" id="manual-stop" aria-label="Interrompi accensione manuale" hidden>${icon("stop")}</button>
            <button class="icon" id="edit" aria-label="Modifica programmazione" disabled>${icon("pencil")}</button>
          </div>
        </header>
        <div id="summary" class="summary" aria-live="polite"></div>
        <div id="notice" class="notice" role="status" hidden></div>
      </ha-card>
      <dialog aria-labelledby="dialog-title">
        <header class="dialog-header">
          <div><h2 id="dialog-title">Modifica programmazione</h2><p id="dialog-entity"></p></div>
          <button class="icon" id="close" aria-label="Chiudi" autofocus>${icon("close")}</button>
        </header>
        <div class="dialog-scroll">
          <section aria-labelledby="grid-label">
            <div class="grid-heading">
              <h3 id="grid-label">Fasce orarie</h3>
              <button id="interval-mode" aria-pressed="false">Modalità intervallo</button>
            </div>
            <div class="interval-prompt">
              <p id="interval-hint" role="status">Ogni quadratino vale 15 min</p>
              <button id="interval-midnight" aria-label="Termina alle 24:00" hidden>24:00</button>
            </div>
            ${makeGrid()}
          </section>
          <div class="settings">
            <section aria-labelledby="bands-label">
              <h3 id="bands-label">Temperature per fascia</h3><div id="bands"></div>
            </section>
            <fieldset>
              <legend>Nelle altre fasce</legend>
              <label class="radio"><input type="radio" name="fallback" value="off"> Spegni</label>
              <div class="fallback-row"><label class="radio"><input type="radio" name="fallback" value="heat">
                Temperatura</label><div id="fallback-stepper"></div></div>
            </fieldset>
          </div>
          <form id="preset-form" hidden>
            <label for="preset-name">Nome del preset</label>
            <div><input id="preset-name" type="text" maxlength="60" required autocomplete="off">
              <button type="submit" class="primary">Salva</button>
              <button type="button" class="quiet" id="close-preset">Annulla</button></div>
          </form>
        </div>
        <div id="message" class="notice" role="status" hidden></div>
        <footer class="dialog-footer">
          <div class="presets">
            <select id="load-preset" aria-label="Carica preset"></select>
            <button id="new-preset">Salva come preset</button>
          </div>
          <div class="actions">
            <button id="cancel" class="quiet">Annulla</button>
            <button id="apply" class="primary">Applica</button>
          </div>
        </footer>
      </dialog>
      <dialog class="manual-dialog" id="manual-dialog" aria-labelledby="manual-title">
        <header class="dialog-header">
          <div><h2 id="manual-title">Accensione manuale</h2><p id="manual-entity"></p></div>
          <button class="icon" id="manual-close" aria-label="Chiudi" autofocus>${icon("close")}</button>
        </header>
        <form id="manual-form">
          <div class="dialog-scroll manual-fields">
            ${manualField("temperature", "Temperatura obiettivo", "°C")}
            ${manualField("duration", "Durata", "h")}
          </div>
          <div id="manual-message" class="notice" role="status" hidden></div>
          <footer class="dialog-footer manual-footer"><button id="manual-submit" class="primary">Avvia</button></footer>
        </form>
      </dialog>`;

    this.dialog = this.$("dialog");
    this.manualDialog = this.$("#manual-dialog");
    this.slotButtons = this.all("[data-slot]");
    this.hourButtons = this.all("[data-hour]");
    this.$("#edit").addEventListener("click", () => this.openEditor());
    this.$("#close").addEventListener("click", () => this.closeEditor());
    this.$("#cancel").addEventListener("click", () => this.closeEditor());
    this.$("#apply").addEventListener("click", () => this.save("apply"));
    this.$("#new-preset").addEventListener("click", () => this.showPresetForm());
    this.$("#close-preset").addEventListener("click", () => this.hidePresetForm(true));
    this.$("#preset-form").addEventListener("submit", (event) => {
      event.preventDefault();
      this.save("save_preset");
    });
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.closeEditor();
    });
    this.dialog.addEventListener("click", (event) => this.editorClick(event));
    this.dialog.addEventListener("change", (event) => this.editorChange(event));
    this.$("#manual-open").addEventListener("click", () => this.openManual());
    this.$("#manual-stop").addEventListener("click", () => this.changeManual("stop_manual"));
    this.$("#manual-close").addEventListener("click", () => this.manualDialog.close());
    this.manualDialog.addEventListener("cancel", (event) => {
      if (this.manualBusy) event.preventDefault();
    });
    this.$("#manual-form").addEventListener("submit", (event) => {
      event.preventDefault();
      this.changeManual("start_manual");
    });
    this.manualDialog.addEventListener("click", (event) => {
      const step = event.target.closest("[data-manual-step]");
      if (!step) return;
      const input = step.parentElement.querySelector("input");
      if (step.dataset.manualStep === "1") input.stepUp();
      else input.stepDown();
    });
  }

  $(selector) {
    return this.shadowRoot.querySelector(selector);
  }

  all(selector) {
    return [...this.shadowRoot.querySelectorAll(selector)];
  }

  setConfig(config) {
    if (config.entity && !/^climate\.\w+$/.test(config.entity)) {
      throw new Error("Seleziona un’entità di tipo climate.");
    }
    if (config.title !== undefined && typeof config.title !== "string") {
      throw new Error("Il titolo della card deve essere un testo.");
    }
    if (config.default_temperature !== undefined && !Number.isFinite(config.default_temperature)) {
      throw new Error("La temperatura predefinita deve essere un numero.");
    }
    this.config = config;
    if (config.entity === this.entity) {
      this.renderCard();
      return;
    }
    this.closeEditor(true);
    this.manualDialog.close();
    this.stopWatch();
    this.entity = config.entity;
    this.climate = this.hassState?.states[this.entity];
    this.snapshot = undefined;
    this.watchError = "";
    this.setNotice("#notice", "");
    this.renderCard();
    this.startWatch();
  }

  set hass(hass) {
    const previousState = this.climate;
    const previousUnit = this.unit;
    const wasConnected = this.hassState?.connected;
    const previousConnection = this.hassState?.connection;
    const previousTimeZone = this.hassState?.config.time_zone;
    this.hassState = hass;
    this.climate = hass.states[this.entity];
    this.unit = hass.config.unit_system.temperature === "°F" ? "°F" : "°C";
    if (previousConnection && previousConnection !== hass.connection) this.stopWatch();
    if (wasConnected === false && hass.connected) this.watchError = "";
    if (this.isConnected && (this.clockTimer === undefined || previousTimeZone !== hass.config.time_zone)) {
      this.refreshCurrentSlot();
    }

    const statusChanged = previousState?.state !== this.climate?.state
      || previousState?.attributes.hvac_action !== this.climate?.attributes.hvac_action;
    const nameChanged = previousState?.attributes.friendly_name !== this.climate?.attributes.friendly_name;
    if (statusChanged || nameChanged || previousUnit !== this.unit || wasConnected !== hass.connected) {
      this.renderCard();
      if (this.dialog.open) this.updateActions();
    }
    this.startWatch();
  }

  connectedCallback() {
    if (this.hassState) this.refreshCurrentSlot();
    this.renderCard();
    this.startWatch();
  }

  disconnectedCallback() {
    clearTimeout(this.clockTimer);
    this.clockTimer = undefined;
    this.stopWatch();
    this.closeEditor(true);
    this.manualDialog.close();
  }

  async startWatch() {
    if (!this.isConnected || !this.entity || !this.hassState || this.watch || this.watchError) return;
    const watch = {};
    this.watch = watch;
    try {
      watch.stop = await this.hassState.connection.subscribeMessage((snapshot) => {
        if (this.watch === watch) this.receive(snapshot);
      }, { type: `${DOMAIN}/watch`, entity_id: this.entity });
      if (this.watch !== watch) await watch.stop();
    } catch (error) {
      if (this.watch !== watch) return;
      this.watch = undefined;
      this.watchError = error.message || "Impossibile caricare la programmazione.";
      this.renderCard();
    }
  }

  stopWatch() {
    const watch = this.watch;
    this.watch = undefined;
    watch?.stop?.().catch(() => {});
  }

  receive(snapshot) {
    this.snapshot = snapshot;
    this.renderCard();
    if (this.isConnected && this.hassState) this.refreshCurrentSlot();
    if (this.dialog.open) {
      this.drawPresets();
      this.updateActions();
    }
  }

  get available() {
    return Boolean(this.climate && !["unknown", "unavailable"].includes(this.climate.state));
  }

  get entityName() {
    return this.climate?.attributes.friendly_name ?? this.entity ?? "";
  }

  get temperatureLimits() {
    const attributes = this.climate.attributes;
    const fahrenheit = this.unit === "°F";
    return {
      min: attributes.min_temp ?? (fahrenheit ? 45 : 7),
      max: attributes.max_temp ?? (fahrenheit ? 95 : 35),
      step: attributes.target_temp_step > 0 ? attributes.target_temp_step : fahrenheit ? 1 : 0.5,
    };
  }

  renderCard() {
    this.$("#card-title").textContent = this.config?.title?.trim() || DEFAULT_TITLE;
    this.$("#entity").textContent = this.entityName;
    this.$("#edit").disabled = !this.snapshot?.can_edit || !this.available || this.hassState?.connected === false;
    this.updateManualStatus();

    const summary = this.$("#summary");
    if (this.watchError) {
      const message = document.createElement("p");
      message.textContent = this.watchError;
      const retry = document.createElement("button");
      retry.textContent = "Riprova";
      retry.addEventListener("click", () => {
        this.watchError = "";
        this.renderCard();
        this.startWatch();
      });
      summary.replaceChildren(message, retry);
      return;
    }

    const schedule = this.snapshot?.schedule;
    if (!schedule) {
      summary.textContent = !this.entity ? "Seleziona un termostato nella configurazione della card."
        : !this.snapshot ? "Caricamento della programmazione…"
        : "Nessuna programmazione attiva.";
    } else {
      const displayTemp = (value) => `${numberFormat.format(value)} ${this.unit}`;
      const activeIndicator = this.climate?.attributes.hvac_action === "heating"
        ? `<span class="active-flame" role="img" aria-label="Fascia in corso, riscaldamento attivo">${icon("flame")}</span>`
        : '<span class="active-dot" role="img" aria-label="Fascia in corso"></span>';
      const bands = schedule.bands.map(({ start, end, temperature }) => {
        const indicator = !this.manualActive && start <= this.currentSlot && this.currentSlot < end
          ? activeIndicator
          : "";
        return `<div><dt>${range(start, end)}${indicator}</dt><dd>${displayTemp(temperature)}</dd></div>`;
      });
      const fallback = schedule.fallback.mode === "off" ? "Spento" : displayTemp(schedule.fallback.temperature);
      summary.innerHTML = `<dl>${bands.join("")}<div><dt>Nelle altre fasce</dt><dd>${fallback}</dd></div></dl>`;
    }
    if (this.snapshot && !this.available) {
      const status = document.createElement("p");
      status.className = "muted";
      status.textContent = "Termostato non disponibile.";
      summary.append(status);
    }
  }

  openEditor() {
    if (!this.snapshot?.can_edit || !this.available || this.dialog.open) return;
    const attributes = this.climate.attributes;
    const fahrenheit = this.unit === "°F";
    this.limits = this.temperatureLimits;
    this.defaultTemperature = normalizeTemperature(
      this.config.default_temperature ?? defaultBandTemperature(this.unit), this.limits,
    );
    this.draftRevision = this.snapshot.revision;
    const draft = this.snapshot.schedule ?? {
      bands: [],
      fallback: {
        mode: attributes.hvac_modes?.includes("off") ? "off" : "heat",
        temperature: normalizeTemperature(fahrenheit ? 63 : 17, this.limits),
      },
    };
    this.$("#dialog-entity").textContent = `${this.entityName} · Ogni giorno`;
    this.$("#fallback-stepper").innerHTML = stepper("fallback", "fuori fascia", this.unit);
    this.hidePresetForm();
    this.setNotice("#notice", "");
    this.setNotice("#message", "");
    this.intervalMode = false;
    this.loadDraft(draft);
    this.drawPresets();

    this.dialog.showModal();
    this.selectPeriod(Math.floor(this.refreshCurrentSlot() / 24));
    this.$(".dialog-scroll").scrollTop = 0;
    this.updateActions();
  }

  closeEditor(force = false) {
    if (this.busy && !force) return;
    if (this.dialog.open) this.dialog.close();
  }

  refreshCurrentSlot() {
    clearTimeout(this.clockTimer);
    const now = new Date();
    const slot = currentSlotAt(now, this.hassState.config.time_zone);
    const slotChanged = slot !== this.currentSlot;
    const wasManual = this.manualActive;
    this.updateManualStatus(now.getTime());
    if (slotChanged) {
      this.slotButtons[this.currentSlot]?.removeAttribute("aria-current");
      this.slotButtons[slot].setAttribute("aria-current", "time");
      this.currentSlot = slot;
    }
    if ((slotChanged || wasManual !== this.manualActive) && this.snapshot?.schedule) this.renderCard();
    const delay = this.manualActive
      ? (this.snapshot.override.ends_at - now.getTime()) % 1000 || 1000
      : 60_000 - now.getTime() % 60_000;
    this.clockTimer = setTimeout(() => this.refreshCurrentSlot(), delay);
    return slot;
  }

  updateManualStatus(now = Date.now()) {
    const manual = this.snapshot?.override;
    const remaining = manual ? Math.ceil((manual.ends_at - now) / 1000) : 0;
    this.manualActive = remaining > 0;
    const allowed = this.snapshot?.can_edit && this.hassState?.connected !== false && !this.manualBusy;
    this.$("#manual-pill").hidden = !this.manualActive;
    this.$("#manual-open").hidden = this.manualActive;
    this.$("#manual-open").disabled = !allowed || !this.available;
    this.$("#manual-stop").hidden = !this.manualActive;
    this.$("#manual-stop").disabled = !allowed;
    this.$("#manual-submit").disabled = !allowed || !this.available || this.manualActive;
    this.$("#manual-close").disabled = Boolean(this.manualBusy);
    if (this.manualActive) {
      this.$("#manual-countdown").textContent = countdown(remaining);
      this.$("#manual-target").textContent = `${numberFormat.format(manual.temperature)} ${this.unit}`;
    }
  }

  openManual() {
    if (this.$("#manual-open").disabled || this.manualActive) return;
    const limits = this.temperatureLimits;
    const temperature = this.$("#manual-temperature");
    temperature.min = limits.min;
    temperature.max = limits.max;
    temperature.step = limits.step;
    temperature.value = normalizeTemperature(defaultBandTemperature(this.unit), limits);
    this.$("#manual-temperature-unit").textContent = this.unit;
    const duration = this.$("#manual-duration");
    duration.min = 0.25;
    duration.step = 0.25;
    duration.value = 1.5;
    this.$("#manual-entity").textContent = this.entityName;
    this.setNotice("#manual-message", "");
    this.manualDialog.showModal();
  }

  async changeManual(action) {
    const starting = action === "start_manual";
    if (this.$(starting ? "#manual-submit" : "#manual-stop").disabled) return;
    if (starting ? !this.manualDialog.open : !this.manualActive) return;
    const entity = this.entity;
    const fields = this.$(".manual-fields");
    this.manualBusy = true;
    this.updateManualStatus();
    this.setNotice(starting ? "#manual-message" : "#notice", "");
    fields.inert = true;
    try {
      const response = await this.hassState.callWS({
        type: `${DOMAIN}/${action}`,
        entity_id: entity,
        ...(starting ? {
          temperature: this.$("#manual-temperature").valueAsNumber,
          minutes: Math.round(this.$("#manual-duration").valueAsNumber * 60),
        } : { ends_at: this.snapshot.override.ends_at }),
      });
      if (entity !== this.entity || !this.isConnected) return;
      this.receive(response.state);
      if (starting) this.manualDialog.close();
      this.setNotice("#notice", response.pending
        ? "Home Assistant riproverà a comandare il termostato." : "");
    } catch (error) {
      if (entity === this.entity) {
        this.setNotice(starting ? "#manual-message" : "#notice", error.message || "Comando non riuscito.");
      }
    } finally {
      fields.inert = false;
      this.manualBusy = false;
      this.updateManualStatus();
      if (entity === this.entity && this.isConnected && !this.manualDialog.open) {
        this.$(this.manualActive ? "#manual-stop" : "#manual-open").focus();
      }
    }
  }

  loadDraft(schedule) {
    this.slots = slotsFromBands(schedule.bands);
    this.bandBoundaries = boundariesFromBands(schedule.bands);
    this.intervalStart = null;
    this.highlightedBand = null;
    this.fallback = { ...schedule.fallback };
    this.drawIntervalControls();
    this.drawGrid();
    this.drawBands();
    this.drawFallback();
  }

  selectPeriod(period) {
    for (const button of this.all("[data-period]")) {
      button.setAttribute("aria-pressed", Number(button.dataset.period) === period);
    }
    for (const group of this.all("[data-group]")) {
      group.toggleAttribute("data-active", Number(group.dataset.group) === period);
    }
  }

  drawGrid() {
    const bands = bandsFromSlots(this.slots, this.bandBoundaries);
    const starts = new Set(bands.map(({ start }) => start));
    const ends = new Set(bands.map(({ end }) => end - 1));
    for (const button of this.slotButtons) {
      const slot = Number(button.dataset.slot);
      button.setAttribute("aria-pressed", this.slots[slot] !== null);
      button.toggleAttribute("data-band-start", starts.has(slot));
      button.toggleAttribute("data-band-end", ends.has(slot));
      button.toggleAttribute("data-interval-start", this.intervalStart === slot);
    }
    for (const button of this.hourButtons) {
      const start = Number(button.dataset.hour);
      const active = this.slots.slice(start, start + 4).filter((value) => value !== null).length;
      button.setAttribute("aria-pressed", active === 4 ? "true" : active ? "mixed" : "false");
      button.setAttribute("aria-label", this.intervalMode ? `Usa le ${time(start)} come confine`
        : `Seleziona o deseleziona l’ora delle ${time(start)}`);
    }
  }

  drawIntervalControls(message) {
    const choosingEnd = this.intervalStart !== null;
    this.$("#interval-mode").setAttribute("aria-pressed", this.intervalMode);
    this.$("#interval-midnight").hidden = !choosingEnd;
    this.$("#interval-hint").textContent = message ?? (this.intervalMode
      ? choosingEnd ? `Inizio ${time(this.intervalStart)}. Tocca l’ultimo quarto d’ora da includere.`
        : "Tocca il primo quarto d’ora da includere."
      : "Ogni quadratino vale 15 min");
  }

  pickIntervalBoundary(slot, end = slot) {
    const start = this.intervalStart;
    if (start === null) {
      this.intervalStart = slot;
      this.drawIntervalControls();
      this.drawGrid();
      return;
    }
    if (end <= start) {
      this.drawIntervalControls(`Tocca il quarto delle ${time(start)} o uno successivo.`);
      return;
    }
    placeBand(this.slots, this.bandBoundaries, start, end, this.defaultTemperature);
    this.intervalMode = false;
    this.intervalStart = null;
    this.highlightedBand = start;
    this.drawIntervalControls(`Fascia ${range(start, end)} aggiunta.`);
    this.drawGrid();
    this.drawBands();
    this.$(".band-row[data-highlighted]").scrollIntoView({ block: "nearest" });
  }

  drawBands() {
    const bands = bandsFromSlots(this.slots, this.bandBoundaries);
    this.$("#bands").innerHTML = bands.length ? bands.map(({ start, end }) => {
      const hours = range(start, end);
      return `<div class="band-row"${start === this.highlightedBand ? " data-highlighted" : ""}><span>${hours}</span>${stepper(start, `dalle ${time(start)} alle ${time(end)}`, this.unit)}</div>`;
    }).join("") : '<p class="muted">Nessuna fascia selezionata.</p>';
    for (const band of bands) this.drawStepper(band.start, band.temperature);
  }

  drawFallback() {
    const radios = this.all('[name="fallback"]');
    for (const radio of radios) {
      radio.checked = radio.value === this.fallback.mode;
      radio.disabled = radio.value === "off" && !this.climate?.attributes.hvac_modes?.includes("off");
    }
    this.drawStepper("fallback", this.fallback.temperature, this.fallback.mode === "off");
  }

  drawStepper(key, value, disabled = false) {
    const input = this.$(`[data-temperature="${key}"]`);
    input.value = value;
    input.disabled = disabled;
    const buttons = this.all(`[data-key="${key}"]`);
    buttons[0].disabled = disabled || value <= this.limits.min;
    buttons[1].disabled = disabled || value >= this.limits.max;
  }

  drawPresets() {
    const select = this.$("#load-preset");
    select.replaceChildren(new Option("Carica preset", ""));
    this.snapshot.presets.forEach(({ name }, index) => select.add(new Option(name, String(index))));
    this.updateActions();
  }

  updateActions() {
    const canSave = this.snapshot?.can_edit && this.available && this.hassState?.connected !== false;
    this.$("#apply").disabled = this.busy || !canSave;
    this.$("#new-preset").disabled = this.busy || !canSave;
    this.$("#preset-form button[type=submit]").disabled = this.busy || !canSave;
    this.$("#load-preset").disabled = this.busy || !this.snapshot?.presets.length;
    this.$("#close").disabled = this.busy;
    this.$("#cancel").disabled = this.busy;
    this.dialog.setAttribute("aria-busy", String(Boolean(this.busy)));
  }

  editorClick(event) {
    const button = event.target.closest("button");
    if (!button || this.busy) return;
    const { slot, hour, period, adjust, key } = button.dataset;
    if (button.id === "interval-mode") {
      this.intervalMode = !this.intervalMode;
      this.intervalStart = null;
      this.drawIntervalControls();
      this.drawGrid();
    } else if (button.id === "interval-midnight") {
      this.pickIntervalBoundary(SLOT_COUNT);
    } else if (period !== undefined) {
      this.selectPeriod(Number(period));
    } else if (slot !== undefined || hour !== undefined) {
      const start = Number(slot ?? hour);
      if (this.intervalMode) {
        this.pickIntervalBoundary(start, slot === undefined ? start : start + 1);
        return;
      }
      toggleSlots(this.slots, start, slot === undefined ? 4 : 1, this.defaultTemperature);
      for (const boundary of this.bandBoundaries) {
        if (this.slots[boundary - 1] === null && this.slots[boundary] === null) this.bandBoundaries.delete(boundary);
      }
      this.highlightedBand = null;
      this.drawGrid();
      this.drawBands();
    } else if (adjust !== undefined) {
      const value = key === "fallback" ? this.fallback.temperature : this.slots[Number(key)];
      this.setTemperature(key, value + Number(adjust) * this.limits.step);
    }
  }

  editorChange(event) {
    if (this.busy) return;
    const input = event.target;
    if (input.name === "fallback") {
      this.fallback.mode = input.value;
      this.drawFallback();
    } else if (input.id === "load-preset" && input.value !== "") {
      this.loadDraft(this.snapshot.presets[Number(input.value)].schedule);
      input.value = "";
      this.hidePresetForm();
      this.setNotice("#message", "");
    } else if (input.dataset.temperature !== undefined) {
      this.setTemperature(input.dataset.temperature, input.valueAsNumber, input);
    }
  }

  setTemperature(key, value, input) {
    if (!Number.isFinite(value)) {
      if (input) input.value = key === "fallback" ? this.fallback.temperature : this.slots[Number(key)];
      return;
    }
    const temperature = normalizeTemperature(value, this.limits);
    if (key === "fallback") {
      this.fallback.temperature = temperature;
      this.drawFallback();
      return;
    }
    const slot = Number(key);
    const band = bandsFromSlots(this.slots, this.bandBoundaries).find(({ start }) => start === slot);
    if (!band) return;
    placeBand(this.slots, this.bandBoundaries, band.start, band.end, temperature);
    this.drawStepper(slot, temperature);
  }

  showPresetForm() {
    const form = this.$("#preset-form");
    form.hidden = false;
    this.$("#preset-name").focus();
    form.scrollIntoView({ block: "nearest" });
  }

  hidePresetForm(restoreFocus = false) {
    this.$("#preset-form").hidden = true;
    this.$("#preset-name").value = "";
    if (restoreFocus) this.$("#new-preset").focus();
  }

  setNotice(selector, message) {
    const node = this.$(selector);
    node.textContent = message;
    node.hidden = !message;
  }

  async save(action) {
    if (this.busy || this.$("#apply").disabled || !this.dialog.open) return;
    const entity = this.entity;
    this.busy = true;
    this.$(".dialog-scroll").inert = true;
    this.updateActions();
    this.setNotice("#message", "");
    try {
      const response = await this.hassState.callWS({
        type: `${DOMAIN}/${action}`,
        entity_id: entity,
        schedule: { bands: bandsFromSlots(this.slots, this.bandBoundaries), fallback: this.fallback },
        ...(action === "apply"
          ? { revision: this.draftRevision }
          : { name: this.$("#preset-name").value }),
      });
      if (entity !== this.entity || !this.isConnected) return;
      this.receive(response.state);
      if (action === "apply") {
        this.closeEditor(true);
        this.setNotice("#notice", response.pending
          ? "Programmazione salvata. Home Assistant riproverà a comandare il termostato." : "");
      } else {
        this.hidePresetForm();
        this.setNotice("#message", "Preset salvato.");
      }
    } catch (error) {
      if (entity === this.entity) this.setNotice("#message", error.message || "Salvataggio non riuscito.");
    } finally {
      this.busy = false;
      this.$(".dialog-scroll").inert = false;
      this.updateActions();
      if (action === "save_preset" && this.dialog.open && this.$("#preset-form").hidden) {
        this.$("#new-preset").focus();
      } else if (!this.dialog.open && this.isConnected) {
        this.$("#edit").focus();
      }
    }
  }
}

class ClimateSchedulerEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `<style>
        label { display: grid; gap: 8px; padding: 8px 0; }
        select, input { box-sizing: border-box; width: 100%; min-height: 48px; padding: 8px 12px; font: inherit;
          border: 1px solid var(--divider-color, #b9c9d4); border-radius: 8px;
          color: var(--primary-text-color, #182b36); background: var(--card-background-color, white); }
      </style>
      <label>Entità climate<select></select></label>
      <label>Titolo della card<input id="title" type="text" placeholder="${DEFAULT_TITLE}"></label>
      <label><span id="temperature-label">Temperatura predefinita per le nuove fasce (°C)</span>
        <input id="default-temperature" type="number" step="any" inputmode="decimal" placeholder="21"></label>`;
    this.select = this.shadowRoot.querySelector("select");
    this.titleInput = this.shadowRoot.querySelector("#title");
    this.temperatureInput = this.shadowRoot.querySelector("#default-temperature");
    this.select.addEventListener("change", () => this.updateConfig("entity", this.select.value));
    this.titleInput.addEventListener("input", () => this.updateConfig("title", this.titleInput.value));
    this.temperatureInput.addEventListener("input", () => {
      if (this.temperatureInput.validity.badInput) return;
      const { value, valueAsNumber } = this.temperatureInput;
      this.updateConfig("default_temperature", value === "" ? "" : valueAsNumber);
    });
  }

  updateConfig(key, value) {
    const config = { ...this.config };
    if (value === "") delete config[key];
    else config[key] = value;
    this.config = config;
    this.dispatchEvent(new CustomEvent("config-changed", {
      detail: { config }, bubbles: true, composed: true,
    }));
  }

  setConfig(config) {
    this.config = config;
    const title = config.title ?? "";
    if (this.titleInput.value !== title) this.titleInput.value = title;
    const temperature = config.default_temperature ?? "";
    if (temperature === "" || this.temperatureInput.valueAsNumber !== temperature) {
      this.temperatureInput.value = temperature;
    }
    this.render();
  }

  set hass(hass) {
    const unit = hass.config.unit_system.temperature === "°F" ? "°F" : "°C";
    if (unit !== this.unit) {
      this.unit = unit;
      this.shadowRoot.querySelector("#temperature-label").textContent =
        `Temperatura predefinita per le nuove fasce (${unit})`;
      this.temperatureInput.placeholder = defaultBandTemperature(unit);
    }
    this.entities = Object.values(hass.states)
      .filter(({ entity_id }) => entity_id.startsWith("climate."))
      .map(({ entity_id, attributes }) => [entity_id, attributes.friendly_name ?? entity_id])
      .sort((left, right) => left[1].localeCompare(right[1]));
    this.render();
  }

  render() {
    const entity = this.config?.entity ?? "";
    const choices = this.entities ?? [];
    const key = JSON.stringify([entity, choices]);
    if (key === this.rendered) return;
    this.rendered = key;
    this.select.replaceChildren(new Option("Seleziona un termostato", ""));
    for (const [id, name] of choices) this.select.add(new Option(`${name} (${id})`, id));
    if (entity && !choices.some(([id]) => id === entity)) this.select.add(new Option(entity, entity));
    this.select.value = entity;
  }
}

const STYLES = `
  :host {
    display: block;
    color: var(--primary-text-color, #182b36);
    --surface: var(--card-background-color, #fff);
    --muted: var(--secondary-text-color, #516675);
    --line: var(--divider-color, #dce5eb);
    --selection: #09688d;
    --accent-text: color-mix(in srgb, currentColor 68%, #0783ad);
    --active-soft: color-mix(in srgb, #288db5 16%, var(--surface));
    --quiet: color-mix(in srgb, currentColor 6%, var(--surface));
  }
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  svg { width: 22px; height: 22px; display: block; }
  h2, h3, p, dl, dd { margin: 0; }
  h2 { font-size: 19px; line-height: 1.2; font-weight: 650; }
  h3, legend { font-weight: 650; font-size: 15px; }
  p, .muted { color: var(--muted); font-size: 13px; }
  button, select, input { font: inherit; color: inherit; }
  button, select { cursor: pointer; }
  button, select, .stepper, #preset-name {
    min-height: 44px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface);
  }
  button { padding: 0 12px; font-weight: 550; }
  button:disabled, select:disabled, input:disabled { opacity: .58; cursor: default; }
  :focus-visible { outline: 2px solid var(--primary-color, #1689b5); outline-offset: 2px; }
  .primary { background: var(--selection); border-color: var(--selection); color: #fff; }
  .quiet { border-color: transparent; color: var(--accent-text); }
  .icon { width: 44px; flex: 0 0 44px; display: grid; place-items: center; padding: 0; border: 0; background: var(--quiet); }
  .card-header, .dialog-header, .grid-heading, .band-row, .fallback-row { display: flex; align-items: center; }
  .card-header { padding: 16px 16px 12px; gap: 11px; flex-wrap: wrap; }
  .title { flex: 1 1 110px; min-width: 0; overflow-wrap: anywhere; }
  .card-controls { display: flex; align-items: center; gap: 6px; margin-inline-start: auto; }
  #manual-pill {
    display: flex; align-items: center; gap: 5px; padding: 6px 9px; border-radius: 999px;
    background: #a64b09; color: white; font-size: 13px; font-weight: 650;
    font-variant-numeric: tabular-nums; white-space: nowrap;
  }
  .flame-button { color: #d87b24; }
  .flame-button svg, #manual-pill svg { fill: currentColor; stroke: none; }
  #manual-pill svg { width: 15px; height: 15px; }
  .title p, .dialog-header p { margin-top: 4px; }
  .clock { flex: 0 0 38px; height: 38px; display: grid; place-items: center; border-radius: 9px; background: var(--active-soft); }
  .summary { padding: 0 16px 10px; font-size: 14px; }
  .summary > p { padding: 10px 0; }
  .summary dl > div {
    border-top: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center;
    min-height: 38px; gap: 12px; font-variant-numeric: tabular-nums;
  }
  .summary dt { display: flex; align-items: center; gap: 7px; }
  .summary dd { font-weight: 650; white-space: nowrap; }
  .active-flame { flex: 0 0 auto; color: #d87b24; }
  .active-flame svg { width: 16px; height: 16px; fill: currentColor; stroke: none; }
  .active-dot {
    flex: 0 0 9px; height: 9px; border-radius: 50%; background: #fff;
    border: 1px solid var(--secondary-text-color, #516675);
  }
  .notice { padding: 9px 16px; background: var(--active-soft); line-height: 1.4; font-size: 13px; }
  dialog {
    color: inherit; background: var(--surface); padding: 0; border: 0; border-radius: 16px;
    inline-size: min(870px, calc(100vw - 32px)); max-inline-size: none;
    max-block-size: calc(100dvh - 32px); box-shadow: 0 12px 42px #0004;
  }
  dialog[open] { display: flex; flex-direction: column; }
  dialog::backdrop { background: #10192383; }
  .dialog-header { justify-content: space-between; gap: 8px; padding: 15px 20px; border-bottom: 1px solid var(--line); }
  .dialog-scroll { overflow: auto; overscroll-behavior: contain; padding: 16px 20px; }
  .grid-heading { justify-content: space-between; gap: 4px 12px; margin-bottom: 6px; flex-wrap: wrap; }
  #interval-mode[aria-pressed="true"] { background: var(--selection); border-color: var(--selection); color: white; }
  .interval-prompt { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
  .periods { display: none; }
  .grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px 14px; }
  .period { display: contents; }
  .hour { min-height: 28px; min-width: 44px; padding: 0 3px; border: 0; font-size: 12px; background: transparent; }
  .hour[aria-pressed="true"], .hour[aria-pressed="mixed"] { text-decoration: underline; text-underline-offset: 3px; }
  .slots { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .slot {
    position: relative; min-width: 0; min-height: 0; aspect-ratio: 1; padding: 0;
    border: 0; background: none; display: grid; place-items: center; font-size: 12px;
  }
  .slot::before { content: ""; position: absolute; inset: 2px; background: var(--quiet); border: 1px solid var(--line); border-radius: 7px; }
  .slot[aria-pressed="true"]::before { background: var(--selection); border-color: var(--selection); }
  .slot[aria-current="time"]::before {
    border: 2px dashed #d87b24;
  }
  .slot[data-band-start] { --band-start-shadow: -2px 0 0 var(--primary-text-color, #182b36); }
  .slot[data-band-end] { --band-end-shadow: 2px 0 0 var(--primary-text-color, #182b36); }
  .slot:is([data-band-start], [data-band-end])::before {
    box-shadow: var(--band-start-shadow, 0 0 transparent), var(--band-end-shadow, 0 0 transparent);
  }
  .slot[data-interval-start]::before { outline: 2px solid #d87b24; }
  .slot span { position: relative; font-variant-numeric: tabular-nums; }
  .slot[aria-pressed="true"] span { color: white; }
  .slot[aria-pressed="true"]::after {
    content: ""; position: absolute; top: 7px; right: 7px; width: 7px; height: 4px;
    border: solid white; border-width: 0 0 1px 1px; transform: rotate(-45deg);
  }
  .settings { margin-top: 15px; padding-top: 14px; border-top: 1px solid var(--line); display: grid; grid-template-columns: 1fr 1fr; gap: 14px 30px; }
  .settings section { min-width: 0; }
  .settings h3, .settings legend { margin-bottom: 8px; }
  fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
  .band-row, .fallback-row { justify-content: space-between; gap: 8px; margin-top: 4px; }
  .band-row > span { font-variant-numeric: tabular-nums; }
  .band-row[data-highlighted] { background: var(--active-soft); border-radius: 8px; padding-inline-start: 8px; }
  .radio { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; cursor: pointer; }
  .radio input { accent-color: var(--selection); width: 18px; height: 18px; margin: 0; }
  .stepper { display: grid; grid-template-columns: 44px 62px 44px; align-items: stretch; overflow: hidden; }
  .stepper button { border: 0; border-radius: 0; min-height: 42px; padding: 0; font-size: 18px; }
  .stepper button:focus-visible, .stepper input:focus-visible { outline-offset: -3px; }
  .temperature { display: flex; align-items: center; gap: 1px; padding-right: 4px; border-inline: 1px solid var(--line); white-space: nowrap; }
  .temperature input { font-size: 16px; text-align: right; width: 100%; min-width: 0; padding: 2px; border: 0; color: inherit; background: transparent; appearance: textfield; }
  .temperature input::-webkit-inner-spin-button, .temperature input::-webkit-outer-spin-button { appearance: none; margin: 0; }
  .temperature span { font-size: 12px; }
  #preset-form { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
  #preset-form div { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-top: 6px; }
  #preset-name { min-width: 8rem; flex: 1; padding: 0 10px; font-size: 16px; }
  .dialog-footer { display: flex; justify-content: space-between; padding: 10px 20px; border-top: 1px solid var(--line); gap: 10px; }
  .presets, .actions { display: flex; gap: 8px; }
  .actions .primary { min-width: 100px; }
  .manual-dialog { inline-size: min(390px, calc(100vw - 24px)); }
  #manual-form { display: flex; flex-direction: column; min-height: 0; }
  .manual-fields { display: grid; gap: 12px; }
  .manual-field { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .manual-footer { align-items: flex-end; justify-content: flex-end; }
  .manual-footer button { min-width: 100px; }
  select { padding: 0 8px; max-width: 192px; }
  @media (max-width: 760px) {
    dialog { inline-size: min(460px, 100vw); max-block-size: calc(100dvh - 12px); }
    .dialog-header, .dialog-scroll, .dialog-footer { padding-inline: 16px; }
    .grid { grid-template-columns: repeat(2, minmax(176px, 1fr)); gap: 3px 6px; margin-inline: -8px; }
    .periods { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 12px 0 4px; background: var(--quiet); border-radius: 9px; gap: 2px; }
    .periods button { border-color: transparent; background: none; padding: 0 3px; font-size: 13px; }
    .periods button[aria-pressed="true"] { border-color: var(--primary-color, #1689b5); background: var(--surface); font-weight: 700; }
    .period:not([data-active]) { display: none; }
    .hour { min-height: 40px; }
    .slot { min-height: 44px; }
    .settings { grid-template-columns: 1fr; }
    fieldset { padding-top: 4px; }
    .dialog-footer { flex-direction: column; padding-bottom: max(10px, env(safe-area-inset-bottom)); }
    .presets, .actions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .presets select { max-width: none; }
    .presets button, .presets select { padding-inline: 6px; }
    .actions { grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr); }
    .actions .quiet { border-color: var(--line); }
  }
  @media (max-width: 389px) {
    .grid { grid-template-columns: minmax(176px, 1fr); margin-inline: 0; }
    .hour-group { display: grid; grid-template-columns: 52px minmax(176px, 1fr); align-items: center; }
    .slot { aspect-ratio: auto; }
  }
`;

if (!customElements.get(CARD)) {
  customElements.define(CARD, ClimateSchedulerCard);
  customElements.define(`${CARD}-editor`, ClimateSchedulerEditor);
  (window.customCards ??= []).push({
    type: CARD,
    name: DEFAULT_TITLE,
    description: "Pianifica il riscaldamento giornaliero a intervalli di 15 minuti.",
  });
}

export { bandsFromSlots, slotsFromBands, boundariesFromBands, placeBand, toggleSlots, normalizeTemperature, currentSlotAt };
