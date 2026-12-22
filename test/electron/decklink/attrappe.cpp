// Eine nachgebaute DeckLink Duo 2 für die Tests, ohne Karte und ohne Treiber. Sie gibt die eingereihten Bilder im echten
// Takt aus und schreibt zu jedem eine Zeile JSON in die Datei ATTRAPPE_PROTOKOLL. Solange es die Datei ATTRAPPE_BELEGT gibt,
// benutzt angeblich ein anderes Programm die Karte.
//
//   Ausgang 101  "DeckLink Duo (1)": SDI 1 & SDI 2, kann Bild und Maske
//   Ausgang 102  "DeckLink Duo (2)": ein einzelner Anschluss
//   Ausgang 103  "DeckLink Duo (3)": durch die Einstellung von Ausgang 1 abgeschaltet
#include "schnittstelle.h"
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <condition_variable>
#include <mutex>
#include <string>
#include <thread>

#ifdef _WIN32
#define EXPORT extern "C" __declspec(dllexport)
static bool gleich(REFIID a, const char *hex) {
  char s[40];
  snprintf(s, sizeof s, "%08lX%04X%04X", (unsigned long)a.Data1, a.Data2, a.Data3);
  for (int i = 0; i < 8; i++) snprintf(s + 16 + i * 2, 3, "%02X", a.Data4[i]);
  return !strcmp(s, hex);
}
static Text text(const char *s) {
  std::wstring w(s, s + strlen(s));
  return SysAllocString(w.c_str());
}
#else
#define EXPORT extern "C" __attribute__((visibility("default")))
static bool gleich(REFIID a, const char *hex) {
  char s[40];
  for (int i = 0; i < 16; i++) snprintf(s + i * 2, 3, "%02X", a.byte[i]);
  return !strcmp(s, hex);
}
static Text text(const char *s) { return strdup(s); }
#endif

/** Leer, wenn es die Variable nicht gibt. `getenv` sieht unter Windows nicht, was Node nach dem Start gesetzt hat. */
static std::string umgebung(const char *name) {
#ifdef _WIN32
  char s[1024];
  DWORD n = GetEnvironmentVariableA(name, s, sizeof s);
  return n && n < sizeof s ? std::string(s, n) : "";
#else
  const char *s = getenv(name);
  return s ? s : "";
#endif
}

static constexpr U32 z4(const char (&s)[5]) { return (U32)s[0] << 24 | (U32)s[1] << 16 | (U32)s[2] << 8 | (U32)s[3]; }
static std::atomic<int> objekte{0};
/** Schreibt in einem eigenen Thread. Unter Windows dauert eine Zeile manchmal über 100 ms, das hielte die Karte an. */
struct Schreiber {
  struct Zeile { std::string pfad, text; };
  std::mutex sperre;
  std::condition_variable neu, leer;
  std::deque<Zeile> zeilen;
  Schreiber() { std::thread([this] { schreibe(); }).detach(); }
  void schreibe() {
    std::unique_lock<std::mutex> l(sperre);
    for (;;) {
      neu.wait(l, [this] { return !zeilen.empty(); });
      const Zeile z = zeilen.front();
      l.unlock();
      if (FILE *f = fopen(z.pfad.c_str(), "ab")) {
        fprintf(f, "%s\n", z.text.c_str());
        fclose(f);
      }
      l.lock();
      zeilen.pop_front();
      if (zeilen.empty()) leer.notify_all();
    }
  }
};
static Schreiber &schreiber() {
  static Schreiber *s = new Schreiber();
  return *s;
}
static void protokoll(const std::string &text) {
  const std::string pfad = umgebung("ATTRAPPE_PROTOKOLL");
  if (pfad.empty()) return;
  Schreiber &s = schreiber();
  std::lock_guard<std::mutex> l(s.sperre);
  s.zeilen.push_back({pfad, text});
  s.neu.notify_one();
}
/** Wartet, bis alles in der Datei steht. */
static void protokollFertig() {
  Schreiber &s = schreiber();
  std::unique_lock<std::mutex> l(s.sperre);
  s.leer.wait(l, [&s] { return s.zeilen.empty(); });
}

