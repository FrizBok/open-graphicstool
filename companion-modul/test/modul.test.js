// Testet das Modul so, wie Companion es lädt (mit der Bibliothek @companion-module/host), gegen ein echtes Grafiktool.

import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { InstanceWrapper } from '@companion-module/host'
import { netzwerkAdressen, starteKern } from '../../src/kern/server.ts'
import Modul, { UpgradeScripts } from '../src/main.js'
import { beschriftung } from '../src/definitionen.js'

const WURZEL = path.resolve(import.meta.dirname, '../..')
let ordner
let kern
let port
let instanz
/** Alles, was Companion vom Modul bekommt. */
const c = { status: [], aktionen: [], rueckmeldungen: [], variablen: {}, namen: [], struktur: [], tasten: {}, werte: {} }

const starteTool = async (p = 0) => {
	kern = await starteKern({ produktionenOrdner: path.join(ordner, 'P'), oberflaecheOrdner: ordner, beispielOrdner: path.join(WURZEL, 'vorlagen-beispiele'), beispielProduktion: true, einstellungenDatei: path.join(ordner, 'e.json'), port: p, host: '127.0.0.1', version: 'test' })
	port = kern.port
}
const host = {
	setStatus: (s, text) => c.status.push([s, text]),
	setActionDefinitions: (a) => (c.aktionen = a),
	setFeedbackDefinitions: (f) => (c.rueckmeldungen = f),
	setVariableDefinitions: (d, w) => {
		c.namen = d.map((x) => x.id)
		c.variablen = Object.fromEntries(Object.entries(c.variablen).filter(([k]) => c.namen.includes(k)))
		for (const x of w) c.variablen[x.id] = x.value
	},
	setVariableValues: (w) => w.forEach((x) => (c.variablen[x.id] = x.value)),
	setPresetDefinitions: (s, p) => Object.assign(c, { struktur: s, tasten: p }),
	setCompositeElementDefinitions: () => {},
	updateFeedbackValues: (w) => w.forEach((x) => (c.werte[x.id] = x.value)),
	saveConfig: (config) => (c.gemerkt = config),
}

const warte = async (bedingung, was) => {
	const ende = Date.now() + 8000
	while (!(await bedingung())) {
		if (Date.now() > ende) assert.fail(`Zeit abgelaufen: ${was}`)
		await new Promise((ok) => setTimeout(ok, 20))
	}
}
const api = async (pfad, methode = 'POST', koerper = {}) => {
	const r = await fetch(`http://127.0.0.1:${port}/api/${pfad}`, { method: methode, body: methode === 'GET' ? undefined : JSON.stringify(koerper) })
	return r.json()
}
const auslesen = (o) => Object.fromEntries(Object.entries(o).map(([k, w]) => [k, w && typeof w === 'object' && 'isExpression' in w ? w.value : w]))
/** Drückt eine fertige Taste, so wie sie auf dem Stream Deck läge. */
const druecke = async (id, wie = 'down') => {
	for (const a of c.tasten[id].steps[0][wie]) {
		const r = await instanz.executeActionWithSignal({ id: 'a', controlId: 'k', actionId: a.actionId, options: auslesen(a.options) }, undefined, new AbortController().signal)
		assert.equal(r.success, true, r.errorMessage)
	}
}
/** Legt die Rückmeldungen einer Taste an und liefert eine Abfrage, ob die n-te leuchtet. */
const beobachte = async (id) => {
	const f = c.tasten[id].feedbacks
	await instanz.updateFeedbacks(Object.fromEntries(f.map((x, i) => [`${id}#${i}`, { id: `${id}#${i}`, controlId: 'k', feedbackId: x.feedbackId, options: auslesen(x.options) }])))
	return (i = f.length - 1) => c.werte[`${id}#${i}`]
}

before(async () => {
	ordner = await fs.mkdtemp(path.join(os.tmpdir(), 'companion-test-'))
	await starteTool()
	instanz = new InstanceWrapper('test', host, Modul, UpgradeScripts, '2.1.3')
	await instanz.init({ label: 'grafik', isFirstInit: false, config: { host: '127.0.0.1', port: String(port) }, secrets: {}, lastUpgradeIndex: -1 })
	await warte(() => c.aktionen.length > 0 && c.variablen.verbunden === 'ja', 'erste Verbindung')
})
after(async () => {
	await instanz?.destroy()
	await kern?.stoppen()
	await fs.rm(ordner, { recursive: true, force: true })
})

