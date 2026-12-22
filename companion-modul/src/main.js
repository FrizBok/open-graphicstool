// Companion-Modul für das Offline-Grafiktool. Es verbindet sich, fragt das Tool, was es gerade kann, und zeigt das in Companion an.

import { InstanceBase, InstanceStatus, Regex } from '@companion-module/base'
import { aktionen, EIGENE_VARIABLEN, rueckmeldungen, tasten, variablen } from './definitionen.js'
import { sende, verbinde } from './leitung.js'

/** Änderungen an gespeicherten Tasten zwischen Modulversionen. Einträge hier nie wieder entfernen. */
export const UpgradeScripts = []

const LEER = { befehle: [], rueckmeldungen: [], variablen: [], gruppen: [], tasten: [], symbole: {} }

export default class OfflineGrafiktool extends InstanceBase {
	beschreibung = LEER
	an = new Set()
	leitung = null
	/** Warum das Grafiktool den Zugang ablehnt, zum Beispiel wegen einer falschen PIN. Leer, wenn nicht. */
	abgelehnt = ''

	async init(config, _erstesMal, geheim) {
		this.config = config
		this.geheim = geheim
		this.setVariableDefinitions(EIGENE_VARIABLEN)
		this.setVariableValues({ letzter_fehler: '' })
		this.starte()
	}

	async configUpdated(config, geheim) {
		this.config = config
		this.geheim = geheim
		// Auch der Name der Verbindung kann sich geändert haben, er steckt in den Beschriftungen der Tasten.
		if (this.beschreibung !== LEER) this.zeigeTasten()
		this.starte()
	}

	async destroy() {
		this.leitung?.beenden()
	}

	getConfigFields() {
		return [
			{ type: 'static-text', id: 'info', width: 12, label: 'Grafiktool', value: 'Läuft das Grafiktool auf demselben PC wie Companion, passt alles schon. Sonst hier die IP-Adresse des Grafik-PCs eintragen.' },
			{ type: 'textinput', id: 'host', label: 'Adresse des Grafik-PCs', width: 8, default: '127.0.0.1', regex: Regex.HOSTNAME },
			{ type: 'textinput', id: 'port', label: 'Port', width: 4, default: '8090', regex: Regex.PORT },
			{ type: 'secret-text', id: 'pin', label: 'PIN', width: 12, default: '', description: 'Nur nötig, wenn das Grafiktool auf einem anderen PC läuft und dort eine PIN eingestellt ist.' },
		]
	}

	get adresse() {
		return `${String(this.config?.host || '127.0.0.1').trim()}:${String(this.config?.port || '8090').trim()}`
	}

	get pin() {
		return String(this.geheim?.pin ?? '').trim()
	}

	starte() {
		this.leitung?.beenden()
		this.abgelehnt = ''
		this.updateStatus(InstanceStatus.Connecting)
		this.setVariableValues({ verbunden: 'nein' })
		this.leitung = verbinde({
			adresse: this.adresse,
			pin: this.pin,
			beiStatus: (verbunden, grund, abgelehnt) => {
				this.abgelehnt = abgelehnt ? grund : ''
				if (verbunden) this.updateStatus(InstanceStatus.Ok)
				else {
					this.updateStatus(abgelehnt === 'pin' || abgelehnt === 'gesperrt' ? InstanceStatus.AuthenticationFailure : InstanceStatus.ConnectionFailure, grund)
					// Ohne Verbindung weiß niemand, was auf Sendung ist. Keine Taste darf dann noch rot leuchten.
					this.an = new Set()
					this.checkAllFeedbacks()
				}
				this.setVariableValues({ verbunden: verbunden ? 'ja' : 'nein' })
			},
			beiNachricht: (n) => {
				if (n.art === 'beschreibung') this.neueBeschreibung(n)
				else if (n.art === 'werte') this.neueWerte(n)
			},
		})
	}

	neueBeschreibung(n) {
		if (n.format !== 1) this.log('warn', 'Das Grafiktool ist neuer als dieses Modul. Bitte das Modul aus dem Grafiktool neu herunterladen und importieren.')
		this.beschreibung = { ...LEER, ...n }
		this.setActionDefinitions(aktionen(this.beschreibung, (befehl, werte) => this.druecke(befehl, werte)))
		this.setFeedbackDefinitions(rueckmeldungen(this.beschreibung, () => this.an))
		this.setVariableDefinitions(variablen(this.beschreibung))
		this.zeigeTasten()
	}

	zeigeTasten() {
		const { struktur, definitionen } = tasten(this.beschreibung, this.label)
		this.setPresetDefinitions(struktur, definitionen)
	}

	neueWerte(n) {
		this.setVariableValues(n.variablen)
		this.an = new Set(n.an)
		this.checkAllFeedbacks()
	}

	async druecke(befehl, werte) {
		try {
			// Jeder Versuch mit falscher PIN zählt für die Sperre, also gar nicht erst schicken.
			if (this.abgelehnt) throw new Error(this.abgelehnt)
			await sende(this.adresse, befehl, werte, this.pin)
			this.setVariableValues({ letzter_fehler: '' })
		} catch (e) {
			this.setVariableValues({ letzter_fehler: e.message })
			this.log('warn', e.message)
		}
	}
}