template <class Basis> struct Zaehler : Basis {
  std::atomic<ULONG> verweise{1};
  Zaehler() { objekte++; }
  virtual ~Zaehler() { objekte--; }
  ULONG AUFRUF AddRef() override { return ++verweise; }
  ULONG AUFRUF Release() override {
    ULONG n = --verweise;
    if (!n) delete this;
    return n;
  }
  HRESULT AUFRUF QueryInterface(REFIID, LPVOID *ppv) override { *ppv = nullptr; return E_NOINTERFACE; }
};

struct Bild : Zaehler<IDeckLinkMutableVideoFrame_v14_2_1> {
  int breite, hoehe, zeile;
  unsigned char *daten;
  Bild(int b, int h, int z) : breite(b), hoehe(h), zeile(z), daten((unsigned char *)calloc(z, h)) {}
  ~Bild() { free(daten); }
  long AUFRUF GetWidth() override { return breite; }
  long AUFRUF GetHeight() override { return hoehe; }
  long AUFRUF GetRowBytes() override { return zeile; }
  U32 AUFRUF GetPixelFormat() override { return z4("BGRA"); }
  U32 AUFRUF GetFlags() override { return 0; }
  HRESULT AUFRUF GetBytes(void **b) override { *b = daten; return S_OK; }
  HRESULT AUFRUF GetTimecode(U32, void **) override { return E_NOTIMPL; }
  HRESULT AUFRUF GetAncillaryData(void **) override { return E_NOTIMPL; }
  HRESULT AUFRUF SetFlags(U32) override { return E_NOTIMPL; }
  HRESULT AUFRUF SetTimecode(U32, void *) override { return E_NOTIMPL; }
  HRESULT AUFRUF SetTimecodeFromComponents(U32, unsigned char, unsigned char, unsigned char, unsigned char, U32) override { return E_NOTIMPL; }
  HRESULT AUFRUF SetAncillaryData(void *) override { return E_NOTIMPL; }
  HRESULT AUFRUF SetTimecodeUserBits(U32, U32) override { return E_NOTIMPL; }
  unsigned long pruefsumme() const {
    unsigned long s = 5381;
    for (long i = 0; i < (long)zeile * hoehe; i += 997) s = s * 33 + daten[i];
    return s;
  }
  std::string farbe(int x, int y) const {
    const unsigned char *p = daten + y * zeile + x * 4;
    char s[60];
    snprintf(s, sizeof s, "[%d,%d,%d,%d]", p[0], p[1], p[2], p[3]);
    return s;
  }
};

typedef std::chrono::steady_clock Uhr;

/** Zustand eines Ausgangs, gemeinsam für alle Schnittstellen darauf. */
struct Zustand {
  const char *name;
  I64 id;
  bool keyerMoeglich, inaktiv;
  std::mutex sperre;
  bool an = false, keyerExtern = false, mitTon = false;
  std::atomic<bool> laeuft{false};
  int staerke = 0;
  U32 modus = 0;
  Uhr::time_point beginn;
  struct Eintrag { Bild *bild; double von, dauer; unsigned long summe; double vorlauf; };
  std::deque<Eintrag> schlange;
  std::thread takt;

