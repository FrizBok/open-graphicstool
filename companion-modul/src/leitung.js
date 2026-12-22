// Verbindung zum Grafiktool. Liest über den WebSocket /steuerung mit und verbindet sich nach einem Abbruch von selbst neu.
// Ohne Companion benutzbar, damit sie sich einzeln testen lässt.

/** So lange darf das Grafiktool schweigen. Vor Version 0.10 schickt es nur alle 4 Sekunden ein Lebenszeichen. */
const STILLE = 12000
/** Ab Version 0.10 kommt es jede Sekunde. Daran hängt, wie schnell der Notfall-PC an der Reihe ist. */
const STILLE_NEU = 4000
const HOECHSTE_WARTEZEIT = 5000
/**
 * Wartezeit, wenn das Grafiktool den Zugang ablehnt. Nach fünf falschen PINs sperrt es für 30 Sekunden,
 * deshalb darf das Modul mit einer falschen PIN nicht ständig neu anklopfen.
 */
const WARTEZEIT_ABGELEHNT = { pin: 60000, gesperrt: 35000, aus: 15000 }

const mitPin = (pin) => (pin ? { 'X-Grafiktool-Pin': pin } : {})

/**
 * @param {object} o
 * @param {string} o.adresse  zum Beispiel "127.0.0.1:8090"
 * @param {string} [o.pin]  nur nötig, wenn das Grafiktool auf einem anderen PC läuft und eine PIN verlangt
 * @param {(nachricht: object) => void} o.beiNachricht
 * @param {(verbunden: boolean, grund?: string, abgelehnt?: string) => void} o.beiStatus  abgelehnt: "pin", "gesperrt" oder "aus"
 */
export function verbinde({ adresse, pin = '', beiNachricht, beiStatus, stille = STILLE, wartezeitAbgelehnt = WARTEZEIT_ABGELEHNT }) {
	let beendet = false
	let ws = null
	let wecker = null
	let wartezeit = 500

	function starte() {
		let offen = false
		let erledigt = false
		let geduld = stille
		const dieser = (ws = new WebSocket(`ws://${adresse}/steuerung${pin ? `?pin=${encodeURIComponent(pin)}` : ''}`))
		const ende = (grund, abgelehnt) => {
			if (erledigt || beendet) return
			erledigt = true
			clearTimeout(wecker)
			dieser.close()
			beiStatus(false, grund, abgelehnt)
			if (abgelehnt) {
				wecker = setTimeout(starte, wartezeitAbgelehnt[abgelehnt] ?? wartezeitAbgelehnt.pin)
				return
			}
			wecker = setTimeout(starte, wartezeit)
			wartezeit = Math.min(wartezeit * 2, HOECHSTE_WARTEZEIT)
		}
		const warte = () => {
			clearTimeout(wecker)
			wecker = setTimeout(() => ende(`Das Grafiktool unter ${adresse} antwortet nicht.`), geduld)
		}
		warte()
		dieser.onopen = () => {
			if (erledigt || beendet) return
			offen = true
			wartezeit = 500
			warte()
			beiStatus(true)
		}
		dieser.onmessage = (e) => {
			if (erledigt || beendet) return
			warte()
			let n
			try {
				n = JSON.parse(String(e.data))
			} catch {
				return
			}
			if (n?.art === 'rolle') geduld = Math.min(stille, STILLE_NEU)
			if (n?.art && n.art !== 'puls') beiNachricht(n)
		}
		// Eine abgelehnte Verbindung meldet Node je nach Version mit "error", mit "close" oder mit beidem.
		let zu = false
		dieser.onerror = dieser.onclose = async () => {
			if (zu || erledigt || beendet) return
			zu = true
			if (offen) return ende('Die Verbindung zum Grafiktool ist abgebrochen.')
			// Warum die Verbindung abgelehnt wurde, verrät der WebSocket nicht. Danach fragen.
			const zugang = await frageZugang(adresse, pin)
			if (zugang?.grund) ende(zugang.fehler || 'Das Grafiktool lehnt die Verbindung ab.', zugang.grund)
			else ende(`Unter ${adresse} läuft kein Grafiktool, oder es ist zu alt für Companion.`)
		}
	}

	starte()
	return {
		beenden() {
			beendet = true
			clearTimeout(wecker)
			ws?.close()
		},
	}
}

/** @returns {Promise<{ grund: null | string, fehler?: string } | null>} null, wenn nichts antwortet oder das Grafiktool noch keine PIN kennt */
async function frageZugang(adresse, pin) {
	try {
		const res = await fetch(`http://${adresse}/api/zugang`, { headers: mitPin(pin), signal: AbortSignal.timeout(3000) })
		return res.ok ? await res.json() : null
	} catch {
		return null
	}
}

/**
 * Fragt mehrere Adressen, ob dort ein Grafiktool sendet ("haupt") oder nur mitläuft ("reserve").
 * @returns {Promise<{ adresse: string, rolle: string, partner: string | null }[]>} nur die, die antworten
 */
export async function frageRollen(adressen) {
	const antworten = await Promise.all(
		adressen.map(async (adresse) => {
			try {
				const res = await fetch(`http://${adresse}/api/notfall/rolle`, { signal: AbortSignal.timeout(1500) })
				const a = await res.json()
				return a.rolle ? { adresse, rolle: a.rolle, partner: a.partner ?? null } : null
			} catch {
				return null
			}
		}),
	)
	return antworten.filter((a) => a)
}

/** Schickt einen Befehl. Lehnt das Grafiktool ihn ab, kommt dessen Meldung als Fehler zurück. */
export async function sende(adresse, befehl, werte, pin = '') {
	let res
	try {
		res = await fetch(`http://${adresse}/api/steuerung`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...mitPin(pin) },
			body: JSON.stringify({ befehl, werte }),
			signal: AbortSignal.timeout(5000),
		})
	} catch {
		throw new Error(`Das Grafiktool unter ${adresse} antwortet nicht.`)
	}
	if (res.ok) return
	const antwort = await res.json().catch(() => ({}))
	throw new Error(antwort.fehler || `Das Grafiktool meldet Fehler ${res.status}.`)
}