test('alle Aktionen, Rückmeldungen und Tasten kommen in Companion an', async () => {
	const { beschreibung: b } = await api('steuerung', 'GET')
	assert.deepEqual(c.aktionen.map((a) => a.id).sort(), b.befehle.map((x) => x.id).sort())
	assert.deepEqual(c.rueckmeldungen.map((a) => a.id).sort(), b.rueckmeldungen.map((x) => x.id).sort())
	assert.deepEqual(Object.keys(c.tasten).sort(), b.tasten.map((t) => t.id).sort(), 'Companion verwirft keine Taste')
	const verwendet = c.struktur.flatMap((s) => s.definitions.flatMap((d) => (typeof d === 'string' ? [d] : d.presets)))
	assert.deepEqual(verwendet.sort(), Object.keys(c.tasten).sort(), 'jede Taste ist einsortiert')
})

test('neue Grafik im Grafiktool: Taste, Platz und Text erscheinen von selbst, Umbenennen und Löschen auch', async () => {
	const { id } = await api('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Dr. Neu' } })
	await warte(() => c.tasten[`grafik-${id}`] && c.variablen.ablauf_1 === 'Dr. Neu', 'neue Grafik')
	assert.ok(c.aktionen.find((a) => a.id === 'grafik').options[0].choices.some((x) => x.id === id && x.label.startsWith('Dr. Neu')))

	const leuchtet = await beobachte(`grafik-${id}`)
	const platz = await beobachte('platz-ablauf-1')
	await warte(() => leuchtet() === false, 'Taste ist aus')
	await druecke('platz-ablauf-1')
	await warte(() => leuchtet() === true && platz() === true && c.variablen.auf_sendung === 'Dr. Neu', 'auf Sendung')
	await druecke(`grafik-${id}`)
	await warte(() => leuchtet() === false && c.variablen.auf_sendung === '', 'ausgeblendet')

	await api(`eintraege/${id}`, 'PUT', { daten: { name: 'Dr. Umbenannt' } })
	await warte(() => c.variablen[`grafik_${id}`] === 'Dr. Umbenannt' && c.variablen.ablauf_1 === 'Dr. Umbenannt', 'umbenannt')
	await api(`eintraege/${id}`, 'DELETE')
	await warte(() => !c.tasten[`grafik-${id}`] && c.variablen.ablauf_1 === '', 'gelöscht')
	await druecke('platz-ablauf-1')
	assert.equal(c.variablen.letzter_fehler, '', 'ein leerer Platz ist kein Fehler')
})

test('eine Funktion, die das Modul nicht kennt, funktioniert trotzdem', async (t) => {
	// Ein Grafiktool von morgen: neuer Befehl, neue Art von Option, neue Rückmeldung.
	const { WebSocketServer } = await import('ws')
	const { createServer } = await import('node:http')
	t.after(async () => {
		await instanz.configUpdateAndLabel('grafik', { host: '127.0.0.1', port: String(port) }, {})
		await warte(() => c.tasten.weiter && c.variablen.verbunden === 'ja', 'zurück beim echten Grafiktool')
		server.closeAllConnections()
		server.close()
	})
	const bekommen = []
	const server = createServer(async (req, res) => {
		let text = ''
		for await (const t of req) text += t
		bekommen.push(JSON.parse(text))
		res.end('{"ok":true}')
	})
	new WebSocketServer({ server, path: '/steuerung' }).on('connection', (ws) => {
		const optionen = [{ id: 'staerke', typ: 'regler', label: 'Stärke', standard: 'mittel' }]
		ws.send(JSON.stringify({ art: 'beschreibung', format: 1, befehle: [{ id: 'konfetti', name: 'Konfetti', hilfe: '', optionen }], rueckmeldungen: [{ id: 'konfetti', name: 'Konfetti fliegt', hilfe: '', optionen, aussehen: { grund: '#db2f27' } }], variablen: [{ id: 'k', name: 'K' }], gruppen: [{ id: 'g', name: 'Neu', hilfe: '' }], tasten: [{ id: 'k', gruppe: 'g', untergruppe: '', name: 'Konfetti', text: 'Los {k}', ersatz: 'Los', druecken: [{ befehl: 'konfetti', werte: { staerke: 'viel' } }], leuchtet: [{ rueckmeldung: 'konfetti', werte: { staerke: 'viel' }, aussehen: { grund: '#db2f27' } }] }], symbole: {} }))
		ws.send(JSON.stringify({ art: 'werte', variablen: { k: 7 }, an: ['konfetti:viel'] }))
	})
	await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
	await instanz.configUpdateAndLabel('grafik', { host: '127.0.0.1', port: String(server.address().port) }, {})
	await warte(() => c.tasten.k, 'neue Funktion')
	const leuchtet = await beobachte('k')
	await druecke('k')
	assert.deepEqual(bekommen, [{ befehl: 'konfetti', werte: { staerke: 'viel' } }])
	await warte(() => leuchtet() === true, 'Rückmeldung')
})