  double jetzt() { return std::chrono::duration<double>(Uhr::now() - beginn).count(); }
  /** Schläft genau bis zu einem Zeitpunkt der Wiedergabe. */
  void schlafeBis(double zeit) {
#ifdef _WIN32
    // Gewöhnliches Schlafen dauert unter Windows bis zu 16 ms zu lange, die Karte käme aus dem Takt. Ein genauer Zeitgeber
    // nur für diesen Thread, damit die Uhr des geprüften Programms bleibt, wie sie ist.
    static thread_local HANDLE wecker = CreateWaitableTimerExW(nullptr, nullptr, 2 /* CREATE_WAITABLE_TIMER_HIGH_RESOLUTION */, TIMER_ALL_ACCESS);
    double rest = zeit - jetzt();
    if (rest <= 0) return;
    LARGE_INTEGER t;
    t.QuadPart = -(LONGLONG)(rest * 1e7);
    SetWaitableTimer(wecker, &t, 0, nullptr, nullptr, FALSE);
    WaitForSingleObject(wecker, INFINITE);
#else
    std::this_thread::sleep_until(beginn + std::chrono::duration_cast<Uhr::duration>(std::chrono::duration<double>(zeit)));
#endif
  }
  void gibAus() {
    double arbeit = 0;
    bool gehangen = false;
#ifdef _WIN32
    // Eine echte Karte hat ihre eigene Uhr und wartet nicht auf einen freien Prozessor.
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL);
#endif
    std::unique_lock<std::mutex> l(sperre);
    while (laeuft) {
      if (schlange.empty() || schlange.front().von > jetzt()) {
        double bis = jetzt() + 0.001;
        if (!schlange.empty() && schlange.front().von < bis) bis = schlange.front().von;
        l.unlock();
        schlafeBis(bis);
        l.lock();
        continue;
      }
      Eintrag e = schlange.front();
      schlange.pop_front();
      double beginnt = jetzt(), verspaetet = beginnt - e.von;
      l.unlock();
      // Hängt der ganze PC, kommt auch der Treiber nicht dran und behält alte Bilder. ATTRAPPE_HAENGT = Zeitpunkt in Sekunden.
      const std::string haengt = umgebung("ATTRAPPE_HAENGT");
      if (!haengt.empty() && !gehangen && e.von >= atof(haengt.c_str())) {
        gehangen = true;
        schlafeBis(beginnt + 0.3);
      }
      // Während das Bild auf der Leitung ist, darf das Programm es nicht verändern.
      schlafeBis(beginnt + e.dauer * 0.8);
      const double fertig = jetzt();
      const Bild &b = *e.bild;
      char m[5] = {(char)(modus >> 24), (char)(modus >> 16), (char)(modus >> 8), (char)modus, 0};
      char s[300];
      snprintf(s, sizeof s, "{\"ausgang\":%d,\"modus\":\"%s\",\"keyer\":%s,\"staerke\":%d,\"zeit\":%.4f,\"verspaetet\":%.4f,\"vorlauf\":%.4f,\"arbeit\":%.4f,\"unversehrt\":%s,\"summe\":%lu,\"farben\":[", (int)id, m, keyerExtern ? "true" : "false", staerke, e.von, verspaetet, e.vorlauf, arbeit, b.pruefsumme() == e.summe ? "true" : "false", e.summe);
      // Punkte als Anteil der Größe: auf dem Balken der Bauchbinde, freie Fläche, zwei Zeilen untereinander in der Mitte.
      protokoll(std::string(s) + b.farbe(b.breite * 300 / 1920, b.hoehe * 885 / 1080) + "," + b.farbe(b.breite * 1500 / 1920, b.hoehe * 300 / 1080) + "," + b.farbe(b.breite / 2, b.hoehe / 2) + "," + b.farbe(b.breite / 2, b.hoehe / 2 + 1) + "]}");
      e.bild->Release();
      arbeit = jetzt() - fertig;
      l.lock();
    }
  }
  void halt() {
    {
      std::lock_guard<std::mutex> l(sperre);
      laeuft = false;
    }
    if (takt.joinable()) takt.join();
    for (auto &e : schlange) e.bild->Release();
    schlange.clear();
  }
};
static Zustand ausgaenge[3] = {{"DeckLink Duo (1)", 101, true, false}, {"DeckLink Duo (2)", 102, false, false}, {"DeckLink Duo (3)", 103, false, true}};

struct Attribute : Zaehler<IDeckLinkProfileAttributes> {
  Zustand &z;
  Attribute(Zustand &z) : z(z) {}
  HRESULT AUFRUF GetFlag(U32 id, Schalter *w) override {
    if (id != z4("keye")) return E_FAIL;
    *w = z.keyerMoeglich;
    return S_OK;
  }
  HRESULT AUFRUF GetInt(U32 id, I64 *w) override {
    if (id == z4("peid")) *w = z.id;
    else if (id == z4("dupx")) *w = z.inaktiv ? z4("dxin") : z.keyerMoeglich ? z4("dxfu") : z4("dxha");
    else return E_FAIL;
    return S_OK;
  }
  HRESULT AUFRUF GetFloat(U32, double *) override { return E_FAIL; }
  HRESULT AUFRUF GetString(U32, Text *) override { return E_FAIL; }
};

struct Keyer : Zaehler<IDeckLinkKeyer> {
  Zustand &z;
  Keyer(Zustand &z) : z(z) {}
  HRESULT AUFRUF Enable(Schalter e) override {
    if (!z.keyerMoeglich || !z.an) return E_FAIL;
    z.keyerExtern = e;
    return S_OK;
  }
  HRESULT AUFRUF SetLevel(unsigned char s) override { z.staerke = s; return S_OK; }
  HRESULT AUFRUF RampUp(U32) override { return E_NOTIMPL; }
  HRESULT AUFRUF RampDown(U32) override { return E_NOTIMPL; }
  HRESULT AUFRUF Disable() override { z.keyerExtern = false; return S_OK; }
};

