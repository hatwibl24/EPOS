import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Camera, CheckCircle2, Flashlight, ImagePlus, Keyboard, ScanBarcode, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  isOpen: boolean;
  title?: string;
  subtitle?: string;
  continuous?: boolean;
  cameraEnabled?: boolean;
  readerEnabled?: boolean;
  initialMode?: 'camera' | 'reader';
  onDetected: (code: string) => void;
  onClose: () => void;
}

interface NativeBarcodeDetector {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

type NativeBarcodeDetectorCtor = {
  new (opts?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

const DESIRED_BARCODE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
  'data_matrix',
];

function cleanScannedBarcode(raw: string): string {
  return raw.replace(/[\x00-\x1F\x7F]+/g, '').trim();
}

export function playBarcodeBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1046;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 250);
  } catch {
    // Ignore audio context restriction errors
  }
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  isOpen,
  title = 'Scan Barcode',
  subtitle = 'Use your camera or a USB / Bluetooth barcode reader',
  continuous = false,
  cameraEnabled = true,
  readerEnabled = true,
  initialMode,
  onDetected,
  onClose,
}) => {
  const defaultMode: 'camera' | 'reader' =
    initialMode === 'reader' && readerEnabled
      ? 'reader'
      : initialMode === 'camera' && cameraEnabled
      ? 'camera'
      : cameraEnabled
      ? 'camera'
      : 'reader';

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null);
  const rafRef = useRef<number | null>(null);
  const readerInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const wedgeBufferRef = useRef<{
    chars: string;
    lastTime: number;
    timer: number | null;
  }>({ chars: '', lastTime: 0, timer: null });
  const lastScanRef = useRef<{ code: string; time: number }>({
    code: '',
    time: 0,
  });
  const onDetectedRef = useRef(onDetected);
  const onCloseRef = useRef(onClose);
  onDetectedRef.current = onDetected;
  onCloseRef.current = onClose;

  const [scanMode, setScanMode] = useState<'camera' | 'reader'>(defaultMode);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [lastScannedBanner, setLastScannedBanner] = useState<string | null>(
    null
  );
  const [scanCount, setScanCount] = useState(0);

  const stopAllCameraStreams = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (zxingControlsRef.current) {
      try {
        zxingControlsRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      zxingControlsRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const emitBarcode = useCallback(
    (rawCode: string) => {
      const code = cleanScannedBarcode(rawCode);
      if (!code) return;
      const now = Date.now();
      if (
        lastScanRef.current.code === code &&
        now - lastScanRef.current.time < 1200
      ) {
        return;
      }
      lastScanRef.current = { code, time: now };
      playBarcodeBeep();
      try {
        navigator.vibrate?.(60);
      } catch {
        // Ignore vibrate failure
      }
      setLastScannedBanner(code);
      setScanCount((c) => c + 1);
      onDetectedRef.current(code);
      if (!continuous) {
        stopAllCameraStreams();
        onCloseRef.current();
      }
    },
    [continuous, stopAllCameraStreams]
  );

  // Reset modal state whenever opened/closed
  useEffect(() => {
    if (isOpen) {
      lastScanRef.current = { code: '', time: 0 };
      setScanMode(
        initialMode === 'reader' && readerEnabled
          ? 'reader'
          : initialMode === 'camera' && cameraEnabled
          ? 'camera'
          : cameraEnabled
          ? 'camera'
          : 'reader'
      );
      setManualCode('');
      setCameraError(null);
      setLastScannedBanner(null);
      setScanCount(0);
    } else {
      stopAllCameraStreams();
      setCameraError(null);
      setTorchOn(false);
      setTorchSupported(false);
      setLastScannedBanner(null);
      setScanCount(0);
      setManualCode('');
    }
  }, [isOpen, cameraEnabled, readerEnabled, initialMode, stopAllCameraStreams]);

  // Camera stream & multi-format decoder
  useEffect(() => {
    if (!isOpen || scanMode !== 'camera' || !cameraEnabled) {
      stopAllCameraStreams();
      return;
    }

    let cancelled = false;

    const startScanner = async () => {
      setCameraError(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'Camera access requires a secure browser context with a connected camera. Upload a barcode photo, switch to Barcode Reader, or type below.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];
        const caps = videoTrack?.getCapabilities?.() as
          | { torch?: boolean }
          | undefined;
        setTorchSupported(Boolean(caps?.torch));

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const BarcodeDetectorGlobal = (
          window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
        ).BarcodeDetector;

        let nativeDetector: NativeBarcodeDetector | null = null;
        if (BarcodeDetectorGlobal) {
          try {
            const supported = BarcodeDetectorGlobal.getSupportedFormats
              ? await BarcodeDetectorGlobal.getSupportedFormats()
              : DESIRED_BARCODE_FORMATS;
            const validFormats = DESIRED_BARCODE_FORMATS.filter((f) =>
              supported.includes(f)
            );
            if (validFormats.includes('ean_13') && validFormats.length > 0) {
              nativeDetector = new BarcodeDetectorGlobal({
                formats: validFormats,
              });
            }
          } catch {
            nativeDetector = null;
          }
        }

        if (nativeDetector) {
          const detector = nativeDetector;
          const tick = async () => {
            if (cancelled) return;
            const video = videoRef.current;
            if (video && video.readyState >= 2) {
              try {
                const hits = await detector.detect(video);
                const val = hits[0]?.rawValue;
                if (val) {
                  emitBarcode(val);
                }
              } catch {
                // Continue polling on transient frame decode error
              }
            }
            if (!cancelled) {
              rafRef.current = requestAnimationFrame(() => {
                void tick();
              });
            }
          };

          rafRef.current = requestAnimationFrame(() => {
            void tick();
          });
        } else if (videoRef.current) {
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromStream(
            stream,
            videoRef.current,
            (result) => {
              if (cancelled || !result) return;
              emitBarcode(result.getText());
            }
          );
          if (cancelled) {
            controls.stop();
          } else {
            zxingControlsRef.current = controls;
          }
        }
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was denied. Allow camera access, upload a photo, or use a USB/Bluetooth barcode reader.'
          );
        } else {
          setCameraError(
            'No usable camera found on this device. Switch to Barcode Reader or enter the barcode below.'
          );
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopAllCameraStreams();
    };
  }, [isOpen, scanMode, cameraEnabled, emitBarcode, stopAllCameraStreams]);

  // USB / Bluetooth HID barcode reader wedge listener while modal is open
  useEffect(() => {
    if (!isOpen || !readerEnabled) return;

    if (scanMode === 'reader') {
      const t = window.setTimeout(() => readerInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [isOpen, scanMode, readerEnabled]);

  useEffect(() => {
    if (!isOpen || !readerEnabled) return;

    const clearWedgeTimer = () => {
      if (wedgeBufferRef.current.timer !== null) {
        window.clearTimeout(wedgeBufferRef.current.timer);
        wedgeBufferRef.current.timer = null;
      }
    };

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const activeEl = document.activeElement;
      const isTextField =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        activeEl instanceof HTMLSelectElement;

      if (isTextField) {
        return;
      }

      const now = Date.now();
      const buf = wedgeBufferRef.current;

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (buf.chars.length >= 4 && now - buf.lastTime <= 140) {
          e.preventDefault();
          e.stopPropagation();
          const scanned = buf.chars;
          buf.chars = '';
          clearWedgeTimer();
          emitBarcode(scanned);
        } else {
          buf.chars = '';
          clearWedgeTimer();
        }
        return;
      }

      if (e.key.length === 1) {
        if (now - buf.lastTime > 90) {
          buf.chars = e.key;
        } else {
          buf.chars += e.key;
        }
        buf.lastTime = now;
        clearWedgeTimer();
        buf.timer = window.setTimeout(() => {
          buf.chars = '';
          buf.timer = null;
        }, 160);
      }
    };

    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => {
      clearWedgeTimer();
      window.removeEventListener('keydown', handleWindowKeyDown, true);
    };
  }, [isOpen, readerEnabled, emitBarcode]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handlePhotoScan = async (file: File | null | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    setCameraError(null);
    const objectUrl = URL.createObjectURL(file);
    try {
      const BarcodeDetectorGlobal = (
        window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
      ).BarcodeDetector;

      if (BarcodeDetectorGlobal && typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(file);
          const supported = BarcodeDetectorGlobal.getSupportedFormats
            ? await BarcodeDetectorGlobal.getSupportedFormats()
            : DESIRED_BARCODE_FORMATS;
          const validFormats = DESIRED_BARCODE_FORMATS.filter((f) =>
            supported.includes(f)
          );
          if (validFormats.length > 0) {
            const detector = new BarcodeDetectorGlobal({
              formats: validFormats,
            });
            const hits = await detector.detect(bitmap);
            if (hits[0]?.rawValue) {
              emitBarcode(hits[0].rawValue);
              return;
            }
          }
        } catch {
          // Fall back to ZXing image decode
        }
      }

      const reader = new BrowserMultiFormatReader();
      const result = await reader.decodeFromImageUrl(objectUrl);
      if (result?.getText()) {
        emitBarcode(result.getText());
        return;
      }
      setCameraError(
        'Could not detect a barcode in that photo. Ensure the barcode bars are clear and well-lit.'
      );
    } catch {
      setCameraError(
        'No readable barcode found in that photo. Try closer framing or enter the code manually.'
      );
    } finally {
      URL.revokeObjectURL(objectUrl);
      setPhotoBusy(false);
      if (photoInputRef.current) {
        photoInputRef.current.value = '';
      }
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cleanScannedBarcode(manualCode);
    if (!trimmed) return;
    emitBarcode(trimmed);
    setManualCode('');
  };

  const handleBarcodeInputKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (e.key === 'Tab') {
      const trimmed = cleanScannedBarcode(manualCode);
      if (trimmed.length >= 4) {
        e.preventDefault();
        emitBarcode(trimmed);
        setManualCode('');
      }
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xl p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-scanner-title"
    >
      <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {scanMode === 'reader' ? (
              <ScanBarcode className="h-4 w-4 text-[#0A84FF] shrink-0" />
            ) : (
              <Camera className="h-4 w-4 text-[#0A84FF] shrink-0" />
            )}
            <div className="min-w-0">
              <h2
                id="barcode-scanner-title"
                className="text-sm font-semibold text-white truncate"
              >
                {title}
              </h2>
              <p className="text-[11px] text-[#86868B] truncate">{subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {scanMode === 'camera' && torchSupported && !cameraError && (
              <button
                type="button"
                onClick={handleToggleTorch}
                aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                className={`rounded-full p-1.5 border transition-colors ${
                  torchOn
                    ? 'bg-[#FF9F0A]/20 border-[#FF9F0A] text-[#FF9F0A]'
                    : 'border-white/[0.12] text-[#A1A1A6] hover:text-white'
                }`}
              >
                <Flashlight className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopAllCameraStreams();
                onClose();
              }}
              aria-label="Close barcode scanner"
              className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {cameraEnabled && readerEnabled && (
            <div
              role="tablist"
              aria-label="Scanner input mode"
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black/50 border border-white/[0.08]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={scanMode === 'camera'}
                onClick={() => setScanMode('camera')}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  scanMode === 'camera'
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                Camera
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scanMode === 'reader'}
                onClick={() => setScanMode('reader')}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  scanMode === 'reader'
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                <ScanBarcode className="h-3.5 w-3.5" />
                Barcode Reader
              </button>
            </div>
          )}

          {scanMode === 'camera' && cameraEnabled ? (
            <div className="space-y-3">
              {cameraError ? (
                <div className="rounded-2xl border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 p-4 text-xs text-[#F5F5F7] space-y-1">
                  <p className="font-semibold text-[#FF9F0A]">Camera unavailable</p>
                  <p className="text-[#A1A1A6] leading-relaxed">{cameraError}</p>
                </div>
              ) : (
                <div className="relative rounded-2xl overflow-hidden bg-black border border-white/[0.1] aspect-[4/3]">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full h-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-3/4 h-28 rounded-xl border-2 border-[#0A84FF]/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                  </div>
                  {continuous && scanCount > 0 && (
                    <div className="absolute bottom-2.5 left-2.5 right-2.5 rounded-xl bg-black/80 backdrop-blur px-3 py-1.5 flex items-center justify-between text-xs">
                      <span className="text-[#30D158] font-medium truncate">
                        Scanned: {lastScannedBanner}
                      </span>
                      <span className="font-mono text-white shrink-0 ml-2">
                        {scanCount} {scanCount === 1 ? 'scan' : 'scans'}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => void handlePhotoScan(e.target.files?.[0])}
                  className="sr-only"
                  aria-label="Scan barcode from photo"
                />
                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={() => photoInputRef.current?.click()}
                  className="w-full min-h-[38px] rounded-xl border border-white/[0.1] bg-black/40 px-3 py-2 text-xs font-medium text-[#D1D5DB] hover:bg-white/[0.06] inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-[#0A84FF]" />
                  {photoBusy ? 'Reading barcode image...' : 'Scan from Photo / Image'}
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#0A84FF]/30 bg-[#0A84FF]/10 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <ScanBarcode className="h-4 w-4 text-[#0A84FF] shrink-0" />
                <span>USB / Bluetooth Barcode Reader Ready</span>
              </div>
              <p className="text-[11px] text-[#D1D5DB] leading-relaxed">
                Point your handheld or Bluetooth HID scanner at a product barcode and press the trigger. Supports EAN-13, EAN-8, UPC-A/E, Code 128, Code 39, ITF, and QR with Enter or Tab suffix.
              </p>
              {lastScannedBanner && (
                <div className="rounded-lg bg-black/50 px-3 py-1.5 flex items-center gap-2 text-xs text-[#30D158]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono truncate">Captured: {lastScannedBanner}</span>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-2">
            <label
              htmlFor="manual-barcode-input"
              className="flex items-center gap-1.5 text-xs font-medium text-[#A1A1A6]"
            >
              <Keyboard className="h-3.5 w-3.5" />
              {scanMode === 'reader'
                ? 'Scan with Barcode Reader or Type Code'
                : 'Enter Barcode Manually'}
            </label>
            <div className="flex gap-2">
              <input
                ref={readerInputRef}
                id="manual-barcode-input"
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                onKeyDown={handleBarcodeInputKeyDown}
                placeholder={
                  scanMode === 'reader'
                    ? 'Scan barcode now...'
                    : 'e.g. 6161101120014'
                }
                className="flex-1 min-h-[42px] rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-sm font-mono text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              />
              <button
                type="submit"
                className="min-h-[42px] rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] whitespace-nowrap"
              >
                Use Code
              </button>
            </div>
          </form>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#1C1C1E] flex justify-end shrink-0">
          <button
            type="button"
            onClick={() => {
              stopAllCameraStreams();
              onClose();
            }}
            className="min-h-[40px] rounded-xl border border-white/[0.12] px-4 py-2 text-xs font-medium text-white hover:bg-white/[0.08]"
          >
            {continuous ? 'Done Scanning' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
};