test('Grafiktool weg und wieder da: Status, keine rote Taste ohne Verbindung, danach alles wie vorher', async () => {
	const { id } = await api('eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Bleibt' } })
	await warte(() => c.tasten[`grafik-${id}`], 'Taste')
	const leuchtet = await beobachte(`grafik-${id}`)
	await druecke(`grafik-${id}`)
	await warte(() => leuchtet() === true, 'auf Sendung')
	const alterPort = port
	await kern.stoppen()
	await warte(() => c.variablen.verbunden === 'nein' && leuchtet() === false, 'getrennt')
	assert.equal(c.status.at(-1)[0], 'connection_failure')
	await druecke(`grafik-${id}`)
	assert.match(c.variablen.letzter_fehler, /antwortet nicht/)
	await starteTool(alterPort)
	await warte(() => c.variablen.verbunden === 'ja' && c.variablen[`grafik_${id}`] === 'Bleibt', 'wieder verbunden')
	await druecke(`grafik-${id}`)
	await warte(() => leuchtet() === true, 'Taste geht wieder')
	assert.equal(c.variablen.letzter_fehler, '')
	await druecke('alles-aus')
	await warte(() => leuchtet() === false, 'alles aus')
})

test('schweigt das Grafiktool, verbindet sich das Modul neu', async () => {
	const { verbinde } = await import('../src/leitung.js')
	const { WebSocketServer } = await import('ws')
	const stumm = new WebSocketServer({ port: 0, host: '127.0.0.1' })
	await new Promise((ok) => stumm.once('listening', ok))
	const status = []
	const l = verbinde({ adresse: `127.0.0.1:${stumm.address().port}`, stille: 100, beiNachricht: () => {}, beiStatus: (ok) => status.push(ok) })
	await warte(() => status.length >= 3, 'neuer Versuch')
	assert.deepEqual(status.slice(0, 3), [true, false, true])
	l.beenden()
	for (const ws of stumm.clients) ws.terminate()
	stumm.close()
})