struct Ausgang : Zaehler<IDeckLinkOutput_v14_2_1> {
  Zustand &z;
  Ausgang(Zustand &z) : z(z) {}
  HRESULT AUFRUF DoesSupportVideoMode(U32, U32 modus, U32 pixel, U32 umwandlung, U32 schalter, U32 *, Schalter *geht) override {
    if (umwandlung != z4("none")) return E_FAIL;
    // Wie eine Karte, die 1080p60 nicht kann.
    *geht = pixel == z4("BGRA") && modus != z4("Hp60") && (!(schalter & 1) || z.keyerMoeglich);
    return S_OK;
  }
  HRESULT AUFRUF GetDisplayMode(U32, void **) override { return E_NOTIMPL; }
  HRESULT AUFRUF GetDisplayModeIterator(void **) override { return E_NOTIMPL; }
  HRESULT AUFRUF SetScreenPreviewCallback(void *) override { return E_NOTIMPL; }
  HRESULT AUFRUF EnableVideoOutput(U32 modus, U32 schalter) override {
    const std::string belegt = umgebung("ATTRAPPE_BELEGT");
    if (FILE *f = belegt.empty() ? nullptr : fopen(belegt.c_str(), "r")) {
      fclose(f);
      return E_ACCESSDENIED;
    }
    if (z.an) return E_ACCESSDENIED;
    if (schalter) return E_FAIL;
    z.an = true;
    z.modus = modus;
    return S_OK;
  }
  HRESULT AUFRUF DisableVideoOutput() override {
    z.halt();
    z.an = false;
    protokoll("{\"aus\":" + std::to_string(z.id) + "}");
    protokollFertig();
    return S_OK;
  }
  HRESULT AUFRUF SetVideoOutputFrameMemoryAllocator(void *) override { return E_NOTIMPL; }
  HRESULT AUFRUF CreateVideoFrame(I32 b, I32 h, I32 zeile, U32 pixel, U32, IDeckLinkMutableVideoFrame_v14_2_1 **bild) override {
    if (pixel != z4("BGRA") || zeile < b * 4) return E_FAIL;
    *bild = new Bild(b, h, zeile);
    return S_OK;
  }
  HRESULT AUFRUF CreateAncillaryData(U32, void **) override { return E_NOTIMPL; }
  HRESULT AUFRUF DisplayVideoFrameSync(IDeckLinkVideoFrame_v14_2_1 *) override { return E_NOTIMPL; }
  HRESULT AUFRUF ScheduleVideoFrame(IDeckLinkVideoFrame_v14_2_1 *bild, I64 zeit, I64 dauer, I64 skala) override {
    if (!z.an) return E_ACCESSDENIED;
    Bild *b = static_cast<Bild *>(bild);
    b->AddRef();
    std::lock_guard<std::mutex> l(z.sperre);
    const double von = (double)zeit / skala;
    z.schlange.push_back({b, von, (double)dauer / skala, b->pruefsumme(), z.laeuft ? von - z.jetzt() : 1});
    return S_OK;
  }
  HRESULT AUFRUF SetScheduledFrameCompletionCallback(void *) override { return E_NOTIMPL; }
  HRESULT AUFRUF GetBufferedVideoFrameCount(U32 *n) override {
    std::lock_guard<std::mutex> l(z.sperre);
    *n = (U32)z.schlange.size();
    return S_OK;
  }
  HRESULT AUFRUF EnableAudioOutput(U32 rate, U32 art, U32 kanaele, U32 strom) override {
    if (!z.an) return E_ACCESSDENIED;
    if (rate != 48000 || art != 32 || kanaele != 2 || strom != 2) return E_FAIL;
    z.mitTon = true;
    return S_OK;
  }
  HRESULT AUFRUF DisableAudioOutput() override { z.mitTon = false; return S_OK; }
  HRESULT AUFRUF WriteAudioSamplesSync(void *, U32, U32 *) override { return E_NOTIMPL; }
  HRESULT AUFRUF BeginAudioPreroll() override { return E_NOTIMPL; }
  HRESULT AUFRUF EndAudioPreroll() override { return E_NOTIMPL; }
  HRESULT AUFRUF ScheduleAudioSamples(void *daten, U32 anzahl, I64 zeit, I64 skala, U32 *geschrieben) override {
    if (!z.mitTon) return E_ACCESSDENIED;
    const I32 *w = static_cast<const I32 *>(daten);
    double spitze[2] = {0, 0};
    // Ab dem wievielten Wert es links laut ist, und bis zu welchem.
    int ab = -1, bis = -1;
    for (U32 i = 0; i < anzahl * 2; i++) {
      const double s = std::abs(w[i] / 2147483647.0);
      if (s > spitze[i % 2]) spitze[i % 2] = s;
      if (i % 2 == 0 && s > 0.1) {
        if (ab < 0) ab = i / 2;
        bis = i / 2;
      }
    }
    char s[200];
    snprintf(s, sizeof s, "{\"ton\":%.6f,\"anzahl\":%u,\"links\":%.3f,\"rechts\":%.3f,\"ab\":%d,\"bis\":%d}", (double)zeit / skala, anzahl, spitze[0], spitze[1], ab, bis);
    protokoll(s);
    if (geschrieben) *geschrieben = anzahl;
    return S_OK;
  }
  HRESULT AUFRUF GetBufferedAudioSampleFrameCount(U32 *) override { return E_NOTIMPL; }
  HRESULT AUFRUF FlushBufferedAudioSamples() override { return E_NOTIMPL; }
  HRESULT AUFRUF SetAudioCallback(void *) override { return E_NOTIMPL; }
  HRESULT AUFRUF StartScheduledPlayback(I64 zeit, I64, double tempo) override {
    if (!z.an || z.laeuft || zeit != 0 || tempo != 1.0) return E_FAIL;
    z.laeuft = true;
    z.beginn = Uhr::now();
    z.takt = std::thread([this] { z.gibAus(); });
    return S_OK;
  }
  HRESULT AUFRUF StopScheduledPlayback(I64, I64 *, I64) override { z.halt(); return S_OK; }
  HRESULT AUFRUF IsScheduledPlaybackRunning(Schalter *) override { return E_NOTIMPL; }
  HRESULT AUFRUF GetScheduledStreamTime(I64 skala, I64 *zeit, double *tempo) override {
    *zeit = (I64)(z.jetzt() * skala);
    *tempo = 1;
    return S_OK;
  }
  HRESULT AUFRUF GetReferenceStatus(U32 *) override { return E_NOTIMPL; }
  HRESULT AUFRUF GetHardwareReferenceClock(I64, I64 *, I64 *, I64 *) override { return E_NOTIMPL; }
  HRESULT AUFRUF GetFrameCompletionReferenceTimestamp(IDeckLinkVideoFrame_v14_2_1 *, I64, I64 *) override { return E_NOTIMPL; }
};

