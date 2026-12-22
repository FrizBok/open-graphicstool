// Übersetzt die Beschreibung aus dem Grafiktool in Aktionen, Rückmeldungen, Variablen und Tasten für Companion.
// Hier steht absichtlich keine einzige Funktion des Grafiktools: Was es kann, sagt es selbst (docs/companion.md).

const GRUND = '#242528'
const TEXT = '#ededee'
const LEISE = '#a3a6ab'

/** "#rrggbb" als Zahl, so wie Companion Farben erwartet. */
export const farbe = (hex) => Number.parseInt(String(hex).slice(1), 16) || 0

const objekt = (paare) => Object.fromEntries(paare)

function option(o, alle) {
	const feld = {
		id: o.id,
		label: o.label,
		...(o.hilfe ? { description: o.hilfe } : {}),
		// Companion kann nur Felder abfragen, die keine eigenen Ausdrücke erlauben.
		...(alle.some((x) => x.wenn?.option === o.id) ? { disableAutoExpression: true } : {}),
		...(o.wenn ? { isVisibleExpression: o.wenn.werte.map((w) => `$(options:${o.wenn.option}) == ${JSON.stringify(w)}`).join(' || ') } : {}),
	}
	switch (o.typ) {
		case 'auswahl':
			return {
				...feld,
				type: 'dropdown',
				choices: (o.optionen ?? []).map((x) => ({ id: x.wert, label: x.label })),
				default: o.standard,
				minChoicesForSearch: 8,
				// Eine Taste behält ihre Grafik, auch wenn gerade eine andere Produktion gewählt ist.
				allowCustom: true,
				allowInvalidValues: true,
			}
		case 'zahl':
			return { ...feld, type: 'number', default: o.standard, min: o.min ?? -1e9, max: o.max ?? 1e9 }
		case 'schalter':
			return { ...feld, type: 'checkbox', default: o.standard }
		default:
			// Auch für Arten, die erst ein neueres Grafiktool kennt.
			return { ...feld, type: 'textinput', default: String(o.standard ?? ''), useVariables: true }
	}
}
const optionen = (b) => b.optionen.map((o) => option(o, b.optionen))
const werteAus = (b, eingestellt) => objekt(b.optionen.map((o) => [o.id, eingestellt[o.id] ?? o.standard]))

export function aktionen(beschreibung, sende) {
	return objekt(
		beschreibung.befehle.map((b) => [
			b.id,
			{
				name: b.name,
				...(b.hilfe ? { description: b.hilfe } : {}),
				options: optionen(b),
				callback: (a) => sende(b.id, werteAus(b, a.options)),
			},
		])
	)
}

const stil = (a) => ({ ...(a.grund ? { bgcolor: farbe(a.grund) } : {}), ...(a.text ? { color: farbe(a.text) } : {}) })
/** Knöpfe ohne Ebenen haben keinen Rand, dort wird aus einem reinen Rand ein hellerer Grund. */
const einfacherStil = (a) => (a.grund ? stil(a) : { bgcolor: farbe('#4a4d53') })

/** @param {() => Set<string>} an  was gerade zutrifft */
export function rueckmeldungen(beschreibung, an) {
	return objekt(
		beschreibung.rueckmeldungen.map((r) => [
			r.id,
			{
				type: 'boolean',
				name: r.name,
				...(r.hilfe ? { description: r.hilfe } : {}),
				defaultStyle: einfacherStil(r.aussehen),
				options: optionen(r),
				callback: (f) => an().has([r.id, ...Object.values(werteAus(r, f.options))].join(':')),
			},
		])
	)
}

/** Kommen vom Modul selbst, damit sie auch ohne Verbindung stimmen. */
export const EIGENE_VARIABLEN = {
	verbunden: { name: 'Verbindung zum Grafiktool („ja“ oder „nein“)' },
	letzter_fehler: { name: 'Warum der letzte Tastendruck nicht geklappt hat (leer, wenn alles gut war)' },
}
export const variablen = (beschreibung) => ({ ...objekt(beschreibung.variablen.map((v) => [v.id, { name: v.name }])), ...EIGENE_VARIABLEN })

