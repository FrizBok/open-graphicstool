// Läuft im unsichtbaren Fenster für NDI und SDI vor der Ausgabeseite und gibt ihr genau eine Funktion: Ton ans Programm geben.

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('gibTon', (links: Float32Array, rechts: Float32Array) => ipcRenderer.send('ton', links, rechts));