test('PIN: falsche meldet das Modul ohne ständige neue Versuche, richtige verbindet und geht bei jedem Befehl mit', async (t) => {
	const { WebSocketServer } = await import('ws')
	const { createServer } = await import('node:http')
	const PIN = '4711'
	let versuche = 0
	const befehle = []
	const zugang = (pin) => (pin === PIN ? { grund: null } : { grund: 'pin', fehler: 'Die PIN stimmt nicht.' })
	const server = createServer(async (req, res) => {
		for await (const _ of req);
		const z = zugang(req.headers['x-grafiktool-pin'])
		if (req.url === '/api/zugang') return res.end(JSON.stringify(z))
		befehle.push(req.headers['x-grafiktool-pin'])
		res.writeHead(z.grund ? 401 : 200).end(JSON.stringify(z))
	})
	const wss = new WebSocketServer({ noServer: true })
	server.on('upgrade', (req, socket, kopf) => {
		versuche++
		if (zugang(new URL(req.url, 'http://x').searchParams.get('pin')).grund) return socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
		wss.handleUpgrade(req, socket, kopf, () => {})
	})
	await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
	t.after(async () => {
		await instanz.configUpdateAndLabel('grafik', { host: '127.0.0.1', port: String(port) }, {})
		await warte(() => c.variablen.verbunden === 'ja', 'zurück beim echten Grafiktool')
		server.closeAllConnections()
		server.close()
	})
	const config = { host: '127.0.0.1', port: String(server.address().port) }
	await instanz.configUpdateAndLabel('grafik', config, { pin: '0000' })
	await warte(() => c.status.at(-1)[0] === 'authentication_failure', 'PIN abgelehnt')
	assert.equal(c.status.at(-1)[1], 'Die PIN stimmt nicht.')
	await druecke('alles-aus')
	assert.equal(c.variablen.letzter_fehler, 'Die PIN stimmt nicht.')
	await new Promise((ok) => setTimeout(ok, 1500))
	assert.equal(versuche, 1, 'kein neuer Versuch im Sekundentakt')
	assert.deepEqual(befehle, [], 'kein Befehl mit einer PIN, die schon abgelehnt ist')

	await instanz.configUpdateAndLabel('grafik', config, { pin: ' 4711 ' })
	await warte(() => c.variablen.verbunden === 'ja', 'mit richtiger PIN')
	await druecke('alles-aus')
	assert.deepEqual(befehle, [PIN])
	assert.equal(c.variablen.letzter_fehler, '')
})

test('PIN am echten Grafiktool, von einem anderen Gerät aus', async (t) => {
	// Die eigene Netzwerkadresse spielt das andere Gerät. Über 127.0.0.1 ist nie eine PIN nötig.
	const ip = netzwerkAdressen()[0]?.ip
	assert.ok(ip, 'dieser Test braucht einen Netzwerkanschluss')
	const fern = await starteKern({ produktionenOrdner: path.join(ordner, 'P'), oberflaecheOrdner: ordner, einstellungenDatei: path.join(ordner, 'fern.json'), port: 0, host: '0.0.0.0', version: 'test' })
	const stelle = async (k) => assert.equal((await fetch(`http://127.0.0.1:${fern.port}/api/zugriff`, { method: 'PUT', body: JSON.stringify(k) })).status, 200)
	t.after(async () => {
		await instanz.configUpdateAndLabel('grafik', { host: '127.0.0.1', port: String(port) }, {})
		await warte(() => c.variablen.verbunden === 'ja' && c.status.at(-1)[0] === 'ok', 'zurück beim ersten Grafiktool')
		await fern.stoppen()
	})
	const config = { host: ip, port: String(fern.port) }
	const status = () => c.status.at(-1)[0]
	await instanz.configUpdateAndLabel('grafik', config, {})
	await warte(() => c.variablen.verbunden === 'ja', 'ohne PIN-Schutz')

	await stelle({ modus: 'pin', pin: '4711' })
	await warte(() => status() === 'authentication_failure', 'PIN eingeschaltet, die laufende Verbindung endet')
	await instanz.configUpdateAndLabel('grafik', config, { pin: '0000' })
	await warte(() => c.status.filter((x) => x[0] === 'authentication_failure').length >= 2 && status() === 'authentication_failure', 'falsche PIN')
	await instanz.configUpdateAndLabel('grafik', config, { pin: '4711' })
	await warte(() => c.variablen.verbunden === 'ja', 'richtige PIN')
	fern.sendung.zeigen(2, 'bauchbinde', {})
	await druecke('alles-aus')
	assert.equal(c.variablen.letzter_fehler, '')
	assert.equal(fern.sendung.stand().ebenen.length, 0, 'der Tastendruck kommt an')

	await stelle({ modus: 'aus' })
	await warte(() => c.variablen.verbunden !== 'ja' && /ausgeschaltet/.test(c.status.at(-1)[1] ?? ''), 'Bedienung ausgeschaltet')
})

