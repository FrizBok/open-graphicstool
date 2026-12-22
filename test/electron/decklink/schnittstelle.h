// Der Teil der DeckLink-Schnittstelle, den das Grafiktool benutzt, für die nachgebaute Karte (attrappe.cpp).
// Reihenfolge und Typen der Funktionen wie im DeckLink-SDK 14.4 (IDeckLinkOutput und Bild in der Fassung v14_2_1).
#pragma once
#include <cstdint>
#ifdef _WIN32
#include <windows.h>
#include <unknwn.h>
#include <oleauto.h>
#define AUFRUF STDMETHODCALLTYPE
typedef BSTR Text;
typedef BOOL Schalter;
typedef unsigned int U32;
typedef int I32;
typedef LONGLONG I64;
#else
#define AUFRUF
typedef const char *Text;
typedef bool Schalter;
typedef uint32_t U32;
typedef int32_t I32;
typedef int64_t I64;
typedef int HRESULT;
typedef unsigned long ULONG;
typedef void *LPVOID;
struct REFIID { unsigned char byte[16]; };
struct IUnknown {
  virtual HRESULT QueryInterface(REFIID iid, LPVOID *ppv) = 0;
  virtual ULONG AddRef() = 0;
  virtual ULONG Release() = 0;
};
#define S_OK 0
#define S_FALSE 1
#define E_NOTIMPL ((HRESULT)0x80000001)
#define E_NOINTERFACE ((HRESULT)0x80000004)
#define E_FAIL ((HRESULT)0x80000008)
#define E_ACCESSDENIED ((HRESULT)0x80000009)
#endif

struct IDeckLink : IUnknown {
  virtual HRESULT AUFRUF GetModelName(Text *name) = 0;
  virtual HRESULT AUFRUF GetDisplayName(Text *name) = 0;
};
struct IDeckLinkIterator : IUnknown {
  virtual HRESULT AUFRUF Next(IDeckLink **geraet) = 0;
};
struct IDeckLinkProfileAttributes : IUnknown {
  virtual HRESULT AUFRUF GetFlag(U32 id, Schalter *wert) = 0;
  virtual HRESULT AUFRUF GetInt(U32 id, I64 *wert) = 0;
  virtual HRESULT AUFRUF GetFloat(U32 id, double *wert) = 0;
  virtual HRESULT AUFRUF GetString(U32 id, Text *wert) = 0;
};
struct IDeckLinkKeyer : IUnknown {
  virtual HRESULT AUFRUF Enable(Schalter extern_) = 0;
  virtual HRESULT AUFRUF SetLevel(unsigned char staerke) = 0;
  virtual HRESULT AUFRUF RampUp(U32 bilder) = 0;
  virtual HRESULT AUFRUF RampDown(U32 bilder) = 0;
  virtual HRESULT AUFRUF Disable() = 0;
};
struct IDeckLinkVideoFrame_v14_2_1 : IUnknown {
  virtual long AUFRUF GetWidth() = 0;
  virtual long AUFRUF GetHeight() = 0;
  virtual long AUFRUF GetRowBytes() = 0;
  virtual U32 AUFRUF GetPixelFormat() = 0;
  virtual U32 AUFRUF GetFlags() = 0;
  virtual HRESULT AUFRUF GetBytes(void **bytes) = 0;
  virtual HRESULT AUFRUF GetTimecode(U32 format, void **timecode) = 0;
  virtual HRESULT AUFRUF GetAncillaryData(void **daten) = 0;
};
struct IDeckLinkMutableVideoFrame_v14_2_1 : IDeckLinkVideoFrame_v14_2_1 {
  virtual HRESULT AUFRUF SetFlags(U32) = 0;
  virtual HRESULT AUFRUF SetTimecode(U32, void *) = 0;
  virtual HRESULT AUFRUF SetTimecodeFromComponents(U32, unsigned char, unsigned char, unsigned char, unsigned char, U32) = 0;
  virtual HRESULT AUFRUF SetAncillaryData(void *) = 0;
  virtual HRESULT AUFRUF SetTimecodeUserBits(U32, U32) = 0;
};
struct IDeckLinkOutput_v14_2_1 : IUnknown {
  virtual HRESULT AUFRUF DoesSupportVideoMode(U32 anschluss, U32 modus, U32 pixel, U32 umwandlung, U32 schalter, U32 *wirklich, Schalter *geht) = 0;
  virtual HRESULT AUFRUF GetDisplayMode(U32, void **) = 0;
  virtual HRESULT AUFRUF GetDisplayModeIterator(void **) = 0;
  virtual HRESULT AUFRUF SetScreenPreviewCallback(void *) = 0;
  virtual HRESULT AUFRUF EnableVideoOutput(U32 modus, U32 schalter) = 0;
  virtual HRESULT AUFRUF DisableVideoOutput() = 0;
  virtual HRESULT AUFRUF SetVideoOutputFrameMemoryAllocator(void *) = 0;
  virtual HRESULT AUFRUF CreateVideoFrame(I32 breite, I32 hoehe, I32 zeile, U32 pixel, U32 schalter, IDeckLinkMutableVideoFrame_v14_2_1 **bild) = 0;
  virtual HRESULT AUFRUF CreateAncillaryData(U32, void **) = 0;
  virtual HRESULT AUFRUF DisplayVideoFrameSync(IDeckLinkVideoFrame_v14_2_1 *) = 0;
  virtual HRESULT AUFRUF ScheduleVideoFrame(IDeckLinkVideoFrame_v14_2_1 *bild, I64 zeit, I64 dauer, I64 skala) = 0;
  virtual HRESULT AUFRUF SetScheduledFrameCompletionCallback(void *) = 0;
  virtual HRESULT AUFRUF GetBufferedVideoFrameCount(U32 *anzahl) = 0;
  virtual HRESULT AUFRUF EnableAudioOutput(U32, U32, U32, U32) = 0;
  virtual HRESULT AUFRUF DisableAudioOutput() = 0;
  virtual HRESULT AUFRUF WriteAudioSamplesSync(void *, U32, U32 *) = 0;
  virtual HRESULT AUFRUF BeginAudioPreroll() = 0;
  virtual HRESULT AUFRUF EndAudioPreroll() = 0;
  virtual HRESULT AUFRUF ScheduleAudioSamples(void *, U32, I64, I64, U32 *) = 0;
  virtual HRESULT AUFRUF GetBufferedAudioSampleFrameCount(U32 *) = 0;
  virtual HRESULT AUFRUF FlushBufferedAudioSamples() = 0;
  virtual HRESULT AUFRUF SetAudioCallback(void *) = 0;
  virtual HRESULT AUFRUF StartScheduledPlayback(I64 zeit, I64 skala, double tempo) = 0;
  virtual HRESULT AUFRUF StopScheduledPlayback(I64 zeit, I64 *wirklich, I64 skala) = 0;
  virtual HRESULT AUFRUF IsScheduledPlaybackRunning(Schalter *) = 0;
  virtual HRESULT AUFRUF GetScheduledStreamTime(I64 skala, I64 *zeit, double *tempo) = 0;
  virtual HRESULT AUFRUF GetReferenceStatus(U32 *) = 0;
  virtual HRESULT AUFRUF GetHardwareReferenceClock(I64, I64 *, I64 *, I64 *) = 0;
  virtual HRESULT AUFRUF GetFrameCompletionReferenceTimestamp(IDeckLinkVideoFrame_v14_2_1 *, I64, I64 *) = 0;
};
