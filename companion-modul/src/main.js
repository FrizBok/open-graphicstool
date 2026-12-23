// Companion-Modul für das Offline-Grafiktool. Es verbindet sich, fragt das Tool, was es gerade kann, und zeigt das in Companion an.

import { InstanceBase, InstanceStatus, Regex } from '@companion-module/base'
import { aktionen, EIGENE_VARIABLEN, rueckmeldungen, tasten, variablen } from './definitionen.js'
import { frageRollen, sende, verbinde } from './leitung.js'

/** Änderungen an gespeicherten Tasten zwischen Modulversionen. Einträge hier nie wieder entfernen. */
export const UpgradeScripts = []

/** So oft schaut das Modul nach dem anderen PC, solange es nicht mit einem verbunden ist, der sendet. */
const SUCHE = 1000

const LEER = { befehle: [], rueckmeldungen: [], variablen: [], gruppen: [], tasten: [], symbole: {} }

export default class OfflineGrafiktool extends InstanceBase {
	beschreibung = LEER
	an = new Set()
	leitung = null
	/** Warum das Grafiktool den Zugang ablehnt, zum Beispiel wegen einer falschen PIN. Leer, wenn nicht. */
	abgelehnt = ''
	verbunden = false
	/** Mit dieser Adresse spricht das Modul gerade: der eingetragenen oder der des Notfall-PCs. */
	ziel = ''
	/** "haupt" oder "reserve", leer bei einem Grafiktool, das noch keinen Notfall-PC kennt. */
	rolle = ''
	suche = null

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
		clearInterval(this.suche)
		this.suche = null
		this.leitung?.beenden()
	}

	getConfigFields() {
		return [
			{ type: 'static-text', id: 'info', width: 12, label: 'Grafiktool', value: 'Läuft das Grafiktool auf demselben PC wie Companion, passt alles schon. Sonst hier die IP-Adresse des Grafik-PCs eintragen.' },
			{ type: 'textinput', id: 'host', label: 'Adresse des Grafik-PCs', width: 8, default: '127.0.0.1', regex: Regex.HOSTNAME },
			{ type: 'textinput', id: 'port', label: 'Port', width: 4, default: '8090', regex: Regex.PORT },
			{ type: 'secret-text', id: 'pin', label: 'PIN', width: 12, default: '', description: 'Nur nötig, wenn das Grafiktool auf einem anderen PC läuft und dort eine PIN eingestellt ist. Mit einem Notfall-PC trag sie immer ein.' },
			{ type: 'textinput', id: 'notfall', label: 'Adresse des Notfall-PCs', width: 12, default: '', description: 'Trägt sich von selbst ein, sobald im Grafiktool ein Notfall-PC eingerichtet ist. Fällt der Grafik-PC aus, wechselt Companion dorthin.' },
		]
	}

	get adresse() {
		return `${String(this.config?.host || '127.0.0.1').trim()}:${String(this.config?.port || '8090').trim()}`
	}

	get pin() {
		return String(this.geheim?.pin ?? '').trim()
	}

	/** Alle Adressen, unter denen ein Grafiktool antworten kann, die eingetragene zuerst. */
	get adressen() {
		const weitere = String(this.config?.notfall ?? '').split(/[\s,;]+/).filter(Boolean).map((a) => (a.includes(':') ? a : `${a}:8090`))
		return [...new Set([this.adresse, ...weitere])]
	}

	starte() {
		this.verbinde(this.adresse)
		clearInterval(this.suche)
		this.suche = setInterval(() => this.sucheSendenden(), SUCHE)
	}

	/** Bleibt der PC stumm oder sendet er nicht, geht es zu dem anderen. Sendet keiner, dann zu einem, der antwortet: Nur dort lässt sich übernehmen. */
	async sucheSendenden() {
		const { adressen, ziel } = this
		if (adressen.length < 2 || (this.verbunden && this.rolle !== 'reserve')) return
		const antworten = (await frageRollen(adressen)).filter((a) => a.adresse === this.adresse || a.partner)
		if (ziel !== this.ziel || !this.suche) return
		// Der bisherige zuerst, sonst springt das Modul hin und her.
		antworten.sort((a, b) => Number(b.adresse === ziel) - Number(a.adresse === ziel))
		const neu = antworten.find((a) => a.rolle === 'haupt') ?? antworten[0]
		if (neu && neu.adresse !== ziel) this.verbinde(neu.adresse)
	}

	verbinde(ziel) {
		this.leitung?.beenden()
		this.ziel = ziel
		this.rolle = ''
		this.verbunden = false
		this.abgelehnt = ''
		this.updateStatus(InstanceStatus.Connecting)
		this.setVariableValues({ verbunden: 'nein' })
		this.leitung = verbinde({
			adresse: ziel,
			pin: this.pin,
			beiStatus: (verbunden, grund, abgelehnt) => {
				this.verbunden = verbunden
				this.abgelehnt = abgelehnt ? grund : ''
				if (verbunden) this.updateStatus(InstanceStatus.Ok, ziel === this.adresse ? undefined : `Verbunden mit ${ziel}`)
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
				else if (n.art === 'rolle') this.neueRolle(n)
			},
		})
	}

	neueRolle(n) {
		this.rolle = n.rolle
		const adressen = (n.ausweich?.adressen ?? []).join(', ')
		// Nur der eingetragene PC nennt die Adresse des anderen, der andere nennt umgekehrt den eingetragenen.
		if (this.ziel !== this.adresse || !adressen || adressen === this.config.notfall) return
		this.config = { ...this.config, notfall: adressen }
		this.saveConfig(this.config, undefined)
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
			await sende(this.ziel, befehl, werte, this.pin)
			this.setVariableValues({ letzter_fehler: '' })
		} catch (e) {
			this.setVariableValues({ letzter_fehler: e.message })
			this.log('warn', e.message)
		}
	}
}