test('Notfall-PC: Fällt der Grafik-PC aus, wechselt das Modul dorthin, übernimmt auf Tastendruck und findet nach einem Neustart wieder hin', async (t) => {
	const kerne = {}
	const starte = async (name, p = 0) => {
		const k = await starteKern({ produktionenOrdner: path.join(ordner, name), oberflaecheOrdner: ordner, beispielOrdner: path.join(WURZEL, 'vorlagen-beispiele'), beispielProduktion: name === 'Regie', einstellungenDatei: path.join(ordner, `${name}.json`), port: p, host: '127.0.0.1', version: 'test', pcName: name })
		return (kerne[name] = k)
	}
	const regie = (await starte('Regie')).port
	const ersatz = (await starte('Ersatz')).port
	t.after(async () => {
		await instanz.configUpdateAndLabel('grafik', { host: '127.0.0.1', port: String(port) }, {})
		await warte(() => c.variablen.verbunden === 'ja' && c.status.at(-1)[0] === 'ok', 'zurück beim ersten Grafiktool')
		for (const k of Object.values(kerne)) await k.stoppen()
	})
	const frage = async (p, pfad, methode = 'GET', koerper) => (await fetch(`http://127.0.0.1:${p}/api/${pfad}`, { method: methode, body: koerper && JSON.stringify(koerper) })).json()
	const config = { host: '127.0.0.1', port: String(regie) }
	await instanz.configUpdateAndLabel('grafik', config, {})
	await warte(() => c.variablen.notfall === 'Kein Notfall-PC', 'verbunden')
	const { id } = await frage(regie, 'eintraege', 'POST', { vorlage: 'bauchbinde', daten: { name: 'Läuft' } })

	await frage(ersatz, 'notfall', 'PUT', { adresse: `127.0.0.1:${regie}` })
	await warte(() => c.variablen.notfall === 'Notfall-PC bereit', 'Notfall-PC bereit')
	assert.equal(c.gemerkt?.notfall, `127.0.0.1:${ersatz}`, 'das Modul merkt sich die Adresse')
	const leuchtet = await beobachte(`grafik-${id}`)
	await druecke(`grafik-${id}`)
	await warte(() => leuchtet() === true, 'auf Sendung')
	await druecke('notfall')
	assert.match(c.variablen.letzter_fehler, /Haupt-PC sendet/, 'im laufenden Betrieb reißt niemand aus Versehen die Sendung um')

	await kerne.Regie.stoppen()
	await warte(() => c.variablen.notfall === 'Übernehmen', 'am Notfall-PC')
	assert.equal(leuchtet(), false, 'der Notfall-PC sendet noch nicht')
	const wartet = await beobachte('notfall')
	await warte(() => wartet() === true, 'die Taste meldet sich')
	await druecke('notfall')
	await warte(() => leuchtet() === true && c.variablen.verbunden === 'ja', 'übernommen')
	assert.match(c.status.at(-1)[1], new RegExp(String(ersatz)), 'der Status nennt den anderen PC')

	// Companion wird neu gestartet, und der frühere Haupt-PC läuft inzwischen selbst nur mit.
	await starte('Regie', regie)
	await warte(async () => (await frage(regie, 'notfall/rolle')).rolle === 'reserve', 'Regie läuft mit')
	await instanz.configUpdateAndLabel('grafik', c.gemerkt, {})
	await warte(() => c.status.at(-1)[1]?.includes(String(ersatz)) && leuchtet() === true, 'gleich beim PC, der sendet')
	await druecke('alles-aus')
	await warte(() => leuchtet() === false, 'die Tasten wirken dort')
	assert.equal(kerne.Ersatz.sendung.stand().ebenen.length, 0)
})

test('Beschriftung: Variablen mit Ersatztext, fester Text bleibt Text', () => {
	assert.deepEqual(beschriftung('Alles aus', 'x', 'g'), { value: 'Alles aus', isExpression: false })
	assert.deepEqual(beschriftung('{grafik_1}', 'Dr. "A"', 'g'), { value: '($(g:grafik_1) ?? "Dr. \\"A\\"")', isExpression: true })
	assert.deepEqual(beschriftung('Tore {t}', 'Tore', 'g'), { value: 'concat("Tore ", ($(g:t) ?? ""))', isExpression: true })
})