/**
 * "{weiter}" wird zur Companion-Variable. Kennt das Grafiktool die Variable gerade nicht, etwa weil eine andere Produktion
 * gewählt ist, steht der Ersatztext auf der Taste statt "$NA".
 */
export function beschriftung(text, ersatz, label) {
	if (!/\{\w+\}/.test(text)) return { value: text, isExpression: false }
	const teile = text
		.split(/(\{\w+\})/)
		.filter(Boolean)
		.map((t) => (/^\{\w+\}$/.test(t) ? `($(${label}:${t.slice(1, -1)}) ?? ${JSON.stringify(text === t ? ersatz : '')})` : JSON.stringify(t)))
	return { value: teile.length === 1 ? teile[0] : `concat(${teile.join(', ')})`, isExpression: true }
}

function taste(t, symbole, label) {
	const aufrufe = (liste) => (liste ?? []).map((a) => ({ actionId: a.befehl, options: a.werte }))
	const schritt = {
		down: aufrufe(t.druecken),
		up: [],
		...(t.links ? { rotate_left: aufrufe(t.links) } : {}),
		...(t.rechts ? { rotate_right: aufrufe(t.rechts) } : {}),
	}
	const bild = t.symbol ? symbole[t.symbol] : undefined
	const kopf = t.kopf ?? ''
	const oben = Boolean(bild || kopf)
	const ebenen = {
		type: 'layered',
		name: t.name,
		canvas: { decoration: 'none' },
		elements: [
			{ id: 'grund', name: 'Hintergrund', type: 'box', x: 0, y: 0, width: 100, height: 100, color: farbe(GRUND), borderWidth: 6, borderColor: farbe(GRUND), borderPosition: 'inside' },
			...(bild ? [{ id: 'symbol', name: 'Symbol', type: 'image', x: 30, y: 8, width: 40, height: 32, base64Image: `data:image/png;base64,${bild}`, halign: 'center', valign: 'center', fillMode: 'fit' }] : []),
			...(kopf && !bild ? [{ id: 'kopf', name: 'Kopfzeile', type: 'text', x: 8, y: 8, width: 84, height: 26, text: kopf, fontsize: 80, fontsizeAllowShrink: true, color: farbe(LEISE), halign: 'center', valign: 'center' }] : []),
			{ id: 'text', name: 'Beschriftung', type: 'text', x: 7, y: oben ? 40 : 8, width: 86, height: oben ? 54 : 84, text: beschriftung(t.text, t.ersatz, label), fontsize: oben ? 40 : 28, fontsizeAllowShrink: true, weight: 'bold', color: farbe(TEXT), halign: 'center', valign: 'center' },
		],
		steps: [schritt],
		feedbacks: t.leuchtet.map((l) => ({
			feedbackId: l.rueckmeldung,
			options: l.werte,
			styleOverrides: [
				...(l.aussehen.grund ? [{ elementId: 'grund', elementProperty: 'color', override: farbe(l.aussehen.grund) }] : []),
				...(l.aussehen.rand ? [{ elementId: 'grund', elementProperty: 'borderColor', override: farbe(l.aussehen.rand) }] : []),
				...(l.aussehen.text ? ['text', ...(kopf && !bild ? ['kopf'] : [])].map((id) => ({ elementId: id, elementProperty: 'color', override: farbe(l.aussehen.text) })) : []),
			],
		})),
	}
	return ebenen
}

export function tasten(beschreibung, label) {
	const definitionen = objekt(beschreibung.tasten.map((t) => [t.id, taste(t, beschreibung.symbole ?? {}, label)]))
	const struktur = beschreibung.gruppen.flatMap((g) => {
		const drin = beschreibung.tasten.filter((t) => t.gruppe === g.id)
		if (!drin.length) return []
		const unter = Map.groupBy(drin, (t) => t.untergruppe)
		const abschnitt = { id: g.id, name: g.name, ...(g.hilfe ? { description: g.hilfe } : {}) }
		if (unter.size === 1 && unter.has('')) return [{ ...abschnitt, definitions: drin.map((t) => t.id) }]
		return [{ ...abschnitt, definitions: [...unter].map(([name, liste]) => ({ id: `${g.id}-${name}`, type: 'simple', name, presets: liste.map((t) => t.id) })) }]
	})
	return { struktur, definitionen }
}