struct Geraet : Zaehler<IDeckLink> {
  Zustand &z;
  Geraet(Zustand &z) : z(z) {}
  HRESULT AUFRUF GetModelName(Text *n) override { *n = text("DeckLink Duo"); return S_OK; }
  HRESULT AUFRUF GetDisplayName(Text *n) override { *n = text(z.name); return S_OK; }
  HRESULT AUFRUF QueryInterface(REFIID iid, LPVOID *ppv) override {
    *ppv = gleich(iid, "17D4BF8E4911473A80A0731CF6FF345B") ? (LPVOID) static_cast<IDeckLinkProfileAttributes *>(new Attribute(z))
           : gleich(iid, "BE2D9020461E442F84B7E949CB953B9D") ? (LPVOID) static_cast<IDeckLinkOutput_v14_2_1 *>(new Ausgang(z))
           : gleich(iid, "89AFCAF565F8421E98F796FE5F5BFBA3") ? (LPVOID) static_cast<IDeckLinkKeyer *>(new Keyer(z))
                                                             : nullptr;
    return *ppv ? S_OK : E_NOINTERFACE;
  }
};

struct Iterator : Zaehler<IDeckLinkIterator> {
  int nr = 0;
  HRESULT AUFRUF Next(IDeckLink **g) override {
    *g = nr < 3 ? new Geraet(ausgaenge[nr]) : nullptr;
    return nr++ < 3 ? S_OK : S_FALSE;
  }
};

EXPORT IDeckLinkIterator *CreateDeckLinkIteratorInstance_0004() { return new Iterator(); }
/** Wie viele Objekte noch leben. Nach dem Aufräumen muss es 0 sein. */
EXPORT int attrappe_objekte() { return objekte; }
